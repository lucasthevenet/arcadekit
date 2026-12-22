import assert from "node:assert/strict"
import { Schema } from "effect"
import { test } from "vitest"
import { Actions } from "arcadekit"
import { TestDevices } from "arcadekit/testing"

const Sail = Actions.actions("sail", {
  steer: Actions.axis([Actions.keys("KeyA", "KeyD"), Actions.padAxis("LeftX")], {
    steps: 4, seats: { 1: [Actions.keys("KeyJ", "KeyL")] }
  }),
  look: Actions.axis([Actions.pointer("x")]),
  boost: Actions.button([Actions.key("Space"), Actions.pad("South")], { seats: { 1: [Actions.key("KeyN")] } })
})
const Ui = Actions.actions("ui", {
  down: Actions.button([Actions.key("ArrowDown")], { repeat: { delay: 2, interval: 3 } }),
  confirm: Actions.button([Actions.key("Enter"), Actions.pad("South")])
})
const System = Actions.actions("system", { pause: Actions.button([Actions.pad("Start")], { global: true }) })

const one = (frames: readonly (readonly Actions.Frame[])[]) => frames.map(seats => seats[0]!)

test("a tap shorter than a tick is a press without a hold, and several taps are one press", () => {
  const seats = TestDevices.seats({ actions: [Sail] })
  assert.deepEqual(seats.tap("Space").sample()[0]!.actions, { "sail.boost": { held: false, pressed: true } })
  assert.deepEqual(seats.sample()[0]!.actions, {})
  const again = seats.tap("Space").tap("Space").tap("Space").sample()[0]!
  assert.deepEqual(again.actions, { "sail.boost": { held: false, pressed: true } })
  assert.deepEqual(again.groups, [])
  // The tick the button was down for any part of reads as down.
  assert.equal(Actions.read(again, Sail.boost), true)
  assert.equal(Actions.read(seats.sample()[0]!, Sail.boost), false)
})

test("a held button is pressed once, and a repeat button presses again on its repeat ticks", () => {
  const seats = TestDevices.seats({ actions: [Sail, Ui] })
  const held = one(seats.key("Space", true).advance(4))
  assert.deepEqual(held.map(frame => frame.actions["sail.boost"]), [
    { held: true, pressed: true }, { held: true, pressed: false },
    { held: true, pressed: false }, { held: true, pressed: false }
  ])
  assert.deepEqual(seats.key("Space", false).sample()[0]!.actions, {})
  const repeats = one(seats.key("ArrowDown", true).advance(8))
  assert.deepEqual(repeats.map(frame => Actions.pressed(frame, Ui.down)), [
    true, false, true, false, false, true, false, false
  ])
  assert.ok(repeats.every(frame => Actions.read(frame, Ui.down)))
})

test("repeat defaults to 20 ticks and then every 6", () => {
  assert.deepEqual(Actions.repeatDefault, { delay: 20, interval: 6 })
  const Menu = Actions.actions("menu", { up: Actions.button([Actions.key("ArrowUp")], { repeat: true }) })
  const seats = TestDevices.seats({ actions: [Menu] })
  const ticks = one(seats.key("ArrowUp", true).advance(28))
    .flatMap((frame, index) => Actions.pressed(frame, Menu.up) ? [index + 1] : [])
  assert.deepEqual(ticks, [1, 21, 27])
})

test("an axis quantizes to its steps, the strongest source wins and neutral is absent", () => {
  const seats = TestDevices.seats({ actions: [Sail] })
  assert.deepEqual(seats.axis(0, "LeftX", -0.8).sample()[0]!.actions, { "sail.steer": -0.75 })
  assert.deepEqual(seats.key("KeyD", true).sample()[0]!.actions, { "sail.steer": 1 })
  assert.deepEqual(seats.key("KeyD", false).axis(0, "LeftX", 0).sample()[0]!.actions, {})
  const pointer = seats.pointer({ type: "move", id: 1, device: "mouse", x: 0.75, y: 0.5, buttons: 0 })
  assert.deepEqual(pointer.sample()[0]!.actions, { "sail.look": 0.5 })
  assert.equal(Actions.read(pointer.sample()[0]!, Sail.look), 0.5)
})

test("each seat uses its own default bindings", () => {
  const seats = TestDevices.seats({ actions: [Sail], count: 2 })
  const frames = seats.key("KeyD", true).key("KeyL", true).tap("KeyN").sample()
  assert.deepEqual(frames[0]!.actions, { "sail.steer": 1 })
  assert.deepEqual(frames[1]!.actions, { "sail.steer": 1, "sail.boost": { held: false, pressed: true } })
})

test("a binding replaces the sources a seat drives an action with", () => {
  const seats = TestDevices.seats({
    actions: [Sail], bindings: { 0: [Actions.bind(Sail.boost, Actions.key("KeyB"))] }
  })
  assert.deepEqual(seats.tap("Space").sample()[0]!.actions, {})
  assert.deepEqual(seats.tap("KeyB").sample()[0]!.actions, { "sail.boost": { held: false, pressed: true } })
})

test("one physical button that drives two actions forms one press group", () => {
  const seats = TestDevices.seats({ actions: [Ui, Sail] })
  const frame = seats.button(0, "South", true).sample()[0]!
  assert.deepEqual(frame.groups, [["ui.confirm", "sail.boost"]])
  assert.deepEqual(frame.actions, {
    "ui.confirm": { held: true, pressed: true }, "sail.boost": { held: true, pressed: true }
  })
  const next = seats.sample()[0]!
  assert.deepEqual(next.groups, [])
  assert.deepEqual(seats.button(0, "South", false).tap("Space").sample()[0]!.groups, [])
})

test("a global button carries its flag and still joins a press group", () => {
  assert.equal(System.pause.control.global, true)
  assert.equal(Sail.boost.control.global, false)
  const Pause = Actions.actions("pause", { menu: Actions.button([Actions.pad("Start")]) })
  const seats = TestDevices.seats({ actions: [System, Pause] })
  const frame = seats.button(0, "Start", true).sample()[0]!
  assert.deepEqual(frame.groups, [["system.pause", "pause.menu"]])
})

test("losing focus releases held sources and drops the press", () => {
  const seats = TestDevices.seats({ actions: [Sail] })
  assert.deepEqual(seats.key("Space", true).blur().sample()[0]!.actions, {})
  assert.deepEqual(seats.key("Space", true).sample()[0]!.actions, { "sail.boost": { held: true, pressed: true } })
})

test("a prediction repeats held values and axes and never repeats a press", () => {
  const frame: Actions.Frame = {
    actions: {
      "sail.steer": -0.75, "sail.boost": { held: true, pressed: true }, "ui.confirm": { held: false, pressed: true }
    },
    groups: [["ui.confirm", "sail.boost"]], messages: []
  }
  const once = Actions.predict(frame)
  assert.deepEqual(once, {
    actions: {
      "sail.steer": -0.75, "sail.boost": { held: true, pressed: false }, "ui.confirm": { held: false, pressed: false }
    },
    groups: [], messages: []
  })
  assert.deepEqual(Actions.predict(once), once)
  assert.deepEqual(Actions.predict(Actions.neutral), Actions.neutral)
})

test("a frame round-trips through its schema", () => {
  const encode = Schema.encodeSync(Actions.Frame)
  const decode = Schema.decodeUnknownSync(Actions.Frame, { onExcessProperty: "error" })
  const seats = TestDevices.seats({ actions: [Ui, Sail] })
  const frame = seats.button(0, "South", true).axis(0, "LeftX", 0.5).key("ArrowDown", true).sample()[0]!
  assert.deepEqual(decode(JSON.parse(JSON.stringify(encode(frame)))), frame)
  assert.deepEqual(decode(encode(Actions.neutral)), Actions.neutral)
  assert.throws(() => decode({ actions: { "sail.boost": "down" }, groups: [], messages: [] }))
})

test("declarations reject names, sources and timings that cannot be sampled", () => {
  assert.throws(() => Actions.actions("sail.boat", {}), TypeError)
  assert.throws(() => Actions.actions("sail", { "a.b": Actions.button([]) }), TypeError)
  assert.throws(() => Actions.axis([], { steps: 0 }), RangeError)
  assert.throws(() => Actions.button([], { repeat: { interval: 0 } }), RangeError)
  assert.throws(() => Actions.button([], { seats: { [-1]: [] } }), RangeError)
  assert.throws(() => Actions.key(" "), TypeError)
  assert.throws(() => TestDevices.seats({ actions: [Sail], count: 0 }), RangeError)
})

test("a stored binding of the wrong kind or for an unknown action is ignored", () => {
  const stored = Schema.decodeUnknownSync(Schema.Array(Actions.Binding), { onExcessProperty: "error" })([
    { action: "sail.boost", sources: [{ _tag: "Keys", negative: "KeyA", positive: "KeyD" }] },
    { action: "sail.unknown", sources: [{ _tag: "Key", code: "KeyB" }] }
  ])
  const seats = TestDevices.seats({ actions: [Sail], bindings: { 0: stored } })
  assert.deepEqual(seats.key("KeyD", true).tap("KeyB").sample()[0]!.actions, { "sail.steer": 1 })
})

const left = { x: 0, y: 0, width: 0.5, height: 1 } as const
const right = { x: 0.5, y: 0, width: 0.5, height: 1 } as const
const Lane = Actions.actions("lane", {
  mine: Actions.button([Actions.press({ device: "touch", zone: left })]),
  yours: Actions.button([Actions.press({ device: "touch", zone: right })]),
  target: Actions.axis([Actions.pointer("x", { zone: left })])
})

test("a zoned press answers only inside its own part of the surface", () => {
  const seats = TestDevices.seats({ actions: [Lane] })
  const touch = (x: number, type: "down" | "up") =>
    seats.pointer({ type, id: 1, device: "touch", x, y: 0.5, buttons: 0 })
  assert.deepEqual(touch(0.125, "down").sample()[0]!.actions, {
    "lane.mine": { held: true, pressed: true }, "lane.target": -0.5
  })
  assert.deepEqual(touch(0.125, "up").sample()[0]!.actions, {})
  // The same finger in the other half drives the other action, and nothing of this one.
  const other = touch(0.8, "down").sample()[0]!.actions
  assert.deepEqual(other["lane.yours"], { held: true, pressed: true })
  assert.equal(other["lane.mine"], undefined)
  assert.equal(other["lane.target"], undefined)
})

test("a zoned axis follows a finger dragged across its own half", () => {
  const seats = TestDevices.seats({ actions: [Lane] })
  const drag = (x: number) => seats.pointer({ type: "move", id: 2, device: "touch", x, y: 0.5, buttons: 1 })
  assert.equal(drag(0).sample()[0]!.actions["lane.target"], -1)
  assert.equal(drag(0.5).sample()[0]!.actions["lane.target"], 1)
  // Past the zone the finger no longer steers this lane.
  assert.equal(drag(0.9).sample()[0]!.actions["lane.target"], undefined)
})

test("every physical source a seat can be bound to round trips through the binding codec", () => {
  const sources: readonly Actions.Source[] = [
    Actions.key("Space"), Actions.pad("South"), Actions.press({ device: "touch", zone: left }),
    Actions.keys("KeyA", "KeyD"), Actions.padAxis("LeftX"), Actions.pointer("x", { zone: right }),
    Actions.wheel("y")
  ]
  for (const source of sources) {
    const text = JSON.stringify(Schema.encodeUnknownSync(Schema.Array(Actions.Source))([source]))
    assert.deepEqual(Schema.decodeUnknownSync(Schema.Array(Actions.Source))(JSON.parse(text)), [source])
  }
  assert.throws(() => Actions.press({ zone: { x: 0.8, y: 0, width: 0.5, height: 1 } }), RangeError)
})
