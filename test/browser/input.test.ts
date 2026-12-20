import { afterEach, expect, it, vi } from "@effect/vitest"
import { Effect } from "effect"
import { cdp, userEvent } from "vitest/browser"
import { Input } from "arcadekit"
import { BrowserInput } from "arcadekit/browser"

const zone = { x: 0, y: 0, width: 0.5, height: 1 }
const layout = Input.layout({
  steer: Input.axis(), x: Input.axis(), y: Input.axis(), zoom: Input.axis(), drag: Input.button(),
  left: Input.axis(), right: Input.axis(), walk: Input.axis()
})
const controls = (canvas: HTMLCanvasElement) => BrowserInput.open(canvas, layout, [Input.profile(layout, {
  name: "Controls", bindings: {
    steer: Input.keys("KeyA", "KeyD"), drag: Input.mouse(),
    x: Input.pointer("x"), y: Input.pointer("y"), zoom: Input.wheel(),
    left: Input.touchAxis("x", zone), right: Input.touchAxis("x", { ...zone, x: 0.5 }),
    walk: Input.padAxis("LeftX")
  },
  triggers: [
    Input.press(Input.mouse(), "down"), Input.release(Input.mouse(), "up"),
    Input.press(Input.touch(zone), "tap"), Input.press(Input.pad("South"), "pad")
  ]
})])

const surface = Effect.acquireRelease(Effect.sync(() => {
  const canvas = document.createElement("canvas")
  canvas.width = 1200
  canvas.height = 600
  canvas.style.cssText = "position:fixed;left:0;top:0;width:400px;height:200px;touch-action:pan-y"
  const field = document.createElement("input")
  document.body.append(canvas, field)
  return { canvas, field }
}), ({ canvas, field }) => Effect.sync(() => { canvas.remove(); field.remove() }))

afterEach(() => { vi.restoreAllMocks() })

it.live("pointer capture follows the cursor outside the canvas and wheel deltas last one tick", () => Effect.gen(function*() {
  const { canvas } = yield* surface
  const { sample } = yield* controls(canvas)
  const session = cdp()
  yield* Effect.promise(() => session.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 100, y: 150 }))
  yield* Effect.promise(() => session.send("Input.dispatchMouseEvent", {
    type: "mousePressed", button: "left", buttons: 1, clickCount: 1, x: 100, y: 150
  }))
  expect(yield* sample).toMatchObject({ commands: ["down"], input: { x: -0.5, y: 0.5, drag: true } })
  yield* Effect.promise(() => session.send("Input.dispatchMouseEvent", {
    type: "mouseMoved", button: "left", buttons: 1, x: 500, y: 220
  }))
  expect((yield* sample).input.x).toBe(1)
  yield* Effect.promise(() => session.send("Input.dispatchMouseEvent", {
    type: "mouseReleased", button: "left", x: 500, y: 220
  }))
  expect((yield* sample).commands).toEqual(["up"])
  yield* Effect.promise(async () => {
    const scrolled = new Promise<void>(resolve => canvas.addEventListener("wheel", () => resolve(), { once: true }))
    await session.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: 300, y: 50, deltaX: 0, deltaY: -75 })
    await scrolled
  })
  expect((yield* sample).input.zoom).toBe(-0.75)
  expect((yield* sample).input.zoom).toBe(0)
}))

it.live("two touches retain their zones until cancelled", () => Effect.gen(function*() {
  const { canvas } = yield* surface
  const { sample } = yield* controls(canvas)
  const session = cdp()
  const touch = (type: "touchStart" | "touchMove" | "touchCancel", ...touchPoints: { x: number; y: number; id: number }[]) =>
    Effect.promise(() => session.send("Input.dispatchTouchEvent", { type, touchPoints }))
  yield* touch("touchStart", { x: 50, y: 40, id: 1 }, { x: 350, y: 80, id: 2 })
  expect(yield* sample).toMatchObject({ commands: ["tap"], input: { left: -0.5, right: 0.5 } })
  yield* touch("touchMove", { x: 250, y: 80, id: 1 }, { x: 250, y: 150, id: 2 })
  expect((yield* sample).input).toMatchObject({ left: 1, right: -0.5 })
  yield* touch("touchCancel")
  expect((yield* sample).input).toMatchObject({ left: 0, right: 0 })
}))

it.live("keyboard bindings respect focus and release the canvas on scope exit", () => Effect.gen(function*() {
  const { canvas, field } = yield* surface
  yield* Effect.scoped(Effect.gen(function*() {
    const { sample } = yield* controls(canvas)
    expect(getComputedStyle(canvas).touchAction).toBe("none")
    canvas.focus()
    yield* Effect.promise(() => userEvent.keyboard("{d>}"))
    expect((yield* sample).input.steer).toBe(1)
    field.focus()
    yield* Effect.promise(() => userEvent.keyboard("{/d}Dad"))
    expect(field.value).toBe("Dad")
    expect((yield* sample).input.steer).toBe(0)
  }))
  expect(canvas.hasAttribute("tabindex")).toBe(false)
  expect(getComputedStyle(canvas).touchAction).toBe("pan-y")
  expect(canvas.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyD", cancelable: true }))).toBe(true)
}))

it.live("held gamepad buttons do not fire again on focus and unplugging resets the axis", () => Effect.gen(function*() {
  const { canvas, field } = yield* surface
  const pad = (x: number, pressed: boolean): Gamepad => ({
    id: "test", index: 0, connected: true, mapping: "standard", timestamp: performance.now(), hapticActuators: [],
    axes: [x], buttons: [{ pressed, touched: pressed, value: Number(pressed) }],
    vibrationActuator: { playEffect: async () => "complete", reset: async () => "complete", pulse: async () => true }
  })
  const pads = vi.spyOn(navigator, "getGamepads").mockReturnValue([pad(0, false)])
  const { sample } = yield* controls(canvas)
  canvas.focus()
  yield* sample
  pads.mockReturnValue([pad(-0.75, true)])
  expect(yield* sample).toMatchObject({ commands: ["pad"], input: { walk: -0.75 } })
  field.focus()
  yield* sample
  canvas.focus()
  expect((yield* sample).commands).toEqual([])
  pads.mockReturnValue([null])
  expect((yield* sample).input.walk).toBe(0)
}))
