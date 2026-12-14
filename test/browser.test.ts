import { strict as assert } from "node:assert"
import { test } from "node:test"
import { Effect, Exit, Fiber, Scope } from "effect"
import { BrowserHost, Canvas } from "arcadekit/browser"
import { Boost, Race } from "../examples/race.ts"
import { mount, Screen } from "../examples/rink.ts"

// Drive the host with explicit repaint times. No timers, DOM globals or real display.
function surface() {
  let frame: FrameRequestCallback | undefined
  let ready: (() => void) | undefined
  let id = 0
  const win = Object.assign(new EventTarget(), {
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
    clearRect() {}, beginPath() {}, fill() {}, fillRect() {},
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
      assert.equal(frame, undefined)
      assert.equal(canvas.tabIndex, -1)
      assert.equal(this.key("ArrowRight"), false)
      assert.equal(this.key("Space"), false)
    }
  }
}

test("interpolation, visibility changes and explicit stop", async t => {
  const s = surface()
  const scope = Scope.makeUnsafe()
  t.after(() => Effect.runPromise(Scope.close(scope, Exit.void)))
  const handle = await Effect.runPromise(BrowserHost.mountEffect(Screen, {}, s.canvas).pipe(Scope.provide(scope)))
  const state = () => Effect.runSync(handle.read(s => [s.tick, s.model.x]))
  assert.deepEqual(s.positions, [160])
  await s.advance(0)
  assert.equal(s.key("ArrowRight"), true)
  await s.advance(25)
  assert.deepEqual(state(), [1, 162])
  assert.equal(s.positions.at(-1), 161)
  s.doc.hidden = true
  s.doc.dispatchEvent(new Event("visibilitychange"))
  await s.advance(200)
  s.doc.hidden = false
  s.doc.dispatchEvent(new Event("visibilitychange"))
  await s.advance(12000)
  await s.advance(12017)
  assert.deepEqual(state(), [2, 162])
  await Effect.runPromise(handle.stop)
  await Effect.runPromise(handle.awaitExit)
  s.assertReleased()
})

test("an action consumes a key edge once across multiple ticks and cleans up with its scope", async () => {
  const s = surface()
  const screen = Canvas.scene(Race).make({
    size: [200, 40], onPress: { Space: new Boost() },
    view: (h, f) => h.rect("track", { x: 0, y: 0, width: f.model.distance, height: 8, fill: "blue" })
  })
  await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const handle = yield* BrowserHost.mountEffect(screen, { runId: "local" }, s.canvas, { inputCapacity: 1 })
    yield* Effect.promise(() => s.advance(0))
    assert.equal(s.key("Space"), true)
    s.key("Space", true)
    s.key("Space")
    yield* Effect.promise(() => s.advance(5))
    yield* Effect.promise(() => s.advance(70))
    assert.deepEqual(yield* handle.read(a => [a.tick, a.model.distance, a.model.charges]), [4, 16, 1])
  })))
  s.assertReleased()
})

test("interrupting a Layer cancels the scheduled frame and removes listeners", async () => {
  const s = surface()
  const fiber = mount(s.canvas)
  await s.advance(0)
  await Effect.runPromise(Fiber.interrupt(fiber))
  s.assertReleased()
})

test("a missing drawing context reports a typed startup error", async () => {
  const s = surface()
  Object.assign(s.canvas, { getContext: () => null })
  const error = await Effect.runPromise(Effect.flip(Effect.scoped(BrowserHost.mountEffect(Screen, {}, s.canvas))))
  assert.ok(error instanceof BrowserHost.CanvasUnavailable)
  s.assertReleased()
})
