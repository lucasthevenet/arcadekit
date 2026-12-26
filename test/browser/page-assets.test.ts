/**
 * Asset manifests on the views of a renderer.
 *
 * The surface owns the lease, not the node. A view with a `size` acquires its manifest in its own surface's scope
 * before the first draw; a view without one is acquired by the surface that draws it, the first time it does, and
 * draws nothing until the values are in hand. A load that fails ends the host with the store's own error.
 *
 * Most checks drive the host by hand with `Browser.attach`, because a lease follows ticks and draws and nothing
 * else. The ones that run the real clock race the host's exit: a host that dies inside `Effect.forkScoped` is
 * silent, and a silent host turns a real failure into a timeout that says nothing about it.
 */
import { expect, it, vi } from "@effect/vitest"
import { Cause, Effect, Exit, Fiber, Layer, Logger, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Canvas, Browser } from "arcadekit/browser"
import { stage } from "../surfaces.ts"

const bindings = Layer.provide(Input.layerBindings({ key: "page-assets" }), KeyValueStore.layerMemory)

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

class Tag extends Node.Service<Tag>()("Tag", { make: () => Effect.succeed({}) }) {}
class Plain extends Node.Service<Plain>()("Plain", { make: () => Effect.succeed({}) }) {}

/** A board that counts its ticks, with one node of each kind on it. `tag` says what becomes of its tag. */
class Board extends Node.Service<Board>()("Board", {
  props: Schema.Struct({ tag: Schema.Literals(["stays", "leaves", "changes"]) }),
  make: Effect.fnUntraced(function*({ tag }) {
    const x = yield* Node.state(0)
    const tags = yield* Node.group("Tags", Tag)
    yield* Plain.add("Plain")
    yield* tags.spawn()
    yield* Node.process(Effect.gen(function*() {
      yield* x.update(n => n + 1)
      if (tag === "changes" || tag === "leaves" && (yield* x.get) === 3) yield* tags.free(() => true)
      if (tag === "changes") yield* tags.spawn()
    }))
    return { x: x.get }
  })
}) {}
const Game = Node.simulation(Board)

const size = [64, 64] as const
const at = { x: 0, y: 0, width: 8, height: 8 }
/** A view of the tag that needs this text before it can draw. */
const tagged = (label: Asset.Ref<string>) =>
  Canvas.node(Tag, { assets: { label } }, h => h.rect("tag", { ...at, fill: "#ff00ff" }))

/** The page around a board that this view draws. */
const page = <R>(view: Browser.HtmlView<R>, tag: "stays" | "leaves" | "changes" = "stays") =>
  Browser.game(Game, view, { props: { tag }, label: "A board" })

const now: Parameters<Browser.Handle["draw"]>[0] = { alpha: 1, dropped: 0, backlog: 0 }

/** The page under one store this test owns, so it can read the leases that store holds. */
const attach = (view: Browser.Root<Asset.Store>, element: Element) =>
  Effect.gen(function*() {
    const store = yield* Asset.make()
    const handle = yield* Browser.attach(view, element).pipe(
      Effect.provideService(Asset.Store, store), Effect.provide(bindings))
    const canvas = () => element.querySelector("canvas")
    /** One tick and one draw of every mounted surface, which is what a host does for a frame. */
    const frame = Effect.flatMap(Effect.orDie(handle.tick), () => Effect.sync(() => void handle.draw(now, 0)))
    return {
      draw: () => handle.draw(now, 0),
      leases: () => Effect.runSync(store.stats).leases,
      loading: () => Effect.runSync(store.stats).loading,
      pixel: (x: number, y: number) => [...canvas()!.getContext("2d")!.getImageData(x, y, 1, 1).data],
      frame,
      /**
       * Keep the host running until a check holds. A surface checks its leases when it draws a new tick, so a
       * page that has stopped ticking never gives one back; a running host does, which is what this waits for.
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

/** Run a page on the real clock with a store of its own. */
const run = (view: Browser.Root<Asset.Store>, element: Element) =>
  hosting(Browser.run(view, element).pipe(
    Effect.provide(Layer.provide(Asset.layer(), KeyValueStore.layerMemory)), Effect.provide(bindings)))

// ---------------------------------------------------------------------------------------------------------------
// A view with a surface of its own
// ---------------------------------------------------------------------------------------------------------------

it.live("a view with a size has its manifest on its very first draw, and gives it back with the surface", () =>
  Effect.gen(function*() {
    const element = yield* stage
    const store = yield* Asset.make()
    const Signed = Canvas.node(Board, { size: [160, 80], assets: { sign } }, h => h.paint("sign", ctx => {
      ctx.canvas.dataset["sign"] = h.assets.sign
      ctx.canvas.dataset["draws"] = String(Number(ctx.canvas.dataset["draws"] ?? 0) + 1)
    }))
    yield* Effect.scoped(Effect.gen(function*() {
      const handle = yield* Browser.attach(page(Signed), element).pipe(
        Effect.provideService(Asset.Store, store), Effect.provide(bindings))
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
    const element = yield* stage
    const slow = gate("data:text/plain,never")
    const View = Canvas.node(Board, { size, assets: { label: slow.ref } }, h => h.rect("tag", { ...at, fill: h.assets.label }))
    const store = yield* Asset.make()
    yield* Effect.scoped(Effect.gen(function*() {
      yield* Browser.attach(page(View), element).pipe(Effect.provideService(Asset.Store, store), Effect.provide(bindings))
      yield* until(() => expect(element.querySelector("canvas")).not.toBeNull())
      yield* until(() => expect(Effect.runSync(store.stats).loading).toBe(1))
    }))
    slow.open("#0f0")
    yield* until(() => expect(Effect.runSync(store.stats).leases).toBe(0))
    expect(Effect.runSync(store.stats).loading).toBe(0)
  }))

// ---------------------------------------------------------------------------------------------------------------
// A view drawn on the surface of another one
// ---------------------------------------------------------------------------------------------------------------

it.live("a view without a size draws nothing until ready, and its siblings keep drawing", () =>
  Effect.gen(function*() {
    const element = yield* stage
    const slow = gate("data:text/plain,slow")
    const PlainView = Canvas.node(Plain, h => h.rect("plain", { ...at, x: 32, y: 20, fill: "#00ffff" }))
    const TagView = tagged(slow.ref)
    const tree = yield* attach(page(Canvas.node(Board, { size }, h => h.nodes(TagView, PlainView))), element)
    yield* tree.painting
    // The sibling with no manifest keeps drawing while the slow one waits, and the slow one draws nothing.
    yield* until(() => {
      tree.draw()
      expect(tree.pixel(34, 22)).toEqual([0, 255, 255, 255])
    })
    expect(tree.pixel(2, 2)).toEqual([0, 0, 0, 0])
    slow.open("ready")
    yield* until(() => {
      tree.draw()
      expect(tree.pixel(2, 2)).toEqual([255, 0, 255, 255])
    })
  }))

it.live("the surface releases a view it stopped drawing and acquires it again when it returns", () =>
  Effect.gen(function*() {
    const element = yield* stage
    const TagView = tagged(badge)
    // Drawn for the first ticks, then not, then again, so a check decides when the surface stops drawing it.
    const View = Canvas.node(Board, { size }, Effect.fnUntraced(function*(h, board) {
      const x = yield* board.x
      return x < 3 || x >= 7 ? h.nodes(TagView) : []
    }))
    const tree = yield* attach(page(View), element)
    yield* tree.painting
    // Drawing it acquires the lease.
    yield* until(() => {
      tree.draw()
      expect(tree.leases()).toBe(1)
    })
    // The surface stops drawing it, and gives the lease back at the first draw of the tick after that.
    yield* tree.settling(() => expect(tree.leases()).toBe(0))
    // It returns, and the surface acquires the manifest again.
    yield* tree.settling(() => expect(tree.leases()).toBe(1))
  }))

it.live("a view skipped on some frames of one tick keeps its lease", () =>
  Effect.gen(function*() {
    const element = yield* stage
    const TagView = tagged(badge)
    // The node is always there; whether this draw shows it is the test's to decide, frame by frame.
    let shown = true
    const tree = yield* attach(page(Canvas.node(Board, { size }, h => shown ? h.nodes(TagView) : [])), element)
    yield* tree.painting
    yield* until(() => {
      tree.draw()
      expect(tree.leases()).toBe(1)
    })
    // Many draws of one tick, half of them without the tag. The lease is checked once per tick, so it holds.
    for (let i = 0; i < 6; i++) {
      shown = i % 2 === 1
      tree.draw()
    }
    expect(tree.leases()).toBe(1)
  }))

it.live("a node that goes away while its manifest loads leaves no lease behind", () =>
  Effect.gen(function*() {
    const element = yield* stage
    const slow = gate("data:text/plain,gone")
    const TagView = tagged(slow.ref)
    const tree = yield* attach(page(Canvas.node(Board, { size }, h => h.nodes(TagView)), "leaves"), element)
    yield* tree.painting
    yield* until(() => {
      tree.draw()
      expect(tree.loading()).toBe(1)
    })
    // The node is gone from the game before the load answers.
    yield* tree.settling(() => expect(tree.leases()).toBe(0))
    slow.open("#0f0")
    yield* until(() => expect(tree.loading()).toBe(0))
    expect(tree.leases()).toBe(0)
  }))

it.live("two views that share one asset hold two leases, and one ending leaves the other's value", () =>
  Effect.gen(function*() {
    const element = yield* stage
    const PlainView = Canvas.node(Plain, { assets: { label: badge } }, h => h.rect("plain", { ...at, y: 20, fill: "#00ffff" }))
    const TagView = tagged(badge)
    const tree = yield* attach(page(Canvas.node(Board, { size }, h => h.nodes(TagView, PlainView)), "leaves"), element)
    yield* tree.painting
    yield* until(() => {
      tree.draw()
      expect(tree.leases()).toBe(2)
    })
    // The tag leaves the game; the other one keeps drawing with the same value.
    yield* tree.settling(() => expect(tree.leases()).toBe(1))
    expect(tree.pixel(2, 22)).toEqual([0, 255, 255, 255])
    expect(tree.pixel(2, 2)).toEqual([0, 0, 0, 0])
  }))

it.live("every new node holds a lease of its own, and the ones before the last are gone", () =>
  Effect.gen(function*() {
    const element = yield* stage
    const TagView = tagged(badge)
    // Each tick puts another tag in place of the last.
    const tree = yield* attach(page(Canvas.node(Board, { size }, h => h.nodes(TagView)), "changes"), element)
    yield* tree.painting
    yield* until(() => {
      tree.draw()
      expect(tree.leases()).toBe(1)
    })
    // A lease outlives its last draw by one tick, so there are two at any time and never one per tick so far.
    for (let i = 0; i < 12; i++) {
      yield* tree.frame
      yield* Effect.sleep("2 millis")
    }
    expect(tree.leases()).toBe(2)
  }))

// ---------------------------------------------------------------------------------------------------------------
// Failure
// ---------------------------------------------------------------------------------------------------------------

it.live("a manifest that fails to load ends the host with the store's own error", () =>
  Effect.gen(function*() {
    const element = yield* stage
    const broken = gate("data:text/plain,broken")
    const View = Canvas.node(Board, { size, assets: { label: broken.ref } }, h => h.rect("tag", { ...at, fill: h.assets.label }))
    const host = yield* run(page(View), element)
    broken.fail(new Error("no bytes"))
    const exit = yield* host.ended
    expect(Exit.isFailure(exit)).toBe(true)
    const error = Cause.squash((exit as Exit.Failure<never, Asset.LoadError>).cause) as Asset.LoadError
    expect(error._tag).toBe("AssetLoadError")
    expect(error.stage).toBe("decode")
  }))

it.live("a nested view whose manifest fails ends the host too, instead of staying blank", () =>
  Effect.gen(function*() {
    const element = yield* stage
    const broken = gate("data:text/plain,broken-child")
    const TagView = tagged(broken.ref)
    const host = yield* run(page(Canvas.node(Board, { size }, h => h.nodes(TagView))), element)
    yield* host.until(() => expect(element.querySelector("canvas")).not.toBeNull())
    broken.fail(new Error("no bytes"))
    const exit = yield* host.ended
    expect(Exit.isFailure(exit)).toBe(true)
    expect((Cause.squash((exit as Exit.Failure<never, Asset.LoadError>).cause) as Asset.LoadError)._tag)
      .toBe("AssetLoadError")
  }))

it.live("a view with assets that another view makes on every draw ends the host at once, before it loads anything", () =>
  Effect.gen(function*() {
    const element = yield* stage
    const host = yield* run(page(Canvas.node(Board, { size }, h => h.nodes(tagged(sign)))), element)
    const exit = yield* host.ended
    const error = Cause.squash((exit as Exit.Failure<never, Error>).cause) as Error
    expect(error).toMatchObject({ _tag: "PaintFailed", cause: { cause: expect.any(TypeError) } })
    expect(String(error.cause)).toContain("The view of Tag was made while another view draws")
    expect(String(error.cause)).toContain("Define it outside of that view")
  }))

it.live("an HTML view cannot make a canvas with assets either", () =>
  Effect.gen(function*() {
    const logged: string[] = []
    const logger = Logger.make(({ cause }) => { logged.push(Cause.pretty(cause)) })
    const element = yield* stage
    const Screen = Browser.node(Plain, h => h.main(h.viewport(Canvas.node(Plain, { size, assets: { sign } }, () => null))))
    yield* run(Screen, element).pipe(Effect.provide(Logger.layer([logger])))
    yield* until(() => expect(logged.join()).toContain("The view of Plain was made while another view draws"))
    expect(element.querySelector("canvas")).toBeNull()
  }))
