import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Deferred, Effect, Exit, Fiber, Schema, Scope } from "effect"
import { BrowserHost, BrowserInput, Canvas, Renderer } from "arcadekit/browser"
import { Message, Game, Session, Input, Scene } from "arcadekit"
import { TestDevices } from "arcadekit/testing"
import { Track, Dash } from "../examples/multiplayer/multiplayer.ts"
import { Asset } from "arcadekit/assets"
import { Profiler } from "arcadekit/inspector"
import { RelayScreen } from "../examples/relay/relay-canvas.ts"
import { Continue, Lobby, Pause, PauseRun, Start, WindRelay } from "../examples/relay/relay.ts"
import { Boost, Race } from "../examples/race/race.ts"
import { mount, Screen, Rink } from "../examples/rink/rink.ts"

// Drive the host with explicit repaint times. No timers, DOM globals or real display.
function surface() {
  let frame: FrameRequestCallback | undefined
  let ready: (() => void) | undefined
  let id = 0, polls = 0
  const win = Object.assign(new EventTarget(), {
    // Keyboard-only profiles must not start a second callback on gamepad-capable browsers.
    navigator: { getGamepads() { polls++; return [] } },
    requestAnimationFrame(fn: FrameRequestCallback) {
      assert.equal(frame, undefined)
      frame = fn
      ready?.()
      ready = undefined
      return ++id
    },
    cancelAnimationFrame(handle: number) {
      if (handle === id) frame = undefined
    }
  })
  const positions: number[] = []
  const ctx = {
    clearRect() {}, beginPath() {}, fill() {}, fillRect() {}, fillText() {},
    arc(x: number) { positions.push(x) }
  }
  const doc = Object.assign(new EventTarget(), { defaultView: win, hidden: false })
  const canvas = Object.assign(new EventTarget(), {
    ownerDocument: doc, tabIndex: -1, getContext: () => ctx,
    hasAttribute: () => canvas.tabIndex >= 0,
    removeAttribute() { canvas.tabIndex = -1 }
  })
  async function wait() {
    if (!frame) await new Promise<void>(resolve => { ready = resolve })
  }
  return {
    canvas: canvas as unknown as HTMLCanvasElement, doc, positions,
    key(code: string, repeat = false) {
      const key = Object.assign(new Event("keydown", { cancelable: true }), { code, repeat })
      canvas.dispatchEvent(key)
      return key.defaultPrevented
    },
    async advance(time: number) {
      await wait()
      const run = frame!
      frame = undefined
      run(time)
      await wait()
    },
    assertReleased() {
      assert.equal(polls, 0, "keyboard-only profiles should never poll gamepads")
      assert.equal(frame, undefined)
      assert.equal(canvas.tabIndex, -1)
      assert.equal(this.key("ArrowRight"), false)
      assert.equal(this.key("Space"), false)
    }
  }
}

it("direct Canvas painting passes the model and contextual helper, skipping null nodes", () => {
  const target = surface()
  const view = Canvas.scene(Rink).make({
    size: [320, 180],
    view: (h, model) => {
      assert.equal("model" in h, false)
      assert.equal(h.tick, 0)
      assert.equal(h.size[0], 320)
      return [null, h.circle("puck", { x: model.x, y: 20, radius: 2, fill: "red" }), null]
    }
  })
  const state = Rink.initial({})
  const frame: Canvas.Frame<typeof Rink.spec> = {
    ...state, slots: [0], size: view.size, alpha: 0, dropped: 0, backlog: 0, lerp: read => read(state.model)
  }
  const ctx = target.canvas.getContext("2d")!
  Canvas.render(ctx, view, frame)
  Canvas.paint(ctx, { view: () => null }, frame)
  assert.deepEqual(target.positions, [160])
  assert.equal("children" in frame, false)
})

it("exposes committed child state to a single Canvas view", () => {
  const counter = Scene.define({ name: "Counter", model: Schema.Int }).logic({ init: () => 40, step: $ => $.model + 1 })
  const root = Scene.define({
    name: "Board", children: () => ({ counters: Scene.childMany(counter, { keys: ["west"] }) })
  }).logic({})
  const view = Canvas.scene(root).make({
    size: [320, 180],
    view: h => {
      assert.deepEqual(Object.keys(h.children), ["counters"])
      return h.circle("piece", { x: h.children.counters.west!.model, y: 30, radius: 2, fill: "red" })
    }
  })
  const target = surface()
  const { state } = root.step(root.initial({}))
  Canvas.render(target.canvas.getContext("2d")!, view, {
    ...state, slots: [0], size: view.size, alpha: 0, dropped: 0, backlog: 0, lerp: read => read(state.model)
  })
  assert.deepEqual(target.positions, [41])
})

it.live("places keyed Canvas children by their keys and exposes their state on the same helper", () =>
  Effect.scoped(Effect.gen(function*() {
    const piece = Scene.define({ name: "Piece", props: Schema.Int, model: Schema.Int }).logic({ init: $ => $.props })
    const board = Scene.define({
      name: "Board", children: () => ({
        pieces: Scene.childMany(piece, { keys: ["west", "east"], props: key => key === "west" ? 12 : 58 })
      })
    }).logic({})
    const part = Canvas.scene(piece).make({
      view: (h, x) => h.circle("piece", { x, y: 8, radius: 2, fill: "red" })
    })
    const view = Canvas.scene(board).make({
      size: [80, 40],
      view: h => {
        const { west, east } = h.children.pieces
        return [east!(part), west!(part)]
      }
    })
    const s = surface()
    const host = yield* BrowserHost.mountEffect(view, {}, s.canvas)
    assert.deepEqual(s.positions, [58, 12])
    assert.deepEqual(yield* host.read(s => s.scenes.map(item => item.childKey)), [undefined, "west", "east"])
  })))

it.live("interpolation, visibility changes and explicit stop", () => Effect.gen(function*() {
  const s = surface()
  const handle = yield* BrowserHost.mountEffect(Screen, {}, s.canvas)
  const state = () => Effect.runSync(handle.read(s => [s.tick, s.model.x]))
  assert.deepEqual(s.positions, [160])
  yield* Effect.promise(() => s.advance(0))
  assert.equal(s.key("ArrowRight"), true)
  yield* Effect.promise(() => s.advance(25))
  assert.deepEqual(state(), [1, 162])
  assert.equal(s.positions.at(-1), 161)
  s.doc.hidden = true
  s.doc.dispatchEvent(new Event("visibilitychange"))
  yield* Effect.promise(() => s.advance(200))
  s.doc.hidden = false
  s.doc.dispatchEvent(new Event("visibilitychange"))
  yield* Effect.promise(() => s.advance(12000))
  yield* Effect.promise(() => s.advance(12017))
  assert.deepEqual(state(), [2, 162])
  yield* handle.stop
  yield* handle.awaitExit
  s.assertReleased()
}))

it.live("background time is excluded when a browser suspends every hidden animation frame", () => Effect.gen(function*() {
  for (const attach of [
    (canvas: HTMLCanvasElement) => BrowserHost.mountEffect(Screen, {}, canvas),
    (canvas: HTMLCanvasElement) => BrowserHost.mountEffect(RelayScreen, {}, canvas)
  ]) {
    const s = surface()
    yield* Effect.scoped(Effect.gen(function*() {
      const host = yield* attach(s.canvas)
      const profile = yield* Profiler.attach(host)
      yield* Effect.promise(() => s.advance(10))
      yield* Effect.promise(() => s.advance(27))
      s.doc.hidden = true
      s.doc.dispatchEvent(new Event("visibilitychange"))
      s.doc.hidden = false
      s.doc.dispatchEvent(new Event("visibilitychange"))
      yield* Effect.promise(() => s.advance(120_000))
      yield* Effect.promise(() => s.advance(120_017))
      const { frames, summary } = yield* profile.snapshot
      assert.deepEqual(frames.map(frame => frame.intervalMs), [null, 17, null, 17])
      assert.equal(summary.dropped, 0)
    }))
    s.assertReleased()
  }
}))

it.live("a paired profile routes held controls and a single tap to its own local slot", () =>
  Effect.scoped(Effect.gen(function*() {
    const s = surface()
    const keys = Input.profile(Track.spec.input, {
      name: "Keys", bindings: { move: Input.keys("KeyA", "KeyD") }, onPress: { Space: new Dash() }
    })
    let slots: readonly number[] = []
    const screen = Canvas.scene(Track).make({
      size: [200, 40], profiles: [Input.pair(keys, { seat: 1 })],
      view(h) { slots = h.slots; return null }
    })
    const handle = yield* BrowserHost.mountEffect(screen, {}, s.canvas, { players: 2 })
    yield* Effect.promise(() => s.advance(0))
    yield* TestDevices.key("KeyD", true)
    yield* TestDevices.tap("Space")
    yield* Effect.promise(() => s.advance(35))
    assert.deepEqual(slots, [0, 1])
    const model = yield* handle.read(s => s.model)
    assert.equal(model.coral, 0)
    assert.equal(model.ready.coral, 0)
    assert.ok(model.ready.mint > 2)
    assert.ok(model.mint >= 8 && model.mint <= 10)
  })).pipe(Effect.provide(TestDevices.layer)))

it.live("a message consumes a key edge once across multiple ticks and cleans up with its scope", () => Effect.gen(function*() {
  const s = surface()
  const screen = Canvas.scene(Race).make({
    size: [200, 40], profiles: [{ name: "Controls", onPress: { Space: new Boost() } }],
    view: (h, model) => h.rect("track", { x: 0, y: 0, width: model.distance, height: 8, fill: "blue" })
  })
  yield* Effect.scoped(Effect.gen(function*() {
    const handle = yield* BrowserHost.mountEffect(screen, { runId: "local" }, s.canvas, { inputCapacity: 1 })
    yield* Effect.promise(() => s.advance(0))
    assert.equal(s.key("Space"), true)
    s.key("Space", true)
    s.key("Space")
    yield* Effect.promise(() => s.advance(5))
    yield* Effect.promise(() => s.advance(70))
    assert.deepEqual(yield* handle.read(a => [a.tick, a.model.distance, a.model.charges]), [4, 16, 1])
  }))
  s.assertReleased()
}))

it.live("interrupting a Layer cancels the scheduled frame and removes listeners", () => Effect.gen(function*() {
  const s = surface()
  const fiber = mount(s.canvas)
  yield* Effect.promise(() => s.advance(0))
  yield* Fiber.interrupt(fiber)
  s.assertReleased()
}))

it.live("derives profiles per mount from committed state without replaying a held command", () => Effect.gen(function*() {
  const a = surface(), b = surface()
  let enabled = true
  const keys = Input.profile(Rink.spec.input, { name: "Keys", bindings: { steer: Input.keys("KeyA", "KeyD") } })
  const panel = Canvas.scene(Rink).make({
    size: [200, 80], profiles: ({ model }) => [enabled && model.x < 166 && keys], view: () => null
  })
  yield* Effect.scoped(Effect.gen(function*() {
    const left = yield* BrowserHost.mountEffect(panel, {}, a.canvas)
    yield* BrowserHost.mountEffect(Screen, {}, b.canvas)
    const advance = (time: number) => Effect.promise(() => a.advance(time))
    yield* advance(0)
    assert.equal(a.key("ArrowRight"), false)
    assert.equal(b.key("ArrowRight"), true)
    assert.equal(a.key("KeyD"), true)
    yield* advance(17)
    assert.equal(yield* left.read(s => s.model.x), 162)
    enabled = false
    yield* advance(34)
    assert.equal(a.key("KeyD"), false)
    enabled = true
    yield* advance(51)
    assert.equal(yield* left.read(s => s.model.x), 162)
    assert.equal(a.key("KeyD"), true)
  }))
  a.assertReleased()
  b.assertReleased()
}))

it.live("a stage supports parent commands and changes profiles on focus", () => Effect.gen(function*() {
  const s = surface()
  yield* Effect.scoped(Effect.gen(function*() {
    const handle = yield* BrowserHost.mountEffect(RelayScreen, {}, s.canvas)
    const advance = (time: number) => Effect.promise(() => s.advance(time))
    yield* advance(0)
    s.key("Enter")
    yield* advance(17)
    assert.equal(s.key("Space"), true)
    yield* advance(34)
    const race = yield* handle.read(s => s.current)
    assert.equal(race.name, "Race")
    if (race.name === "Race") assert.equal(race.state.model.charges, 1)
    s.key("KeyP")
    yield* advance(51)
    assert.equal(yield* handle.read(s => s.current.name), "Pause")
    assert.equal(s.key("Space"), false)
    assert.equal(s.key("Enter"), true)
    yield* advance(68)
    assert.equal(yield* handle.read(s => s.current.name), "Race")
    assert.equal(s.key("Space"), true)
    assert.equal(s.key("KeyP"), true)
  }))
  s.assertReleased()
}))

it.live("the scoped standalone reader shares the host's overflow and cleanup semantics", () => Effect.gen(function*() {
  const s = surface()
  const scope = Scope.makeUnsafe()
  const reader = Effect.runSync(BrowserInput.open(s.canvas, Rink.spec.input, [{
      name: "Shortcuts",
      bindings: { steer: Input.keys("ArrowLeft", "ArrowRight") },
      onPress: { Enter: "go", Space: "go", KeyG: "go" }
    }], { inputCapacity: 1 }).pipe(Scope.provide(scope)))
  s.key("Space")
  s.key("Enter")
  assert.ok(Effect.runSync(Effect.flip(reader.sample)) instanceof Session.InputFull)
  Effect.runSync(Effect.scoped(Effect.gen(function*() {
    s.key("KeyG")
    s.key("ArrowRight")
    assert.deepEqual(yield* reader.sample, { input: { steer: 1 }, commands: ["go"] })
  })))
  assert.deepEqual(Effect.runSync(reader.sample), { input: { steer: 1 }, commands: [] })
  yield* Scope.close(scope, Exit.void)
  assert.ok(Effect.runSync(Effect.flip(reader.sample)) instanceof Session.Closed)
  s.assertReleased()
}))

it.live("a missing drawing context reports a typed startup error", () => Effect.gen(function*() {
  const s = surface()
  Object.assign(s.canvas, { getContext: () => null })
  const error = yield* Effect.flip(Effect.scoped(BrowserHost.mountEffect(Screen, {}, s.canvas)))
  assert.ok(error instanceof BrowserHost.CanvasUnavailable)
  s.assertReleased()
}))

it.live("one animation loop follows the stack and clears stale controls across a catch-up frame", () => Effect.gen(function*() {
  const s = surface()
  yield* Effect.scoped(Effect.gen(function*() {
    const handle = yield* BrowserHost.mountEffect(RelayScreen, {}, s.canvas)
    const advance = (time: number) => Effect.promise(() => s.advance(time))
    yield* advance(0)
    assert.equal(s.key("Enter"), true)
    yield* advance(50)
    const race = yield* handle.read(state => state.current)
    assert.equal(race.name, "Race")
    assert.equal(race.state.tick, 2)
    assert.equal(s.key("Enter"), false)
    assert.equal(s.key("Space"), true)
    assert.equal(s.key("KeyP"), true)
    yield* advance(67)
    assert.equal(s.key("KeyP"), false)
    assert.equal(s.key("Space"), false)
    assert.equal(s.key("Enter", true), true)
    yield* advance(100)
    assert.equal(yield* handle.read(state => state.current.name), "Pause")
    const last = s.positions.at(-1)!
    assert.ok(Math.abs(last - (24 + 15 * 4.32)) < 0.001)
    assert.equal(s.key("Enter"), true)
    yield* advance(117)
    assert.equal(yield* handle.read(state => state.current.id), race.id)
    assert.equal(s.positions.at(-1), last)
    yield* handle.stop
    s.assertReleased()
  }))
}))

it.live("a restored host draws the saved stack immediately, binds its foreground and resets frame timing", () => Effect.gen(function*() {
  const s = surface()
  yield* Effect.scoped(Effect.gen(function*() {
    const advance = (time: number) => Effect.promise(() => s.advance(time))
    const handle = yield* BrowserHost.mountEffect(RelayScreen, {}, s.canvas)
    yield* advance(0)
    s.key("Enter")
    yield* advance(50)
    s.key("KeyP")
    yield* advance(67)
    const last = s.positions.at(-1)
    const saved = yield* handle.checkpoint
    yield* handle.stop
    s.assertReleased()
    const copy = yield* BrowserHost.restore(RelayScreen, saved, s.canvas)
    assert.equal(yield* copy.checkpoint, saved)
    assert.equal(s.positions.at(-1), last)
    assert.equal(s.key("Space"), false)
    yield* advance(30000)
    assert.equal(yield* copy.read(s => s.tick), 4)
    assert.ok(s.key("Enter"))
    yield* advance(30017)
    assert.equal(yield* copy.read(s => s.current.name), "Race")
    assert.ok(s.key("Space"))
    yield* copy.stop
    assert.ok((yield* Effect.flip(BrowserHost.restore(Screen, saved, s.canvas))) instanceof Session.InvalidCheckpoint)
    s.assertReleased()
    const single = Rink.step(Rink.initial({}), { input: { steer: 1 } }).state
    const rink = yield* BrowserHost.restore(Screen, Rink.checkpoint(single), s.canvas)
    assert.equal(s.positions.at(-1), 162)
    assert.deepEqual(yield* rink.read(s => s), single)
  }))
  s.assertReleased()
}))

class Restart extends Message.make("Restart") {}

it.live("a sleeping scene is omitted and a replacement never interpolates from its predecessor", () => Effect.gen(function*() {
  const s = surface()
  const Root = Scene.define({
    name: "Practice", clock: Rink.spec.clock, messages: [PauseRun, Continue, Restart],
    model: Schema.Struct({ sleeping: Schema.Boolean, run: Schema.Int }),
    children: ({ model }) => ({
      rink: Scene.child(Rink, { props: {}, key: String(model.run), status: model.sleeping ? "sleeping" : "active" })
    })
  }).logic({
    init: () => ({ sleeping: false, run: 0 }),
    update: {
      PauseRun: $ => $.evolve({ sleeping: true }),
      Continue: $ => $.evolve({ sleeping: false }),
      Restart: $ => $.evolve({ run: n => n + 1 })
    }
  })
  const rink = Canvas.scene(Rink).make({
    profiles: [{ name: "Controls", bindings: { steer: Input.keys("ArrowLeft", "ArrowRight") } }],
    view: h => h.circle("puck", { x: h.lerp(m => m.x), y: 20, radius: 2, fill: "red" })
  })
  const stage = Canvas.scene(Root).make({ size: [320, 180], view: h => h.children.rink(rink) })
  yield* Effect.scoped(Effect.gen(function*() {
    const handle = yield* BrowserHost.mountEffect(stage, {}, s.canvas)
    const advance = (time: number) => Effect.promise(() => s.advance(time))
    yield* advance(0)
    s.key("ArrowRight")
    yield* advance(50)
    assert.equal(s.positions.at(-1), 164)
    yield* handle.send(Root, new PauseRun())
    const count = s.positions.length
    yield* advance(75)
    assert.equal(s.positions.length, count)
    yield* handle.send(Root, new Continue())
    yield* advance(100)
    assert.equal(s.positions.at(-1), 168)
    yield* handle.send(Root, new Restart())
    yield* advance(125)
    assert.equal(s.positions.at(-1), 160)
    yield* advance(150)
    assert.equal(s.positions.at(-1), 160)
  }))
  s.assertReleased()
}))

it.live("nested placements share one surface, preserve draw order and distinguish repeated logic after restore", () =>
  Effect.gen(function*() {
    const target = surface()
    const Pair = Scene.define({
      name: "Pair", children: () => ({
        left: Scene.child(Lobby, { props: {} }),
        right: Scene.child(Lobby, { props: {} })
      })
    }).logic({})
    const Root = Scene.define({
      name: "Root", children: () => ({ pair: Scene.child(Pair, { props: {} }) })
    }).logic({})
    const left = Canvas.scene(Lobby).make({
      view: h => h.circle("dot", { x: h.size[0], y: 0, radius: 1, fill: "red" })
    })
    const right = Canvas.scene(Lobby).make({
      size: [2, 2],
      view: h => h.circle("dot", { x: h.size[1], y: 0, radius: 1, fill: "blue" })
    })
    const pair = Canvas.scene(Pair).make({
      view: h => [
        h.children.right(right),
        h.circle("dot", { x: h.tick, y: 0, radius: 1, fill: "green" }),
        h.children.left(left)
      ]
    })
    const screen = Canvas.scene(Root).make({ size: [90, 60], view: h => h.children.pair(pair) })
    yield* Effect.scoped(Effect.gen(function*() {
      const handle = yield* BrowserHost.mountEffect(screen, {}, target.canvas)
      assert.deepEqual(target.positions, [60, 0, 90])
      yield* handle.resize([120, 80])
      yield* Effect.promise(() => target.advance(0))
      yield* Effect.promise(() => target.advance(17))
      assert.deepEqual(target.positions.slice(-3), [80, 1, 120])
      const saved = yield* handle.checkpoint
      yield* handle.stop
      const restored = yield* BrowserHost.restore(screen, saved, target.canvas)
      assert.deepEqual(target.positions.slice(-3), [60, 1, 90])
      assert.equal(yield* restored.checkpoint, saved)
    }))
    target.assertReleased()
  }))

it.live("a crossfade holds pixels while the outgoing scene releases its owner", () => Effect.gen(function*() {
  const s = surface()
  let captures = 0
  const alphas: number[] = []
  const ctx = s.canvas.getContext("2d")!
  Object.assign(ctx, {
    save() {}, restore() {},
    drawImage() { alphas.push(ctx.globalAlpha) }
  })
  Object.assign(s.doc, {
    createElement: () => ({ getContext: () => ({ drawImage() { captures++ } }) })
  })
  let released = false
  const prep = Scene.prepare(Lobby, Effect.addFinalizer(() => Effect.sync(() => { released = true })))
  const Fade = Scene.define({
    name: "Fade", model: Schema.Boolean, messages: [PauseRun],
    children: ({ model }) => ({
      lobby: !model && Scene.child(Lobby, { props: {} }),
      menu: model && Scene.child(Pause, { props: {} })
    })
  }).logic({ init: () => false, update: { PauseRun: $ => $.set(true) } })
  const program = Fade.pipe(Scene.withPreparation(prep))
  const lobby = Canvas.scene(Lobby).make({ view: () => { assert.equal(released, false); return [] } })
  const menu = Canvas.scene(Pause).make({ view: () => [] })
  const screen = Canvas.scene(program).make({
    size: [320, 180], crossfadeMs: 100,
    view: h => [h.children.lobby(lobby), h.children.menu(menu)]
  })
  yield* Effect.scoped(Effect.gen(function*() {
    const handle = yield* BrowserHost.mountEffect(screen, {}, s.canvas)
    const advance = (time: number) => Effect.promise(() => s.advance(time))
    yield* advance(0)
    yield* handle.send(Fade, new PauseRun())
    yield* advance(20)
    assert.ok(released)
    yield* advance(70)
    yield* advance(120)
    assert.equal(captures, 1)
    assert.deepEqual(alphas, [1, 0.5])
  }))
  s.assertReleased()
}))

it.live("view assets are isolated per mount and remain leased until a replacement commits", () => Effect.gen(function*() {
  const a = surface()
  const b = surface()
  const ref = Asset.text("title")
  const frames: string[] = []
  const ready = yield* Deferred.make<void>()
  const Title = Scene.define({
    name: "Title", model: Schema.Int, messages: [Restart],
    children: ({ model }) => ({
      lobby: Scene.child(Lobby, { props: {}, key: String(model) }),
      next: model > 0 && Scene.child(Pause, { props: {} })
    })
  }).logic({ init: () => 0, update: { Restart: $ => $.set($.model + 1) } })
  const game = Title.pipe(Scene.withPreparation(Scene.resources(Pause, () => Deferred.await(ready))))
  const lobby = Canvas.scene(Lobby).withAssets({ title: ref }).make({
    view: h => { frames.push(h.assets.title); return [] }
  })
  const next = Canvas.scene(Pause).make({ view: () => [] })
  const screen = Canvas.scene(game).make({
    size: [80, 40],
    view: h => [h.children.lobby(lobby), h.children.next(next)]
  })

  yield* Effect.scoped(Effect.gen(function*() {
    let version = 0
    const store = yield* Asset.make({ maxEntries: 0, fetch: async () => new Response("v" + ++version) })
    const mount = (target: HTMLCanvasElement) =>
      BrowserHost.mountEffect(screen, {}, target).pipe(Effect.provideService(Asset.Store, store))
    const left = yield* mount(a.canvas)
    yield* store.invalidate(ref)
    const right = yield* mount(b.canvas)
    yield* Effect.promise(() => a.advance(0))
    assert.deepEqual(frames, ["v1", "v2", "v1"])
    yield* left.send(Title, new Restart())
    yield* Effect.promise(() => a.advance(17))
    while ((yield* store.stats).leases < 3) yield* Effect.yieldNow
    assert.equal((yield* store.stats).leases, 3)
    assert.equal(frames.at(-1), "v1")
    yield* Deferred.succeed(ready, undefined)
    yield* Effect.yieldNow
    yield* Effect.promise(() => a.advance(34))
    assert.equal(frames.at(-1), "v2")
    assert.equal((yield* store.stats).resident, 1)
    yield* left.stop
    assert.equal((yield* store.stats).leases, 1)
    yield* right.stop
    assert.equal((yield* store.stats).resident, 0)
    const restored = yield* BrowserHost.restore(screen, yield* left.checkpoint, a.canvas)
      .pipe(Effect.provideService(Asset.Store, store))
    assert.equal(frames.at(-1), "v3")
    assert.equal((yield* store.stats).leases, 1)
    yield* restored.stop
    assert.equal((yield* store.stats).leases, 0)
  })).pipe(Effect.timeout("3 seconds"))
  a.assertReleased()
  b.assertReleased()
}))

it.live("a live view swap keeps the same child, its input and the previous picture until ready", () =>
  Effect.scoped(Effect.gen(function*() {
    const s = surface()
    const Shell = Scene.define({
      name: "Shell", model: Schema.Int, messages: [Restart],
      children: () => ({ rink: Scene.child(Rink, { props: {} }) })
    }).logic({ init: () => 0, update: { Restart: $ => $.set($.model + 1) } })
    const requests: { signal: AbortSignal; done: (value: Response) => void }[] = []
    const store = yield* Asset.make({ maxEntries: 0, fetch: (_, { signal }) => new Promise<Response>((done, reject) => {
      requests.push({ signal, done })
      signal.addEventListener("abort", () => reject(new Error("cancelled")))
    }) })
    const alternate = Canvas.scene(Rink).withAssets({ label: Asset.text("label") }).make({
      profiles: [{ name: "Controls", bindings: { steer: Input.keys("KeyA", "KeyD") } }],
      view: h => h.circle("puck", { x: Number(h.assets.label), y: 0, radius: 1, fill: "#fff" })
    })
    let views = 0
    const screen = Canvas.scene(Shell).make({
      size: [320, 180], view: (h, model) => {
        views++
        assert.equal(h.children.rink.active, true)
        assert.equal(h.children.rink.status, "active")
        return [
          h.circle("before", { x: model, y: 0, radius: 1, fill: "red" }),
          model === 4 ? null : h.children.rink(model % 2 ? alternate : Screen, {
            profiles: [{
              name: "Shortcuts", onPress: { KeyR: new Restart() },
              bindings: { steer: model % 2 ? Input.keys("KeyA", "KeyD") : Input.keys("ArrowLeft", "ArrowRight") }
            }]
          }),
          h.circle("after", { x: -1, y: 0, radius: 1, fill: "blue" })
        ]
      }
    })
    const game = yield* Session.open(Shell, {})
    yield* game.step()
    assert.equal(views, 0)
    const host = yield* BrowserHost.mountEffect(screen, {}, s.canvas).pipe(Effect.provideService(Asset.Store, store))
    const id = yield* host.read(s => s.current.id)
    const advance = (time: number) => Effect.promise(() => s.advance(time))
    const change = (time: number) => Effect.andThen(host.send(Shell, new Restart()), advance(time))
    yield* advance(0)
    assert.equal(s.key("ArrowRight"), true)
    yield* change(17)
    while (requests.length < 1) yield* Effect.yieldNow
    assert.equal(s.key("KeyD"), false)
    assert.deepEqual(s.positions.slice(-3), [1, 160.04, -1])
    yield* change(34)
    while (!requests[0]!.signal.aborted) yield* Effect.yieldNow
    assert.equal((yield* store.stats).leases, 0)
    yield* change(51)
    while (requests.length < 2) yield* Effect.yieldNow
    requests[1]!.done(new Response("42"))
    while ((yield* store.stats).loading) yield* Effect.yieldNow
    yield* Effect.yieldNow
    yield* advance(68)
    assert.deepEqual(s.positions.slice(-3), [3, 42, -1])
    assert.equal(s.key("KeyD"), true)
    assert.equal(s.key("ArrowRight"), false)
    // New but equivalent controls each frame must not clear the held key.
    const focused = yield* host.read(s => s.current)
    assert.equal(focused.state.tick, 4)
    if (focused.name === "Rink") assert.equal(focused.state.model.x, 168)
    assert.equal(yield* host.read(s => s.current.id), id)
    assert.equal((yield* store.stats).leases, 1)
    yield* change(85)
    assert.deepEqual(s.positions.slice(-2), [4, -1])
    assert.equal(s.key("KeyD"), false)
    assert.equal((yield* store.stats).leases, 0)
    assert.equal(yield* host.read(s => s.current.id), id)
    yield* host.stop
    s.assertReleased()
  })).pipe(Effect.timeout("3 seconds")))

it.live("duplicate placements are rejected on mount before the surface starts", () => Effect.gen(function*() {
  const s = surface()
  const menu = Canvas.scene(Lobby).make({ view: () => null })
  const screen = Canvas.scene(WindRelay).make({
    size: [80, 40], view: h => [h.children.lobby(menu), h.children.lobby(menu)]
  })
  const result = yield* Effect.exit(Effect.scoped(BrowserHost.mountEffect(screen, {}, s.canvas)))
  assert.ok(Exit.isFailure(result))
  assert.match(String(result.cause), /Duplicate child placement lobby/)
  s.assertReleased()
}))

it.live("a failed candidate leaves the previous placement and its shortcuts playable", () =>
  Effect.scoped(Effect.gen(function*() {
    const s = surface()
    const menu = Canvas.scene(Lobby).make({
      view: h => h.circle("menu", { x: 12, y: 0, radius: 1, fill: "#fff" })
    })
    const game = Canvas.scene(Race).withAssets({ label: Asset.text("bad") }).make({
      view: () => { throw new Error("An unready view cannot paint") }
    })
    const screen = Canvas.scene(WindRelay).make({
      size: [80, 40],
      view: (h, model) => model._tag === "Lobby"
        ? h.children.lobby(menu, { profiles: [{ name: "Shortcuts", onPress: { Enter: new Start({ runId: "run" }) } }] })
        : h.children.race(game)
    })
    const store = yield* Asset.make({ fetch: async () => new Response(null, { status: 404 }) })
    const host = yield* BrowserHost.mountEffect(screen, {}, s.canvas).pipe(Effect.provideService(Asset.Store, store))
    yield* Effect.promise(() => s.advance(0))
    assert.equal(s.key("Enter"), true)
    yield* Effect.promise(() => s.advance(17))
    let time = 17
    while (yield* host.read(s => s.pending !== undefined)) yield* Effect.promise(() => s.advance(time += 17))
    assert.equal(yield* host.read(s => s.lastTransition?._tag), "TransitionFailed")
    assert.equal(yield* host.read(s => s.current.name), "Lobby")
    assert.equal(s.positions.at(-1), 12)
    assert.equal(s.key("Enter"), true)
    assert.equal((yield* store.stats).leases, 0)
  })).pipe(Effect.timeout("3 seconds")))

it.live("graphical parents see the pending and hosted states of a join and restore the local view", () =>
  Effect.scoped(Effect.gen(function*() {
    const s = surface()
    const ready = yield* Deferred.make<void>()
    const arena = Scene.child(Rink, { props: {} })
    const App = Scene.define({
      name: "Arena", messages: [Restart], children: () => ({ arena })
    }).logic({
      update: { Restart: $ => $.run(arena.join(Effect.andThen(Deferred.await(ready), Session.open(Rink, {})))) }
    })
    const online = Canvas.scene(Rink).withAssets({ banner: Asset.text("banner") }).make({
      view: h => h.circle("banner", { x: Number(h.assets.banner), y: 0, radius: 1, fill: "#fff" })
    })
    const screen = Canvas.scene(App).make({
      size: [320, 180], view: h => [
        h.children.arena(h.children.arena.hosted ? online : Screen),
        h.children.arena.pending ? h.circle("wait", { x: 2, y: 0, radius: 1, fill: "#fff" }) : null
      ]
    })
    const store = yield* Asset.make({ fetch: async () => new Response("90") })
    const host = yield* BrowserHost.mountEffect(screen, {}, s.canvas).pipe(Effect.provideService(Asset.Store, store))
    assert.equal((yield* store.stats).leases, 0)
    yield* Effect.promise(() => s.advance(0))
    yield* host.send(App, new Restart())
    yield* Effect.promise(() => s.advance(17))
    assert.deepEqual(s.positions.slice(-2), [160, 2])
    yield* Deferred.succeed(ready, undefined)
    while (!(yield* store.stats).resident) yield* Effect.yieldNow
    yield* Effect.yieldNow
    yield* Effect.promise(() => s.advance(34))
    assert.equal(yield* host.read(s => s.current.hosted), true)
    assert.equal(s.positions.at(-1), 90)
    const checkpoint = yield* host.checkpoint
    yield* host.stop
    const local = yield* BrowserHost.restore(screen, checkpoint, s.canvas).pipe(Effect.provideService(Asset.Store, store))
    assert.equal(s.positions.at(-1), 160)
    assert.equal((yield* store.stats).leases, 0)
    yield* local.stop
    s.assertReleased()
  })).pipe(Effect.timeout("3 seconds")))

it.live("a custom renderer shares the host clock, with a single scene's assets and resize", () => Effect.gen(function*() {
  const s = surface()
  Object.assign(s.canvas, { getContext() { assert.fail("The host opened a drawing context") } })
  const log: string[] = []
  const adapter = Renderer.define({
    draw: { label: (text: string) => text },
    open: (canvas, size) => Effect.acquireRelease(Effect.sync(() => {
      assert.equal(canvas, s.canvas)
      log.push("open " + size)
      return {
        resize: (next: Renderer.Size) => { log.push("resize " + next) },
        present: (panels: readonly Renderer.Batch<string>[]) => { log.push(panels[0]!.nodes.join("")) }
      }
    }), () => Effect.sync(() => { log.push("close") }))
  })
  const screen = adapter.scene(Rink).withAssets({ name: Asset.text("data:,rink") }).make({
    size: [32, 16],
    view: h => h.label(`${h.assets.name} ${h.tick} ${h.size}`)
  })
  yield* Effect.scoped(Effect.gen(function*() {
    const handle = yield* BrowserHost.mountEffect(screen, {}, s.canvas)
    assert.equal((yield* Asset.stats).leases, 1)
    yield* Effect.promise(() => s.advance(0))
    yield* handle.resize([64, 32])
    yield* Effect.promise(() => s.advance(25))
    yield* handle.stop
    assert.equal((yield* Asset.stats).leases, 0)
    yield* handle.resize([12, 10])
  })).pipe(Effect.provide(Asset.layer()))
  assert.deepEqual(log, ["open 32,16", "rink 0 32,16", "rink 0 32,16", "resize 64,32", "rink 1 64,32", "close"])
  s.assertReleased()
}))

it.live("a failed first view releases the device and input before the outer scope closes", () => Effect.gen(function*() {
  const s = surface()
  let closed = 0
  const adapter = Renderer.define({
    draw: {},
    open: () => Effect.acquireRelease(
      Effect.succeed({ resize() {}, present() { throw new Error("draw failed") } }),
      () => Effect.sync(() => { closed++ })
    )
  })
  const screen = adapter.scene(Rink).make({ size: [4, 4], view: () => [] })
  yield* Effect.scoped(Effect.gen(function*() {
    const result = yield* Effect.exit(BrowserHost.mountEffect(screen, {}, s.canvas))
    assert.ok(Exit.isFailure(result))
    assert.equal(closed, 1)
    s.assertReleased()
  }))
  assert.equal(closed, 1)
}))

it.live("a viewport owns one animation loop, clears old edges and leaves the session clock alone", () =>
  Effect.gen(function*() {
    const s = surface()
    let mounts = 0, releases = 0, steps = 0
    const calls: string[] = []
    const live = (name: string) => ({ name, step: () => Effect.sync(() => { steps++ }) })
    const view = BrowserHost.view(s.canvas, {
      layout: Input.empty, profiles: [{ name: "Shortcuts", onPress: { Space: "boost" } }],
      mount: Effect.acquireRelease(
        Effect.sync(() => {
          mounts++
          return (session: ReturnType<typeof live>, frame: BrowserHost.ViewFrame<typeof Input.empty, string>) =>
            Effect.sync(() => { calls.push([session.name, ...frame.commands].join(" ")) })
        }),
        () => Effect.sync(() => { releases++ })
      )
    })
    yield* Effect.scoped(Effect.gen(function*() {
      const screen = yield* Game.viewport(view)
      yield* screen.show(Effect.succeed(live("one")))
      yield* Effect.promise(() => s.advance(0))
      assert.ok(s.key("Space"))
      yield* screen.show(Effect.succeed(live("two")))
      yield* Effect.promise(() => s.advance(1000))
      assert.ok(s.key("Space"))
      yield* Effect.promise(() => s.advance(2000))
    }))
    s.assertReleased()
    assert.deepEqual(calls, ["one", "two", "two boost"])
    assert.deepEqual([mounts, releases, steps], [1, 1, 0])
  }))

it.live("opening a viewport borrows a frame and scopes device and assets without starting another game", () =>
  Effect.scoped(Effect.gen(function*() {
    let starts = 0
    let disposed = 0
    const orders: string[] = []
    const track = Scene.define({ name: "Track" }).logic({ init: () => { starts++; return {} } })
    const frame = track.initial({})
    const screen = Renderer.define<null, string, never>({
      draw: null,
      open: () => Effect.acquireRelease(Effect.succeed({
        resize() {},
        present: (batches, id, time) => { orders.push([id, time, batches[0]!.id, batches[0]!.nodes[0]].join(":")) }
      }), () => Effect.sync(() => { disposed++ }))
    }).scene(track).withAssets({ title: Asset.text("title") }).make({
      size: [100, 40],
      view: h => h.assets.title + h.tick
    })
    const store = yield* Asset.make({ maxEntries: 0, fetch: async () => new Response("Borrowed") })
    yield* Effect.scoped(Effect.gen(function*() {
      const viewport = yield* screen.open(surface().canvas).pipe(Effect.provideService(Asset.Store, store))
      viewport.draw(42, { ...frame, slots: [0], size: screen.size, lerp: f => f(frame.model), alpha: 1, dropped: 0, backlog: 0 }, 17)
      assert.equal(disposed, 0)
    }))
    assert.equal(disposed, 1)
    assert.equal(starts, 1)
    assert.deepEqual(orders, ["42:17:42:Borrowed0"])
  })))

it("isolates immediate paint operations, including failed draws", () => {
  let depth = 0
  const ctx = { save: () => depth++, restore: () => depth-- } as unknown as CanvasRenderingContext2D
  assert.throws(() => Canvas.drawNodes(ctx, [
    Canvas.draw.paint("water", () => assert.equal(depth, 1)),
    Canvas.draw.paint("sky", () => { throw new Error("paint failed") })
  ]), /paint failed/)
  assert.equal(depth, 0)
})
