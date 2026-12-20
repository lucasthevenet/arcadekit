import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect } from "effect"
import { Session, Input } from "arcadekit"
import { Multiplayer } from "arcadekit/multiplayer"
import { Replay } from "arcadekit/replay"
import { Dash, Race } from "../examples/multiplayer/multiplayer.ts"

const layout = Input.layout({ move: Input.axis(), boost: Input.button() })
const pad = (x: number, pressed = false): Input.GamepadState => ({
  axes: [x], buttons: [{ pressed, value: pressed ? 1 : 0 }]
})

it("taps are ordered between ticks, chords fire on the combined edge and repeats use ticks", () => {
  const combo = Input.chord(Input.key("ShiftLeft"), Input.key("Space"))
  const reader = Input.controller(layout, {
    bindings: { move: Input.keys("KeyA", "KeyD"), boost: combo },
    onPress: { Enter: "enter" },
    triggers: [
      Input.repeat(combo, "boost", { delay: 2, interval: 3 }),
      Input.release(combo, "stop")
    ]
  })
  reader.key("KeyA", true)
  reader.key("KeyD", true)
  reader.key("Space", true)
  reader.key("ShiftLeft", true)
  reader.key("ShiftLeft", true)
  reader.key("ShiftLeft", false)
  reader.key("Enter", true)
  reader.key("Enter", false)
  reader.key("ShiftLeft", true)
  const first = reader.sample()
  assert.deepEqual(first, { input: { move: 0, boost: true }, commands: ["boost", "stop", "enter", "boost"] })
  assert.ok(Object.isFrozen(first.input) && Object.isFrozen(first.commands))
  reader.key("KeyA", false)
  assert.deepEqual(reader.sample(), { input: { move: 1, boost: true }, commands: [] })
  assert.deepEqual(Array.from({ length: 4 }, () => reader.sample().commands), [["boost"], [], [], ["boost"]])
  reader.clear()
  assert.deepEqual(reader.sample(), { input: { move: 0, boost: false }, commands: [] })
})

it("a button combined across devices stays held until the last source releases", () => {
  const boost = Input.any(Input.key("KeyB"), Input.pad("South"), Input.mouse())
  const reader = Input.controller(layout, {
    bindings: { boost }, triggers: [Input.press(boost, "down"), Input.release(boost, "up")]
  })
  reader.key("KeyB", true)
  assert.deepEqual(reader.sample([pad(0, true)]).commands, ["down"])
  reader.key("KeyB", false)
  assert.deepEqual(reader.sample([pad(0, true)]), { input: { move: 0, boost: true }, commands: [] })
  assert.deepEqual(reader.sample([pad(0)]).commands, ["up"])
})

it("sticks rescale dead zones, apply curves and quantize before threshold crossings", () => {
  const stick = Input.analog(Input.padAxis("LeftX"), { deadZone: 0.25, curve: 2, quantize: 4, invert: true })
  const left = Input.threshold(stick, -0.5)
  const reader = Input.controller(layout, {
    bindings: { move: Input.strongest(stick, Input.keys("KeyA", "KeyD")), boost: left },
    triggers: [Input.press(left, "left"), Input.release(left, "lift")]
  })
  const read = (x: number) => reader.sample([pad(0), pad(x)])
  assert.equal(read(0.2).input.move, 0)
  assert.equal(read(-0.625).input.move, 0.25)
  assert.deepEqual(read(0.8125), { input: { move: -0.5, boost: true }, commands: ["left"] })
  reader.key("KeyD", true)
  assert.equal(read(1.2).input.move, -1)
  assert.equal(read(0.8).input.move, 1)
  assert.deepEqual(reader.sample([null, null]), { input: { move: 1, boost: false }, commands: [] })
  reader.clear()
  assert.equal(read(1).input.move, 0)
  assert.equal(read(0).input.move, 0)
  assert.deepEqual(read(1).commands, ["left"])
  assert.deepEqual(read(NaN).commands, ["lift"])
})

it("a gamepad disconnect cancels that pad without dropping another player's press", () => {
  const reader = Input.controllers(Input.empty, [
    { name: "One", gamepad: 0, triggers: [Input.release(Input.pad(0), "one")] },
    { name: "Two", gamepad: 1, seat: 1, triggers: [Input.press(Input.pad(0), "two")] }
  ], { players: 2 })
  reader.sample([pad(0, true), pad(0)])
  const frames = reader.sample([null, pad(0, true)])
  assert.deepEqual(frames.map(frame => frame.commands), [[], ["two"]])
})

it("touch zones follow each contact independently until lift or cancellation", () => {
  const left = { x: 0, y: 0, width: 0.5, height: 1 }
  const boost = Input.touch({ ...left, x: 0.5 })
  const reader = Input.controller(layout, {
    bindings: { move: Input.touchAxis("x", left), boost },
    triggers: [Input.press(boost, "go"), Input.release(boost, "stop")]
  })
  const touch = (type: Input.Pointer["type"], id: number, x: number) =>
    reader.pointer({ type, id, x, y: 0.5, device: "touch", buttons: 1 })
  touch("down", 1, 0.125)
  touch("down", 2, 0.5)
  assert.deepEqual(reader.sample(), { input: { move: -0.5, boost: true }, commands: ["go"] })
  touch("move", 1, 1.2)
  touch("move", 2, 0.01)
  assert.deepEqual(reader.sample(), { input: { move: 1, boost: true }, commands: [] })
  touch("cancel", 2, 0)
  touch("move", 2, 0.75)
  touch("up", 1, 0)
  assert.deepEqual(reader.sample(), { input: { move: 0, boost: false }, commands: [] })
  touch("down", 3, 1)
  touch("up", 3, 1)
  assert.deepEqual(reader.sample().commands, ["go", "stop"])
})

it("pointer positions persist and deltas accumulate for exactly one tick", () => {
  const reader = Input.controller(Input.layout({ x: Input.axis(), y: Input.axis(), dx: Input.axis(), zoom: Input.axis() }), {
    bindings: { x: Input.pointer("x"), y: Input.pointer("y"), dx: Input.delta("x", 20), zoom: Input.wheel() },
    triggers: [Input.press(Input.mouse("right"), "look")]
  })
  const pointer = { device: "pen", id: 1, x: 0.25, y: 1.25, buttons: 2 } as const
  reader.pointer({ ...pointer, type: "down" })
  reader.pointer({ ...pointer, type: "move", dx: -3 })
  reader.pointer({ ...pointer, type: "move", dx: -7 })
  reader.wheel(0, 80)
  reader.wheel(0, 40)
  assert.deepEqual(reader.sample(), { input: { x: -0.5, y: 1, dx: -0.5, zoom: 1 }, commands: ["look"] })
  assert.deepEqual(reader.sample(), { input: { x: -0.5, y: 1, dx: 0, zoom: 0 }, commands: [] })
})

it("local seats sample separate keyboards, analog triggers and pad slots into individual frames", () => {
  const reader = Input.controllers(layout, [
    Input.pair(Input.profile(layout, {
      name: "mint", bindings: { move: Input.keys("KeyA", "KeyD"), boost: Input.pad("South") }
    }), { seat: 0, gamepad: 0 }),
    Input.pair(Input.profile(layout, {
      name: "coral", bindings: { move: Input.padValue(0), boost: Input.pad("South") }
    }), { seat: 1, gamepad: 1 })
  ], { players: 2 })
  reader.key("KeyA", true)
  const frames = reader.sample([pad(1), pad(0, true)])
  assert.deepEqual(frames[0]!.input, { move: -1, boost: false })
  assert.deepEqual(frames[1]!.input, { move: 1, boost: true })
})

it.effect("sampled input and one-shot commands can feed a predicting client and replay headlessly", () =>
  Effect.gen(function*() {
    const host = yield* Multiplayer.host(Race, {}, { match: "controllers" })
    const client = yield* Multiplayer.client(Race, "mint", yield* host.snapshot("mint"))
    const recorder = yield* Replay.record(host)
    const reader = Input.controller(Race.input, {
      bindings: { move: Input.padAxis(0) },
      triggers: [Input.press(Input.pad("South"), new Dash())]
    })
    const frames = []
    for (let tick = 0; tick < 5; tick++) {
      const { input, commands } = reader.sample([pad(0.5, true)])
      for (const command of commands) yield* client.player.send(command)
      frames.push(yield* client.step(input))
      yield* host.step()
    }
    for (const frame of frames) yield* host.receive("mint", frame.packet)
    for (const _ of frames) yield* client.receive(yield* host.confirm())
    const end = yield* Replay.verify(Race.scene, yield* recorder.stop)
    assert.equal(end.state.model.ready.mint, 31)
    assert.deepEqual(end.state.model, yield* client.read(s => s.confirmed.model))
  }))

it("invalid bindings fail at setup and the input queue is bounded", () => {
  assert.throws(() => Input.analog(Input.pointer("y"), { deadZone: 1 }), RangeError)
  assert.throws(() => Input.analog(Input.pointer("x"), { quantize: 1.1 }), RangeError)
  assert.throws(() => Input.delta("x", 0), RangeError)
  assert.throws(() => Input.padAxis(-1), RangeError)
  assert.throws(() => Input.touch({ x: 0, y: 0.5, width: 1, height: 1 }), RangeError)
  assert.throws(() => Input.repeat(Input.key("KeyA"), "a", { delay: 1, interval: 0 }), RangeError)
  assert.throws(() => Input.controllers(layout, [{ name: "a" }, { name: "a" }]), TypeError)
  assert.throws(() => Input.controller(layout, { bindings: { move: Input.key("KeyA") as never } }), /axis binding/)
  assert.throws(() => Input.controller(layout, { bindings: { missing: Input.key("KeyA") } as never }), /Unknown input/)
  const reader = Input.controller(Input.empty, { onPress: { KeyA: "a" } }, { inputCapacity: 1 })
  reader.key("KeyA", true)
  reader.key("KeyA", false)
  reader.key("KeyA", true)
  assert.throws(() => reader.sample(), Session.InputFull)
  assert.deepEqual(reader.sample().commands, [])
})
