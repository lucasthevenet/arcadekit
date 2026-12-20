import assert from "node:assert/strict"
import { test } from "vitest"
import { Session, Input } from "arcadekit"
import { Devices } from "arcadekit/testing"

test("scheduled events run in order on absolute ticks, including taps between samples and repeats", () => {
  const devices = Devices.make(Input.layout({ move: Input.axis() }), {
    bindings: { move: Input.keys("ArrowLeft", "ArrowRight") },
    triggers: [Input.repeat(Input.key("KeyZ"), "zap", { delay: 2, interval: 2 })],
    onPress: { Space: "jump", Enter: "continue" }
  })
  devices.at(3, d => d.tap("Space").key("ArrowLeft", false))
    .at(1, d => d.key("ArrowLeft", true).key("KeyZ", true))
    .at(3, d => d.tap("Enter"))
    .at(6, d => d.key("KeyZ", false))
  const frames = devices.advance(6)
  assert.deepEqual(frames.map(f => f.input.move), [-1, -1, 0, 0, 0, 0])
  assert.deepEqual(frames.map(f => f.commands), [["zap"], [], ["jump", "continue", "zap"], [], ["zap"], []])
  assert.equal(devices.tick, 6)
  assert.throws(() => devices.at(6, () => {}), RangeError)
  assert.throws(() => devices.advance(-1), RangeError)
  assert.throws(() => devices.at(7, async () => {}).sample(), /synchronous/)
})

test("pointer motion, multi-touch ownership, cancellation and scroll use production bindings", () => {
  const left = { x: 0, y: 0, width: 0.5, height: 1 }
  const right = { ...left, x: 0.5 }
  const devices = Devices.make(Input.layout({
    move: Input.axis(), held: Input.button(), drag: Input.axis(), zoom: Input.axis(), click: Input.button()
  }), {
    bindings: { move: Input.touchAxis("x", left), held: Input.touch(right), drag: Input.delta("x", 10),
      zoom: Input.wheel(), click: Input.mouse() },
    triggers: [Input.release(Input.touch(right), "lift")]
  })
  const frame = devices.touch(1, "down", 0.125, 0.5).touch(2, "down", 0.75, 0.5)
    .pointer({ type: "move", id: 3, device: "pen", x: 0.8, y: 1, dx: 4, buttons: 1 })
    .wheel(0, -35).sample()
  assert.deepEqual(frame.input, { move: -0.5, held: true, drag: 0.4, zoom: -0.35, click: true })
  const next = devices.touch(1, "move", 0.9, 0.5).touch(2, "cancel", 0.8, 0.5).sample()
  assert.deepEqual(next.input, { move: 1, held: false, drag: 0, zoom: 0, click: true })
  assert.deepEqual(next.commands, [])
  assert.deepEqual(devices.blur().sample().input, { move: 0, held: false, drag: 0, zoom: 0, click: false })
})

test("pad snapshots copy mutable inputs, support multiple slots and require release after blur", () => {
  const devices = Devices.make(Input.layout({ x: Input.axis(), thrust: Input.axis(), fire: Input.button() }), {
    bindings: { x: Input.gamepadAxis("RightX", 1), thrust: Input.gamepadValue("LeftTrigger"),
      fire: Input.gamepad("South") },
    triggers: [Input.press(Input.gamepad("South"), "down"), Input.release(Input.gamepad("South"), "up")]
  })
  const axes = [0, 0, -0.8]
  devices.pad(1, { axes, buttons: [] }).button(0, "LeftTrigger", 0.7).button(0, "South", true)
  axes[2] = 0.2
  assert.deepEqual(devices.sample(), { input: { x: -0.8, thrust: 0.7, fire: true }, commands: ["down"] })
  assert.deepEqual(devices.blur().sample(), { input: { x: 0, thrust: 0, fire: false }, commands: [] })
  devices.axis(1, "RightX", 0).button(0, "South", false).sample()
  assert.deepEqual(devices.axis(1, "RightX", 0.5).button(0, "South", true).sample().commands, ["down"])
  assert.deepEqual(devices.pad(0, null).sample(), { input: { x: 0.5, thrust: 0, fire: false }, commands: [] })
  assert.throws(() => devices.axis(0, 0, 1.1), RangeError)
  assert.throws(() => devices.button(0, 0, -1), RangeError)
  assert.throws(() => devices.wheel(0, Infinity), RangeError)
})

test("virtual keyboards preserve input overflow and focus-loss semantics", () => {
  const devices = Devices.make(Input.empty, { onPress: { Space: "jump" } }, { inputCapacity: 1 })
  assert.throws(() => devices.tap("Space").tap("Space").sample(), Session.InputFull)
  assert.deepEqual(devices.tap("Space").blur().sample().commands, [])
})
