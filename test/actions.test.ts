import assert from "node:assert/strict"
import { Schema } from "effect"
import { test } from "vitest"
import { Input } from "arcadekit"
import { TestDevices } from "arcadekit/testing"

const Sail = Input.actions("sail", {
  steer: Input.axis([Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX")], {
    steps: 4, seats: { 1: [Input.keys("KeyJ", "KeyL")] }
  }),
  look: Input.axis([Input.pointer("x")]),
  boost: Input.button([Input.key("Space"), Input.pad("South")], { seats: { 1: [Input.key("KeyN")] } })
})
const Ui = Input.actions("ui", {
  down: Input.button([Input.key("ArrowDown")], { repeat: { delay: 2, interval: 3 } }),
  confirm: Input.button([Input.key("Enter"), Input.pad("South")])
})
const System = Input.actions("system", { pause: Input.button([Input.pad("Start")], { global: true }) })

const one = (frames: readonly (readonly Input.Frame[])[]) => frames.map(seats => seats[0]!)

test("a tap shorter than a tick is a press without a hold, and several taps are one press", () => {
  const seats = TestDevices.seats({ actions: [Sail] })
  assert.deepEqual(seats.tap("Space").sample()[0]!.actions, { "sail.boost": { held: false, pressed: true } })
  assert.deepEqual(seats.sample()[0]!.actions, {})
  const again = seats.tap("Space").tap("Space").tap("Space").sample()[0]!
  assert.deepEqual(again.actions, { "sail.boost": { held: false, pressed: true } })
  assert.deepEqual(again.groups, [])
  // The tick the button was down for any part of reads as down.
  assert.equal(Input.read(again, Sail.boost), true)
  assert.equal(Input.read(seats.sample()[0]!, Sail.boost), false)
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
  assert.deepEqual(repeats.map(frame => Input.pressed(frame, Ui.down)), [
    true, false, true, false, false, true, false, false
  ])
  assert.ok(repeats.every(frame => Input.read(frame, Ui.down)))
})

test("a button let go and pressed again between two ticks is a second press, although both ticks see it held", () => {
  const Two = Input.actions("two", {
    fire: Input.button([Input.key("Digit3"), Input.key("Space"), Input.press()])
  })
  const seat = Input.sampler({ actions: [Two] })
  const tick = () => seat.sample().actions["two.fire"]
  const again = { held: true, pressed: true }, still = { held: true, pressed: false }
  seat.key("Digit3", true)
  assert.deepEqual(tick(), again)
  seat.key("Digit3", false)
  seat.key("Digit3", true)
  assert.deepEqual(tick(), again)
  // The same as a tap so short that the tick after it finds the key up again.
  seat.key("Digit3", false)
  seat.key("Digit3", true)
  seat.key("Digit3", false)
  assert.deepEqual(tick(), { held: false, pressed: true })
  assert.equal(tick(), undefined)
  // Something else that holds the button all the while keeps it one press.
  seat.key("Digit3", true)
  assert.deepEqual(tick(), again)
  seat.key("Space", true)
  seat.key("Digit3", false)
  seat.key("Digit3", true)
  assert.deepEqual(tick(), still)
  const finger = (id: number, type: "down" | "up") =>
    seat.pointer({ id, type, device: "touch", x: 0.5, y: 0.5, buttons: 0 })
  finger(1, "down")
  seat.key("Digit3", false)
  seat.key("Space", false)
  assert.deepEqual(tick(), still)
  finger(2, "down")
  finger(1, "up")
  assert.deepEqual(tick(), still)
  finger(2, "up")
  finger(3, "down")
  assert.deepEqual(tick(), again)
})

test("repeat defaults to 20 ticks and then every 6", () => {
  assert.deepEqual(Input.repeatDefault, { delay: 20, interval: 6 })
  const Menu = Input.actions("menu", { up: Input.button([Input.key("ArrowUp")], { repeat: true }) })
  const seats = TestDevices.seats({ actions: [Menu] })
  const ticks = one(seats.key("ArrowUp", true).advance(28))
    .flatMap((frame, index) => Input.pressed(frame, Menu.up) ? [index + 1] : [])
  assert.deepEqual(ticks, [1, 21, 27])
})

test("an axis quantizes to its steps, the strongest source wins and neutral is absent", () => {
  const seats = TestDevices.seats({ actions: [Sail] })
  assert.deepEqual(seats.axis(0, "LeftX", -0.8).sample()[0]!.actions, { "sail.steer": -0.75 })
  assert.deepEqual(seats.key("KeyD", true).sample()[0]!.actions, { "sail.steer": 1 })
  assert.deepEqual(seats.key("KeyD", false).axis(0, "LeftX", 0).sample()[0]!.actions, {})
  const pointer = seats.pointer({ type: "move", id: 1, device: "mouse", x: 0.75, y: 0.5, buttons: 0 })
  assert.deepEqual(pointer.sample()[0]!.actions, { "sail.look": 0.5 })
  assert.equal(Input.read(pointer.sample()[0]!, Sail.look), 0.5)
})

test("each seat uses its own default bindings", () => {
  const seats = TestDevices.seats({ actions: [Sail], count: 2 })
  const frames = seats.key("KeyD", true).key("KeyL", true).tap("KeyN").sample()
  assert.deepEqual(frames[0]!.actions, { "sail.steer": 1 })
  assert.deepEqual(frames[1]!.actions, { "sail.steer": 1, "sail.boost": { held: false, pressed: true } })
})

test("a binding replaces the sources a seat drives an action with", () => {
  const seats = TestDevices.seats({
    actions: [Sail], bindings: { 0: [Input.bind(Sail.boost, Input.key("KeyB"))] }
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
  const Pause = Input.actions("pause", { menu: Input.button([Input.pad("Start")]) })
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
  const frame: Input.Frame = {
    actions: {
      "sail.steer": -0.75, "sail.boost": { held: true, pressed: true }, "ui.confirm": { held: false, pressed: true }
    },
    groups: [["ui.confirm", "sail.boost"]], messages: []
  }
  const once = Input.predict(frame)
  assert.deepEqual(once, {
    actions: {
      "sail.steer": -0.75, "sail.boost": { held: true, pressed: false }, "ui.confirm": { held: false, pressed: false }
    },
    groups: [], messages: []
  })
  assert.deepEqual(Input.predict(once), once)
  assert.deepEqual(Input.predict(Input.neutral), Input.neutral)
})

test("a frame round-trips through its schema", () => {
  const encode = Schema.encodeSync(Input.Frame)
  const decode = Schema.decodeUnknownSync(Input.Frame, { onExcessProperty: "error" })
  const seats = TestDevices.seats({ actions: [Ui, Sail] })
  const frame = seats.button(0, "South", true).axis(0, "LeftX", 0.5).key("ArrowDown", true).sample()[0]!
  assert.deepEqual(decode(JSON.parse(JSON.stringify(encode(frame)))), frame)
  assert.deepEqual(decode(encode(Input.neutral)), Input.neutral)
  assert.throws(() => decode({ actions: { "sail.boost": "down" }, groups: [], messages: [] }))
})

test("declarations reject names, sources and timings that cannot be sampled", () => {
  assert.throws(() => Input.actions("sail.boat", {}), TypeError)
  assert.throws(() => Input.actions("sail", { "a.b": Input.button([]) }), TypeError)
  assert.throws(() => Input.axis([], { steps: 0 }), RangeError)
  assert.throws(() => Input.button([], { repeat: { interval: 0 } }), RangeError)
  assert.throws(() => Input.button([], { seats: { [-1]: [] } }), RangeError)
  assert.throws(() => Input.key(" "), TypeError)
  assert.throws(() => TestDevices.seats({ actions: [Sail], count: 0 }), RangeError)
})

test("a stored binding of the wrong kind or for an unknown action is ignored", () => {
  const stored = Schema.decodeUnknownSync(Schema.Array(Input.Binding), { onExcessProperty: "error" })([
    { action: "sail.boost", sources: [{ _tag: "Keys", negative: "KeyA", positive: "KeyD" }] },
    { action: "sail.unknown", sources: [{ _tag: "Key", code: "KeyB" }] }
  ])
  const seats = TestDevices.seats({ actions: [Sail], bindings: { 0: stored } })
  assert.deepEqual(seats.key("KeyD", true).tap("KeyB").sample()[0]!.actions, { "sail.steer": 1 })
})

const left = { x: 0, y: 0, width: 0.5, height: 1 } as const
const right = { x: 0.5, y: 0, width: 0.5, height: 1 } as const
const Lane = Input.actions("lane", {
  mine: Input.button([Input.press({ device: "touch", zone: left })]),
  yours: Input.button([Input.press({ device: "touch", zone: right })]),
  target: Input.axis([Input.pointer("x", { zone: left })])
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
  // A finger belongs to the zone it went down in, so a thumb may slide off its stick without letting go.
  assert.equal(drag(0.9).sample()[0]!.actions["lane.target"], 1)
  assert.equal(drag(0.9).sample()[0]!.actions["lane.yours"], undefined)
})

test("a gamepad button held through a lost focus has to be let go before it presses again", () => {
  const Jump = Input.actions("jump", { up: Input.button([Input.pad("South")]), walk: Input.axis([Input.padAxis("LeftX")]) })
  const seats = TestDevices.seats({ actions: [Jump] })
  assert.deepEqual(seats.button(0, "South", 1).sample()[0]!.actions, { "jump.up": { held: true, pressed: true } })
  assert.deepEqual(seats.blur().axis(0, "LeftX", -0.75).sample()[0]!.actions, { "jump.walk": -0.75 })
  seats.button(0, "South", 0).sample()
  assert.deepEqual(seats.button(0, "South", 1).sample()[0]!.actions["jump.up"], { held: true, pressed: true })
  // Unplugging lets go of everything the pad held.
  assert.deepEqual(seats.pad(0, null).sample()[0]!.actions, {})
})

test("a rebind keeps what is held and presses nothing by itself", () => {
  const seat = Input.sampler({ actions: [Sail] })
  seat.key("Space", true)
  seat.key("KeyQ", true)
  assert.deepEqual(seat.sample().actions, { "sail.boost": { held: true, pressed: true } })
  // Another action of this seat changed: the boost is still held, and it is not a second press.
  seat.rebind([])
  assert.deepEqual(seat.sample().actions, { "sail.boost": { held: true, pressed: false } })
  // The key that answered the question is still down when it becomes the boost.
  seat.rebind([Input.bind(Sail.boost, Input.key("KeyQ"))])
  assert.deepEqual(seat.sample().actions, { "sail.boost": { held: true, pressed: false } })
  seat.key("KeyQ", false)
  assert.deepEqual(seat.sample().actions, {})
  seat.key("KeyQ", true)
  assert.deepEqual(seat.sample().actions, { "sail.boost": { held: true, pressed: true } })

  // A repeating button goes on counting from its press, so opening a settings row does not restart the list.
  const menu = Input.sampler({ actions: [Ui] })
  menu.key("ArrowDown", true)
  const presses = (ticks: number) => Array.from({ length: ticks }, () => Input.pressed(menu.sample(), Ui.down))
  assert.deepEqual(presses(2), [true, false])
  menu.rebind([])
  assert.deepEqual(presses(4), [true, false, false, true])
})

test("every physical source a seat can be bound to round trips through the binding codec", () => {
  const sources: readonly Input.Source[] = [
    Input.key("Space"), Input.pad("South"), Input.press({ device: "touch", zone: left }),
    Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX"), Input.padAxis("LeftY", { deadZone: 0.15, curve: 2 }),
    Input.pointer("x", { zone: right }),
    Input.wheel("y")
  ]
  for (const source of sources) {
    const text = JSON.stringify(Schema.encodeUnknownSync(Schema.Array(Input.Source))([source]))
    assert.deepEqual(Schema.decodeUnknownSync(Schema.Array(Input.Source))(JSON.parse(text)), [source])
  }
  assert.throws(() => Input.press({ zone: { x: 0.8, y: 0, width: 0.5, height: 1 } }), RangeError)
})

test("a resting stick reads nothing inside its dead zone, and leaves it from zero", () => {
  const Helm = Input.actions("helm", {
    steer: Input.axis([Input.padAxis("LeftX", { deadZone: 0.2 }), Input.keys("KeyA", "KeyD")]),
    aim: Input.axis([Input.padAxis("RightX", { deadZone: 0.2, curve: 2 })])
  })
  const seats = TestDevices.seats({ actions: [Helm] })
  const stick = (at: number) => seats.axis(0, "LeftX", at).axis(0, "RightX", at).sample()[0]!
  // A worn stick rests off its center. It must not steer, nor beat a key.
  assert.deepEqual(stick(0.2).actions, {})
  assert.deepEqual(stick(-0.12).actions, {})
  assert.equal(Input.read(seats.key("KeyA", true).sample()[0]!, Helm.steer), -1)
  seats.key("KeyA", false)
  assert.ok(Input.read(stick(0.21), Helm.steer) < 0.02)
  assert.ok(Math.abs(Input.read(stick(-0.6), Helm.steer) + 0.5) < 1e-12)
  assert.ok(Math.abs(Input.read(stick(-0.6), Helm.aim) + 0.25) < 1e-12)
  assert.equal(Input.read(stick(1), Helm.aim), 1)
  for (const options of [{ deadZone: 1 }, { deadZone: -0.1 }, { deadZone: Number.NaN }, { curve: 0 }]) {
    assert.throws(() => Input.padAxis("LeftX", options), RangeError)
  }
})

const Chart = Input.actions("map", {
  x: Input.axis([Input.pointer("x", { surface: true })]),
  y: Input.axis([Input.pointer("y", { surface: true })]),
  place: Input.button([Input.press({ surface: true })])
})

test("a surface pointer reads the canvas under it and ignores the page around it", () => {
  const seats = TestDevices.seats({ actions: [Chart] })
  // The pointer is over the page but not over a renderer surface, so neither the axes nor the press answer.
  const outside = seats.pointer({ type: "move", id: 1, device: "mouse", x: 0.2, y: 0.9, buttons: 0 })
  assert.deepEqual(outside.sample()[0]!.actions, {})
  const over = seats.pointer({
    type: "move", id: 1, device: "mouse", x: 0.2, y: 0.4, buttons: 0, on: { x: 0.75, y: 0.25 }
  })
  assert.deepEqual(over.sample()[0]!.actions, { "map.x": 0.5, "map.y": -0.5 })
  const down = seats.pointer({
    type: "down", id: 1, device: "mouse", x: 0.2, y: 0.4, buttons: 1, on: { x: 0.75, y: 0.25 }
  })
  assert.deepEqual(Input.read(down.sample()[0]!, Chart.place), true)
  // A press on the page outside every surface is not a press on the map.
  const chrome = seats.pointer({ type: "up", id: 1, device: "mouse", x: 0.2, y: 0.9, buttons: 0 })
    .pointer({ type: "down", id: 2, device: "mouse", x: 0.2, y: 0.9, buttons: 1 })
  assert.equal(Input.read(chrome.sample()[0]!, Chart.place), false)
})

test("a surface pointer cannot also name a zone of the mounted element", () => {
  const zone = { x: 0, y: 0, width: 0.5, height: 1 }
  assert.throws(() => Input.pointer("x", { zone, surface: true }))
  assert.throws(() => Input.press({ zone, surface: true }))
})

test("a tap too short to span a tick is read where it landed, and a lifted finger steers nothing", () => {
  const seats = TestDevices.seats({ actions: [Chart] })
  const at = (type: "down" | "up", x: number, y: number, buttons: number) =>
    seats.pointer({ type, id: 7, device: "touch", x: 0.5, y: 0.5, buttons, on: { x, y } })
  const tap = at("down", 0.75, 0.25, 1).pointer({
    type: "up", id: 7, device: "touch", x: 0.5, y: 0.5, buttons: 0
  }).sample()[0]!
  assert.deepEqual(tap.actions, { "map.x": 0.5, "map.y": -0.5, "map.place": { held: false, pressed: true } })
  // The next tick holds nothing: the finger is gone.
  assert.deepEqual(seats.sample()[0]!.actions, {})
})
