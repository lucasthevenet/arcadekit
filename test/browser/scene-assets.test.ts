/**
 * Asset manifests on renderer panels of the scene tree.
 *
 * The surface owns the lease, not the scene. A panel with a `size` acquires its manifest in its own surface's scope
 * before the first draw; a panel without one is acquired by the surface that draws it, the first time it does, and
 * draws nothing until the values are in hand. A load that fails ends the host with the store's own error.
 *
 * Most checks drive the host by hand with `Browser.attach`, because a lease follows commits and draws and nothing
 * else. The ones that run the real clock race the host's exit: a host that dies inside `Effect.forkScoped` is
 * silent, and a silent host turns a real failure into a timeout that says nothing about it.
 */
import { expect, it, vi } from "@effect/vitest"
import { Cause, Effect, Exit, Fiber, Layer, Schema, Scope } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Scene, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Canvas, Browser } from "arcadekit/browser"

const bindings = Layer.provide(Input.layerBindings({ key: "scene-assets" }), KeyValueStore.layerMemory)

const mount = Effect.acquireRelease(Effect.sync(() => {
  const element = document.createElement("div")
  document.body.append(element)
  return element
}), element => Effect.sync(() => element.remove()))

/** Poll until a check holds. A busy machine is slow, so only a result that never comes is a failure. */
const until = (check: () => void) => Effect.promise(() => vi.waitFor(check, { timeout: 5000, interval: 10 }))

/** A host that dies in a forked fiber is silent, so every wait races the host's own exit. */
const hosting = <E, R>(effect: Effect.Effect<never, E, R>) =>
  Effect.map(Effect.forkScoped(effect), fiber => ({
    until: (check: () => void) => Effect.raceFirst(until(check), Effect.flatMap(Fiber.join(fiber), () => Effect.void)),
    /** How the host ended, for a check that expects it to end. */
    ended: Effect.map(
      until(() => expect(fiber.pollUnsafe()).not.toBeUndefined()),
      () => fiber.pollUnsafe() as Exit.Exit<never, E>
    )
  }))

/** A loader a test opens by hand, so "while it loads" is a state a check can hold the tree in. */
function gate(url: string) {
  let open!: (text: string) => void
  let fail!: (cause: unknown) => void
  const waiting = new Promise<string>((resolve, reject) => {
    open = resolve
    fail = reject
  })
  // A rejected promise with nobody waiting yet is an unhandled rejection in some browsers.
  waiting.catch(() => {})
  const ref = Asset.from(url, Asset.loader<string>("gated", {
    decode: () => Effect.tryPromise({ try: () => waiting, catch: cause => cause })
  }))
  return { ref, open, fail }
}

const sign = Asset.text("data:text/plain,Harbour")
const badge = Asset.text("data:text/plain,Badge")

const Board = Scene.simulation({ name: "Board", model: Schema.Struct({ x: Schema.Int }) })
const BoardLogic = Board.logic({ init: () => ({ x: 0 }), step: $ => $.evolve({ x: n => n + 1 }) })
const Shell = Scene.local({ name: "Shell" })
const ShellLogic = Shell.logic({ children: () => ({ board: Session.local(BoardLogic) }) })

const Tag = Scene.local({ name: "Tag", props: Schema.Struct({ at: Schema.Int }) })
const TagLogic = Tag.logic({})

const now: Parameters<Browser.Handle["draw"]>[0] = { alpha: 1, dropped: 0, backlog: 0 }

/** The tree under one store this test owns, so it can read the leases that store holds. */
const attach = (
  opening: Effect.Effect<Browser.Handle, never, Asset.Store | Scope.Scope>, element: Element
) =>
  Effect.gen(function*() {
    const store = yield* Asset.make()
    const handle = yield* opening.pipe(Effect.provideService(Asset.Store, store), Effect.provide(bindings))
    const canvas = () => element.querySelector("canvas")
    /** One commit and one draw of every mounted surface, which is what a host does between frames. */
    const frame = Effect.flatMap(Effect.orDie(handle.tick), () => Effect.sync(() => void handle.draw(now, 0)))
    return {
      ...handle,
      leases: () => Effect.runSync(store.stats).leases,
      loading: () => Effect.runSync(store.stats).loading,
      canvas,
      frame,
      /**
       * Keep the host running until a check holds. A surface checks its leases when it draws a new commit, so a
       * tree that has stopped ticking never gives one back; a running host does, which is what this waits for.
       */
      settling: (check: () => void) =>
        Effect.gen(function*() {
          let last: unknown = new Error("The check never ran")
          for (let attempt = 0; attempt < 120; attempt++) {
            yield* frame
            yield* Effect.sleep("2 millis")
            try {
              return check()
            } catch (error) {
              last = error
            }
          }
          throw last
        }),
      /** Wait for the canvas to appear and start drawing. Mounting an element is asynchronous. */
      painting: Effect.flatMap(
        until(() => expect(canvas()).not.toBeNull()),
        () => Effect.sync(() => void handle.draw(now, 0))
      )
    }
  })

// ---------------------------------------------------------------------------------------------------------------
// A panel with a surface of its own
// ---------------------------------------------------------------------------------------------------------------

const Signed = Canvas.scene(BoardLogic).withAssets({ sign }).make({
  size: [160, 80],
  view: h => h.paint("sign", ctx => {
    ctx.canvas.dataset["sign"] = h.assets.sign
    ctx.canvas.dataset["draws"] = String(Number(ctx.canvas.dataset["draws"] ?? 0) + 1)
  })
})
const SignedView = Browser.scene(BoardLogic).make({ view: h => h.div(h.viewport(Signed, { label: "A signed board" })) })
const SignedShell = Browser.scene(ShellLogic).make({ view: h => h.main.children(h.children.board(SignedView)) })

it.live("a panel with a size has its manifest on its very first draw, and gives it back with the surface", () =>
  Effect.gen(function*() {
    const element = yield* mount
    const store = yield* Asset.make()
    yield* Effect.scoped(Effect.gen(function*() {
      const handle = yield* Browser.attach(SignedShell, element, {}).pipe(
        Effect.provideService(Asset.Store, store),
        Effect.provide(bindings)
      ) as Effect.Effect<Browser.Handle, never, never>
      // The surface registers itself only once its manifest is in hand, so its very first draw has the values.
      yield* until(() => expect(element.querySelector("canvas")).not.toBeNull())
      yield* until(() => {
        handle.draw(now, 0)
        expect(element.querySelector("canvas")!.dataset["draws"]).toBe("1")
      })
      expect(element.querySelector("canvas")!.dataset["sign"]).toBe("Harbour")
      expect(Effect.runSync(store.stats).leases).toBe(1)
    }))
    // The surface closed with the host's scope, and the lease went with it.
    yield* until(() => expect(Effect.runSync(store.stats).leases).toBe(0))
    expect(Effect.runSync(store.stats).resident).toBe(1)
  }))

it.live("a surface closed while its manifest loads leaves no lease behind", () =>
  Effect.gen(function*() {
    const element = yield* mount
    const slow = gate("data:text/plain,never")
    const Panel = Canvas.scene(BoardLogic).withAssets({ label: slow.ref }).make({
      size: [64, 64],
      view: h => h.rect("tag", { x: 0, y: 0, width: 8, height: 8, fill: h.assets.label })
    })
    const View = Browser.scene(BoardLogic).make({ view: h => h.div(h.viewport(Panel, { label: "A board" })) })
    const Root = Browser.scene(ShellLogic).make({ view: h => h.main.children(h.children.board(View)) })
    const store = yield* Asset.make()
    yield* Effect.scoped(Effect.gen(function*() {
      yield* Browser.attach(Root, element, {}).pipe(
        Effect.provideService(Asset.Store, store),
        Effect.provide(bindings)
      ) as Effect.Effect<Browser.Handle, never, never>
      yield* until(() => expect(element.querySelector("canvas")).not.toBeNull())
      yield* until(() => expect(Effect.runSync(store.stats).loading).toBe(1))
    }))
    slow.open("#0f0")
    yield* until(() => expect(Effect.runSync(store.stats).leases).toBe(0))
    expect(Effect.runSync(store.stats).loading).toBe(0)
  }))

// ---------------------------------------------------------------------------------------------------------------
// A panel drawn inside another panel's surface
// ---------------------------------------------------------------------------------------------------------------

it.live("a panel without a size draws nothing until ready, and its siblings keep drawing", () =>
  Effect.gen(function*() {
    const element = yield* mount
    const slow = gate("data:text/plain,slow")
    const TagPanel = Canvas.scene(TagLogic).withAssets({ label: slow.ref }).make({
      view: h => h.rect("tag", { x: h.props.at, y: 0, width: 8, height: 8, fill: "#ff00ff" })
    })
    const Plain = Canvas.scene(TagLogic).make({
      view: h => h.rect("plain", { x: h.props.at, y: 20, width: 8, height: 8, fill: "#00ffff" })
    })
    const Panel = Canvas.scene(BoardLogic).make({
      size: [64, 64],
      view: h => [
        h.place(TagPanel, { key: "slow", props: { at: 0 } }),
        h.place(Plain, { key: "plain", props: { at: 32 } })
      ]
    })
    const View = Browser.scene(BoardLogic).make({ view: h => h.div(h.viewport(Panel, { label: "A board" })) })
    const Root = Browser.scene(ShellLogic).make({ view: h => h.main.children(h.children.board(View)) })

    yield* Effect.scoped(Effect.gen(function*() {
      const tree = yield* attach(Browser.attach(Root, element, {}), element)
      yield* tree.painting
      const pixel = (x: number, y: number) => [...tree.canvas()!.getContext("2d")!.getImageData(x, y, 1, 1).data]
      // The sibling with no manifest keeps drawing while the slow one waits, and the slow one draws nothing.
      yield* until(() => expect(pixel(34, 22)).toEqual([0, 255, 255, 255]))
      expect(pixel(2, 2)).toEqual([0, 0, 0, 0])
      slow.open("ready")
      yield* until(() => {
        tree.draw(now, 0)
        expect(pixel(2, 2)).toEqual([255, 0, 255, 255])
      })
    }))
  }))

it.live("the surface releases a panel it stopped drawing and acquires it again when it returns", () =>
  Effect.gen(function*() {
    const element = yield* mount
    const TagPanel = Canvas.scene(TagLogic).withAssets({ label: badge }).make({
      view: h => h.rect("tag", { x: h.props.at, y: 0, width: 8, height: 8, fill: "#ff00ff" })
    })
    // Drawn for the first commits, then not, then again, so a check decides when the surface stops drawing it.
    const Panel = Canvas.scene(BoardLogic).make({
      size: [64, 64],
      view: (h, model) => [
        model.x < 3 || model.x >= 7 ? h.place(TagPanel, { key: "window", props: { at: 0 } }) : null
      ]
    })
    const View = Browser.scene(BoardLogic).make({ view: h => h.div(h.viewport(Panel, { label: "A board" })) })
    const Root = Browser.scene(ShellLogic).make({ view: h => h.main.children(h.children.board(View)) })

    yield* Effect.scoped(Effect.gen(function*() {
      const tree = yield* attach(Browser.attach(Root, element, {}), element)
      yield* tree.painting
      // Drawing it acquires the lease.
      yield* until(() => expect(tree.leases()).toBe(1))
      // The surface stops drawing it, and gives the lease back at the first draw of the commit after that.
      yield* tree.settling(() => expect(tree.leases()).toBe(0))
      // It returns, and the surface acquires the manifest again.
      yield* tree.settling(() => expect(tree.leases()).toBe(1))
    }))
  }))

it.live("a panel skipped on some frames of one commit keeps its lease", () =>
  Effect.gen(function*() {
    const element = yield* mount
    const TagPanel = Canvas.scene(TagLogic).withAssets({ label: badge }).make({
      view: h => h.rect("tag", { x: h.props.at, y: 0, width: 8, height: 8, fill: "#ff00ff" })
    })
    // The node is always placed; whether this draw shows it is the test's to decide, frame by frame.
    let shown = true
    const Panel = Canvas.scene(BoardLogic).make({
      size: [64, 64],
      view: h => [shown ? h.place(TagPanel, { key: "blink", props: { at: 0 } }) : null]
    })
    const View = Browser.scene(BoardLogic).make({ view: h => h.div(h.viewport(Panel, { label: "A board" })) })
    const Root = Browser.scene(ShellLogic).make({ view: h => h.main.children(h.children.board(View)) })

    yield* Effect.scoped(Effect.gen(function*() {
      const tree = yield* attach(Browser.attach(Root, element, {}), element)
      yield* tree.painting
      yield* until(() => expect(tree.leases()).toBe(1))
      // Many draws of one commit, half of them without the panel. The lease is checked once per commit, so it holds.
      for (let i = 0; i < 6; i++) {
        shown = i % 2 === 1
        tree.draw(now, 0)
      }
      shown = true
      expect(tree.leases()).toBe(1)
    }))
  }))

it.live("a panel removed from the tree while its manifest loads leaves no lease behind", () =>
  Effect.gen(function*() {
    const element = yield* mount
    const slow = gate("data:text/plain,gone")
    const TagPanel = Canvas.scene(TagLogic).withAssets({ label: slow.ref }).make({
      view: h => h.rect("tag", { x: h.props.at, y: 0, width: 8, height: 8, fill: "#ff00ff" })
    })
    const Panel = Canvas.scene(BoardLogic).make({
      size: [64, 64],
      view: (h, model) => [model.x < 3 ? h.place(TagPanel, { key: "early", props: { at: 0 } }) : null]
    })
    const View = Browser.scene(BoardLogic).make({ view: h => h.div(h.viewport(Panel, { label: "A board" })) })
    const Root = Browser.scene(ShellLogic).make({ view: h => h.main.children(h.children.board(View)) })

    yield* Effect.scoped(Effect.gen(function*() {
      const tree = yield* attach(Browser.attach(Root, element, {}), element)
      yield* tree.painting
      yield* until(() => expect(tree.loading()).toBe(1))
      // The panel is gone from the tree before the load answers.
      yield* tree.settling(() => expect(tree.leases()).toBe(0))
      slow.open("#0f0")
      yield* until(() => expect(tree.loading()).toBe(0))
      expect(tree.leases()).toBe(0)
    }))
  }))

it.live("two panels that share one asset hold two leases, and one ending leaves the other's value", () =>
  Effect.gen(function*() {
    const element = yield* mount
    const left = Canvas.scene(TagLogic).withAssets({ label: badge }).make({
      view: h => h.rect("left", { x: h.props.at, y: 0, width: 8, height: 8, fill: "#ff00ff" })
    })
    const right = Canvas.scene(TagLogic).withAssets({ label: badge }).make({
      view: h => h.rect("right", { x: h.props.at, y: 20, width: 8, height: 8, fill: "#00ffff" })
    })
    const Panel = Canvas.scene(BoardLogic).make({
      size: [64, 64],
      view: (h, model) => [
        h.place(left, { key: "left", props: { at: 0 } }),
        model.x < 3 ? h.place(right, { key: "right", props: { at: 0 } }) : null
      ]
    })
    const View = Browser.scene(BoardLogic).make({ view: h => h.div(h.viewport(Panel, { label: "A board" })) })
    const Root = Browser.scene(ShellLogic).make({ view: h => h.main.children(h.children.board(View)) })

    yield* Effect.scoped(Effect.gen(function*() {
      const tree = yield* attach(Browser.attach(Root, element, {}), element)
      yield* tree.painting
      yield* until(() => expect(tree.leases()).toBe(2))
      // The second panel leaves the tree; the first keeps drawing with the same value.
      yield* tree.settling(() => expect(tree.leases()).toBe(1))
      const pixel = (x: number, y: number) => [...tree.canvas()!.getContext("2d")!.getImageData(x, y, 1, 1).data]
      expect(pixel(2, 2)).toEqual([255, 0, 255, 255])
      expect(pixel(2, 22)).toEqual([0, 0, 0, 0])
    }))
  }))

it.live("a panel that remounts holds a lease of its own, and the ones before the last are gone", () =>
  Effect.gen(function*() {
    const element = yield* mount
    const TagPanel = Canvas.scene(TagLogic).withAssets({ label: badge }).make({
      view: h => h.rect("tag", { x: h.props.at, y: 0, width: 8, height: 8, fill: "#ff00ff" })
    })
    // The key changes with the commit, so each commit mounts a new node in place of the last.
    const Panel = Canvas.scene(BoardLogic).make({
      size: [64, 64],
      view: (h, model) => [h.place(TagPanel, { key: `life${model.x}`, props: { at: 0 } })]
    })
    const View = Browser.scene(BoardLogic).make({ view: h => h.div(h.viewport(Panel, { label: "A board" })) })
    const Root = Browser.scene(ShellLogic).make({ view: h => h.main.children(h.children.board(View)) })

    yield* Effect.scoped(Effect.gen(function*() {
      const tree = yield* attach(Browser.attach(Root, element, {}), element)
      yield* tree.painting
      yield* until(() => expect(tree.leases()).toBe(1))
      // A lease outlives its last draw by one commit, so there are two at any time and never one per commit so far.
      for (let i = 0; i < 12; i++) {
        yield* tree.frame
        yield* Effect.sleep("2 millis")
      }
      expect(tree.leases()).toBe(2)
    }))
  }))

// ---------------------------------------------------------------------------------------------------------------
// Failure
// ---------------------------------------------------------------------------------------------------------------

it.live("a manifest that fails to load ends the host with the store's own error", () =>
  Effect.gen(function*() {
    const element = yield* mount
    const broken = gate("data:text/plain,broken")
    const Panel = Canvas.scene(BoardLogic).withAssets({ label: broken.ref }).make({
      size: [64, 64],
      view: h => h.rect("tag", { x: 0, y: 0, width: 8, height: 8, fill: h.assets.label })
    })
    const View = Browser.scene(BoardLogic).make({ view: h => h.div(h.viewport(Panel, { label: "A board" })) })
    const Root = Browser.scene(ShellLogic).make({ view: h => h.main.children(h.children.board(View)) })

    yield* Effect.scoped(Effect.gen(function*() {
      const host = yield* hosting(Browser.run(Root, element, {}).pipe(
        Effect.provide(Layer.provide(Asset.layer(), KeyValueStore.layerMemory)),
        Effect.provide(bindings)
      ) as Effect.Effect<never, Asset.LoadError, never>)
      broken.fail(new Error("no bytes"))
      const exit = yield* host.ended
      expect(Exit.isFailure(exit)).toBe(true)
      const error = Cause.squash((exit as Exit.Failure<never, Asset.LoadError>).cause) as Asset.LoadError
      expect(error._tag).toBe("AssetLoadError")
      expect(error.stage).toBe("decode")
    }))
  }))

it.live("a child panel whose manifest fails ends the host too, instead of staying blank", () =>
  Effect.gen(function*() {
    const element = yield* mount
    const broken = gate("data:text/plain,broken-child")
    const TagPanel = Canvas.scene(TagLogic).withAssets({ label: broken.ref }).make({
      view: h => h.rect("tag", { x: h.props.at, y: 0, width: 8, height: 8, fill: "#ff00ff" })
    })
    const Panel = Canvas.scene(BoardLogic).make({
      size: [64, 64],
      view: h => [h.place(TagPanel, { key: "broken", props: { at: 0 } })]
    })
    const View = Browser.scene(BoardLogic).make({ view: h => h.div(h.viewport(Panel, { label: "A board" })) })
    const Root = Browser.scene(ShellLogic).make({ view: h => h.main.children(h.children.board(View)) })

    yield* Effect.scoped(Effect.gen(function*() {
      const host = yield* hosting(Browser.run(Root, element, {}).pipe(
        Effect.provide(Layer.provide(Asset.layer(), KeyValueStore.layerMemory)),
        Effect.provide(bindings)
      ) as Effect.Effect<never, Asset.LoadError, never>)
      yield* host.until(() => expect(element.querySelector("canvas")).not.toBeNull())
      broken.fail(new Error("no bytes"))
      const exit = yield* host.ended
      expect(Exit.isFailure(exit)).toBe(true)
      expect((Cause.squash((exit as Exit.Failure<never, Asset.LoadError>).cause) as Asset.LoadError)._tag)
        .toBe("AssetLoadError")
    }))
  }))
