import assert from "node:assert/strict"
import { Schema } from "effect"
import { test } from "vitest"
import { Input } from "arcadekit"
import { TestDevices } from "arcadekit/testing"
import { pressed, read } from "./frames.ts"

const Sail = Input.actions("Sail", {
  Steer: Input.axis([Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX")], {
    steps: 4, seats: { 1: [Input.keys("KeyJ", "KeyL")] }
  }),
  Look: Input.axis([Input.pointer("x")]),
  Boost: Input.button([Input.key("Space"), Input.pad("South")], { seats: { 1: [Input.key("KeyN")] } })
})
const Ui = Input.actions("Ui", {
  Down: Input.button([Input.key("ArrowDown")], { repeat: { delay: 2, interval: 3 } }),
  Confirm: Input.button([Input.key("Enter"), Input.pad("South")])
})
const System = Input.actions("System", { Pause: Input.button([Input.pad("Start")], { global: true }) })

const one = (frames: readonly (readonly Input.Frame[])[]) => frames.map(seats => seats[0]!)

test("a tap shorter than a tick is a press without a hold, and several taps are one press", () => {
  const seats = TestDevices.seats({ actions: [Sail] })
  assert.deepEqual(seats.tap("Space").sample()[0]!.actions, { "Sail.Boost": { held: false, pressed: true } })
  assert.deepEqual(seats.sample()[0]!.actions, {})
  const again = seats.tap("Space").tap("Space").tap("Space").sample()[0]!
  assert.deepEqual(again.actions, { "Sail.Boost": { held: false, pressed: true } })
  assert.deepEqual(again.groups, [])
  // The tick the button was down for any part of reads as down.
  assert.equal(read(again, Sail.Boost), true)
  assert.equal(read(seats.sample()[0]!, Sail.Boost), false)
})

test("a held button is pressed once, and a repeat button presses again on its repeat ticks", () => {
  const seats = TestDevices.seats({ actions: [Sail, Ui] })
  const held = one(seats.key("Space", true).advance(4))
  assert.deepEqual(held.map(frame => frame.actions["Sail.Boost"]), [
    { held: true, pressed: true }, { held: true, pressed: false },
    { held: true, pressed: false }, { held: true, pressed: false }
  ])
  assert.deepEqual(seats.key("Space", false).sample()[0]!.actions, {})
  const repeats = one(seats.key("ArrowDown", true).advance(8))
  assert.deepEqual(repeats.map(frame => pressed(frame, Ui.Down)), [
    true, false, true, false, false, true, false, false
  ])
  assert.ok(repeats.every(frame => read(frame, Ui.Down)))
})

test("a button let go and pressed again between two ticks is a second press, although both ticks see it held", () => {
  const Two = Input.actions("Two", {
    Fire: Input.button([Input.key("Digit3"), Input.key("Space"), Input.click()])
  })
  const seat = Input.sampler({ actions: [Two] })
  const tick = () => seat.sample().actions["Two.Fire"]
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
  const Menu = Input.actions("Menu", { Up: Input.button([Input.key("ArrowUp")], { repeat: true }) })
  const seats = TestDevices.seats({ actions: [Menu] })
  const ticks = one(seats.key("ArrowUp", true).advance(28))
    .flatMap((frame, index) => pressed(frame, Menu.Up) ? [index + 1] : [])
  assert.deepEqual(ticks, [1, 21, 27])
})

test("an axis quantizes to its steps, the strongest source wins and neutral is absent", () => {
  const seats = TestDevices.seats({ actions: [Sail] })
  assert.deepEqual(seats.axis(0, "LeftX", -0.8).sample()[0]!.actions, { "Sail.Steer": -0.75 })
  assert.deepEqual(seats.key("KeyD", true).sample()[0]!.actions, { "Sail.Steer": 1 })
  assert.deepEqual(seats.key("KeyD", false).axis(0, "LeftX", 0).sample()[0]!.actions, {})
  const pointer = seats.pointer({ type: "move", id: 1, device: "mouse", x: 0.75, y: 0.5, buttons: 0 })
  assert.deepEqual(pointer.sample()[0]!.actions, { "Sail.Look": 0.5 })
  assert.equal(read(pointer.sample()[0]!, Sail.Look), 0.5)
})

test("each seat uses its own default bindings", () => {
  const seats = TestDevices.seats({ actions: [Sail], count: 2 })
  const frames = seats.key("KeyD", true).key("KeyL", true).tap("KeyN").sample()
  assert.deepEqual(frames[0]!.actions, { "Sail.Steer": 1 })
  assert.deepEqual(frames[1]!.actions, { "Sail.Steer": 1, "Sail.Boost": { held: false, pressed: true } })
})

test("a binding replaces the sources a seat drives an action with", () => {
  const seats = TestDevices.seats({
    actions: [Sail], bindings: { 0: [Input.bind(Sail.Boost, Input.key("KeyB"))] }
  })
  assert.deepEqual(seats.tap("Space").sample()[0]!.actions, {})
  assert.deepEqual(seats.tap("KeyB").sample()[0]!.actions, { "Sail.Boost": { held: false, pressed: true } })
})

test("one physical button that drives two actions forms one press group", () => {
  const seats = TestDevices.seats({ actions: [Ui, Sail] })
  const frame = seats.button(0, "South", true).sample()[0]!
  assert.deepEqual(frame.groups, [["Ui.Confirm", "Sail.Boost"]])
  assert.deepEqual(frame.actions, {
    "Ui.Confirm": { held: true, pressed: true }, "Sail.Boost": { held: true, pressed: true }
  })
  const next = seats.sample()[0]!
  assert.deepEqual(next.groups, [])
  assert.deepEqual(seats.button(0, "South", false).tap("Space").sample()[0]!.groups, [])
})

test("a global button carries its flag and still joins a press group", () => {
  assert.equal(System.Pause.control.global, true)
  assert.equal(Sail.Boost.control.global, false)
  const Pause = Input.actions("Pause", { Menu: Input.button([Input.pad("Start")]) })
  const seats = TestDevices.seats({ actions: [System, Pause] })
  const frame = seats.button(0, "Start", true).sample()[0]!
  assert.deepEqual(frame.groups, [["System.Pause", "Pause.Menu"]])
})

test("losing focus releases held sources and drops the press", () => {
  const seats = TestDevices.seats({ actions: [Sail] })
  assert.deepEqual(seats.key("Space", true).blur().sample()[0]!.actions, {})
  assert.deepEqual(seats.key("Space", true).sample()[0]!.actions, { "Sail.Boost": { held: true, pressed: true } })
})

test("a prediction repeats held values and axes and never repeats a press", () => {
  const frame: Input.Frame = {
    actions: {
      "Sail.Steer": -0.75, "Sail.Boost": { held: true, pressed: true }, "Ui.Confirm": { held: false, pressed: true }
    },
    groups: [["Ui.Confirm", "Sail.Boost"]]
  }
  const once = Input.predict(frame)
  assert.deepEqual(once, {
    actions: {
      "Sail.Steer": -0.75, "Sail.Boost": { held: true, pressed: false }, "Ui.Confirm": { held: false, pressed: false }
    },
    groups: []
  })
  assert.deepEqual(Input.predict(once), once)
  assert.deepEqual(Input.predict(Input.neutral), Input.neutral)
})

const Lens = Input.actions("Lens", {
  Zoom: Input.axis([Input.keys("Minus", "Equal"), Input.wheel("y")], { steps: 4 })
})
/** A frame in which this axis holds `at`, or in which a wheel turned it `by` while it holds `at`. */
const zoom = (at: number, by?: number): Input.Frame => ({
  ...Input.neutral, actions: { "Lens.Zoom": by ?? at }, ...(by !== undefined && { turned: { "Lens.Zoom": at } })
})
const { neutral } = Input

test("an axis that a wheel moved says so, with where the other sources put it", () => {
  const seats = TestDevices.seats({ actions: [Lens] })
  assert.deepEqual(seats.wheel(0, -50).sample()[0], zoom(0, -0.5))
  assert.deepEqual(seats.sample()[0], neutral)
  assert.deepEqual(seats.key("Equal", true).sample()[0], zoom(1))
  // The strongest source wins the axis, so a weaker turn beside a key is no turn.
  assert.deepEqual(seats.wheel(0, -50).sample()[0], zoom(1))
  assert.deepEqual(seats.wheel(0, -200).sample()[0], zoom(1, -1))
  assert.deepEqual(seats.sample()[0], zoom(1))
})

test("a prediction turns no wheel again, and an axis goes back to where something holds it", () => {
  assert.deepEqual(Input.predict(zoom(0, 1)), zoom(0))
  assert.deepEqual(Input.predict(zoom(0.5, -1)), zoom(0.5))
  // A name every object inherits is no turn.
  const forged = { ...neutral, actions: { constructor: 1 }, turned: { "Lens.Zoom": 0 } }
  assert.deepEqual(Input.predict(forged).actions, { constructor: 1 })
  assert.deepEqual(Input.merge(forged, neutral).actions, { constructor: 0 })
})

test("merging two samples adds what a wheel turned in each and takes the rest from the later one", () => {
  assert.deepEqual(Input.merge(zoom(0, 1), neutral), zoom(0, 1))
  assert.deepEqual(Input.merge(neutral, zoom(0, 1)), zoom(0, 1))
  assert.deepEqual(Input.merge(zoom(0, 1), zoom(0, 0.5)), zoom(0, 1.5))
  assert.deepEqual(Input.merge(zoom(0, 1), zoom(0, -1)), zoom(0))
  // A key or a stick says where the axis is, so only the later sample counts.
  assert.deepEqual(Input.merge(zoom(1), zoom(-0.5)), zoom(-0.5))
  assert.deepEqual(Input.merge(zoom(1), neutral), zoom(0))
  // The turn comes first, and what the later sample holds goes on from there.
  assert.deepEqual(Input.merge(zoom(0, -1), zoom(1)), zoom(1, -1))
  assert.deepEqual(Input.merge(zoom(1), zoom(0, -1)), zoom(0, -1))
  assert.deepEqual(Input.merge(zoom(1, -1), zoom(1, 1)), zoom(1))
})

test("a frame round-trips through its schema", () => {
  const encode = Schema.encodeSync(Input.Frame)
  const decode = Schema.decodeUnknownSync(Input.Frame, { onExcessProperty: "error" })
  const seats = TestDevices.seats({ actions: [Ui, Sail] })
  const frame = seats.button(0, "South", true).axis(0, "LeftX", 0.5).key("ArrowDown", true).sample()[0]!
  assert.deepEqual(decode(JSON.parse(JSON.stringify(encode(frame)))), frame)
  assert.deepEqual(decode(encode(Input.neutral)), Input.neutral)
  assert.throws(() => decode({ actions: { "Sail.Boost": "down" }, groups: [] }))
})

test("declarations reject names, sources and timings that cannot be sampled", () => {
  assert.throws(() => Input.actions("sail.boat", {}), TypeError)
  assert.throws(() => Input.actions("Sail", { "A.B": Input.button([]) }), TypeError)
  assert.throws(() => Input.axis([], { steps: 0 }), RangeError)
  assert.throws(() => Input.button([], { repeat: { interval: 0 } }), RangeError)
  assert.throws(() => Input.button([], { seats: { [-1]: [] } }), RangeError)
  assert.throws(() => Input.key(" "), TypeError)
  assert.throws(() => TestDevices.seats({ actions: [Sail], count: 0 }), RangeError)
})

test("a stored binding of the wrong kind or for an unknown action is ignored", () => {
  const stored = Schema.decodeUnknownSync(Schema.Array(Input.Binding), { onExcessProperty: "error" })([
    { action: "Sail.Boost", sources: [{ _tag: "Keys", negative: "KeyA", positive: "KeyD" }] },
    { action: "sail.unknown", sources: [{ _tag: "Key", code: "KeyB" }] }
  ])
  const seats = TestDevices.seats({ actions: [Sail], bindings: { 0: stored } })
  assert.deepEqual(seats.key("KeyD", true).tap("KeyB").sample()[0]!.actions, { "Sail.Steer": 1 })
})

test("a button of the mouse has a name, and the number that the browser gives it in what is saved", () => {
  const Mouse = Input.actions("Mouse", {
    Left: Input.button([Input.click()]), Middle: Input.button([Input.click("Middle")]), Right: Input.button([Input.click("Right")]),
    Back: Input.button([Input.click("Back")])
  })
  for (const [buttons, id] of [[1, "Mouse.Left"], [2, "Mouse.Right"], [4, "Mouse.Middle"], [8, "Mouse.Back"]] as const) {
    const seat = Input.sampler({ actions: [Mouse] })
    seat.pointer({ type: "down", device: "mouse", id: 1, x: 0.5, y: 0.5, buttons })
    assert.deepEqual(seat.sample().actions, { [id]: { held: true, pressed: true } })
  }
  // A binding that a player saved before the names has these numbers.
  assert.deepEqual(Input.click("Right", { device: "mouse" }), { _tag: "PointerDown", device: "mouse", button: 2 })
  assert.deepEqual(Input.click("Left"), Input.click())
  assert.throws(() => Input.click("RMB" as never), /Unknown button of a mouse RMB/)
})

const left = { x: 0, y: 0, width: 0.5, height: 1 } as const
const right = { x: 0.5, y: 0, width: 0.5, height: 1 } as const
const Lane = Input.actions("Lane", {
  Mine: Input.button([Input.click({ device: "touch", zone: left })]),
  Yours: Input.button([Input.click({ device: "touch", zone: right })]),
  Target: Input.axis([Input.pointer("x", { zone: left })])
})

test("a zoned press answers only inside its own part of the surface", () => {
  const seats = TestDevices.seats({ actions: [Lane] })
  const touch = (x: number, type: "down" | "up") =>
    seats.pointer({ type, id: 1, device: "touch", x, y: 0.5, buttons: 0 })
  assert.deepEqual(touch(0.125, "down").sample()[0]!.actions, {
    "Lane.Mine": { held: true, pressed: true }, "Lane.Target": -0.5
  })
  assert.deepEqual(touch(0.125, "up").sample()[0]!.actions, {})
  // The same finger in the other half drives the other action, and nothing of this one.
  const other = touch(0.8, "down").sample()[0]!.actions
  assert.deepEqual(other["Lane.Yours"], { held: true, pressed: true })
  assert.equal(other["Lane.Mine"], undefined)
  assert.equal(other["Lane.Target"], undefined)
})

test("a zoned axis follows a finger dragged across its own half", () => {
  const seats = TestDevices.seats({ actions: [Lane] })
  const drag = (x: number) => seats.pointer({ type: "move", id: 2, device: "touch", x, y: 0.5, buttons: 1 })
  assert.equal(drag(0).sample()[0]!.actions["Lane.Target"], -1)
  assert.equal(drag(0.5).sample()[0]!.actions["Lane.Target"], 1)
  // A finger belongs to the zone it went down in, so a thumb may slide off its stick without letting go.
  assert.equal(drag(0.9).sample()[0]!.actions["Lane.Target"], 1)
  assert.equal(drag(0.9).sample()[0]!.actions["Lane.Yours"], undefined)
})

const Stick = Input.actions("Stick", {
  Pushed: Input.axis([Input.pointer("x", { zone: left, hover: false })]),
  Followed: Input.axis([Input.pointer("x", { zone: left })])
})
const mouse = (type: Input.Pointer["type"], x: number, buttons = 0): Input.Pointer =>
  ({ type, id: 1, device: "mouse", x, y: 0.5, buttons })

test("a zoned axis without hover waits for a press and follows it until it lifts", () => {
  const seats = TestDevices.seats({ actions: [Stick] })
  const both = () => {
    const [frame] = seats.sample()
    return [read(frame!, Stick.Pushed), read(frame!, Stick.Followed)]
  }
  seats.pointer(mouse("move", 0.125))
  assert.deepEqual(both(), [0, -0.5])
  seats.pointer(mouse("down", 0.125, 1))
  assert.deepEqual(both(), [-0.5, -0.5])
  seats.pointer(mouse("move", 0.375, 1))
  assert.deepEqual(both(), [0.5, 0.5])
  seats.pointer(mouse("move", 0.9, 1))
  assert.deepEqual(both(), [1, 1])
  seats.pointer(mouse("move", 0.375, 1)).sample()
  seats.pointer(mouse("up", 0.375))
  assert.deepEqual(both(), [0, 0.5])
  seats.pointer(mouse("move", 0.9)).pointer(mouse("down", 0.9, 1)).pointer(mouse("move", 0.125, 1))
  assert.deepEqual(both(), [0, 0])
  seats.pointer(mouse("up", 0.9))
  seats.touch(2, "down", 0.375, 0.5)
  assert.deepEqual(both(), [0.5, 0.5])
  seats.touch(2, "up", 0.375, 0.5)
  assert.deepEqual(both(), [0, 0])
})

test("a tap inside one tick moves an axis without hover once", () => {
  const seats = TestDevices.seats({ actions: [Stick] })
  const pushed = () => read(seats.sample()[0]!, Stick.Pushed)
  seats.pointer(mouse("move", 0.125)).pointer(mouse("down", 0.125, 1)).pointer(mouse("up", 0.125))
  assert.deepEqual([pushed(), pushed()], [-0.5, 0])
  seats.touch(2, "down", 0.375, 0.5).touch(2, "up", 0.375, 0.5)
  assert.deepEqual([pushed(), pushed()], [0.5, 0])
})

test("a saved binding still ignores a resting mouse", () => {
  const binding = Input.bind(Stick.Followed, Input.pointer("x", { zone: left, hover: false }))
  const text = JSON.stringify(Schema.encodeSync(Input.Binding)(binding))
  const loaded = Schema.decodeUnknownSync(Input.Binding)(JSON.parse(text))
  const seat = Input.sampler({ actions: [Stick], bindings: [loaded] })
  seat.pointer(mouse("move", 0.125))
  assert.equal(read(seat.sample(), Stick.Followed), 0)
  seat.pointer(mouse("down", 0.125, 1))
  assert.equal(read(seat.sample(), Stick.Followed), -0.5)
})

test("a pointer without a zone cannot ignore hovering", () => {
  assert.throws(() => Input.pointer("x", { hover: false }), TypeError)
  assert.throws(() => Input.pointer("x", { surface: true, hover: false }), TypeError)
})

test("a gamepad button held through a lost focus has to be let go before it presses again", () => {
  const Jump = Input.actions("Jump", { Up: Input.button([Input.pad("South")]), Walk: Input.axis([Input.padAxis("LeftX")]) })
  const seats = TestDevices.seats({ actions: [Jump] })
  assert.deepEqual(seats.button(0, "South", 1).sample()[0]!.actions, { "Jump.Up": { held: true, pressed: true } })
  assert.deepEqual(seats.blur().axis(0, "LeftX", -0.75).sample()[0]!.actions, { "Jump.Walk": -0.75 })
  seats.button(0, "South", 0).sample()
  assert.deepEqual(seats.button(0, "South", 1).sample()[0]!.actions["Jump.Up"], { held: true, pressed: true })
  // Unplugging lets go of everything the pad held.
  assert.deepEqual(seats.pad(0, null).sample()[0]!.actions, {})
})

test("what an element holds is like one more key", () => {
  const seat = Input.sampler({ actions: [Sail, Ui] }), boost = () => seat.sample().actions["Sail.Boost"]
  const first = seat.hold(Sail.Boost)
  assert.deepEqual(boost(), { held: true, pressed: true })
  // Nothing else that holds it is another press, and it is held for as long as one of them does.
  seat.key("Space", true)
  const second = seat.hold(Sail.Boost)
  assert.deepEqual(boost(), { held: true, pressed: false })
  first.end()
  seat.key("Space", false)
  assert.deepEqual(boost(), { held: true, pressed: false })
  second.end()
  assert.equal(boost(), undefined)
  // A tap between two ticks is a press, and ending twice is ending once.
  const tap = seat.hold(Sail.Boost)
  tap.end()
  tap.end()
  assert.deepEqual(boost(), { held: false, pressed: true })
  assert.equal(boost(), undefined)
  // It repeats like a key, and it is let go when the window loses the focus.
  const down = seat.hold(Ui.Down)
  assert.deepEqual(Array.from({ length: 6 }, () => pressed(seat.sample(), Ui.Down)), [true, false, true, false, false, true])
  seat.clear()
  assert.deepEqual(seat.sample().actions, {})
  down.end()
  assert.deepEqual(seat.sample().actions, {})
})

test("an axis that an element holds stands where it was put, in the steps of the axis", () => {
  const seat = Input.sampler({ actions: [Sail] }), steer = () => seat.sample().actions["Sail.Steer"] ?? 0
  const wheel = seat.hold(Sail.Steer, 0.3)
  assert.equal(steer(), 0.25)
  wheel.move(-0.8)
  assert.equal(steer(), -0.75)
  // The strongest wins, as among devices.
  seat.key("KeyD", true)
  assert.equal(steer(), 1)
  seat.key("KeyD", false)
  wheel.end()
  assert.equal(steer(), 0)
  // A tap shorter than a tick is read where it was.
  seat.hold(Sail.Steer, 0.5).end()
  assert.equal(steer(), 0.5)
  assert.equal(steer(), 0)
})

test("an action that the seat does not list can still be held", () => {
  const seat = Input.sampler({ actions: [] })
  const hold = seat.hold(Sail.Boost)
  seat.rebind([])
  assert.deepEqual(seat.sample().actions, { "Sail.Boost": { held: true, pressed: true } })
  hold.end()
  // Its keys are not those of this seat.
  seat.key("Space", true)
  assert.deepEqual(seat.sample().actions, {})
})

test("a rebind keeps what is held and presses nothing by itself", () => {
  const seat = Input.sampler({ actions: [Sail] })
  seat.key("Space", true)
  seat.key("KeyQ", true)
  assert.deepEqual(seat.sample().actions, { "Sail.Boost": { held: true, pressed: true } })
  // Another action of this seat changed: the boost is still held, and it is not a second press.
  seat.rebind([])
  assert.deepEqual(seat.sample().actions, { "Sail.Boost": { held: true, pressed: false } })
  // The key that answered the question is still down when it becomes the boost.
  seat.rebind([Input.bind(Sail.Boost, Input.key("KeyQ"))])
  assert.deepEqual(seat.sample().actions, { "Sail.Boost": { held: true, pressed: false } })
  seat.key("KeyQ", false)
  assert.deepEqual(seat.sample().actions, {})
  seat.key("KeyQ", true)
  assert.deepEqual(seat.sample().actions, { "Sail.Boost": { held: true, pressed: true } })

  // A repeating button goes on counting from its press, so opening a settings row does not restart the list.
  const menu = Input.sampler({ actions: [Ui] })
  menu.key("ArrowDown", true)
  const presses = (ticks: number) => Array.from({ length: ticks }, () => pressed(menu.sample(), Ui.Down))
  assert.deepEqual(presses(2), [true, false])
  menu.rebind([])
  assert.deepEqual(presses(4), [true, false, false, true])
})

test("every physical source a seat can be bound to round trips through the binding codec", () => {
  const sources: readonly Input.Source[] = [
    Input.key("Space"), Input.pad("South"), Input.click({ device: "touch", zone: left }),
    Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX"), Input.padAxis("LeftY", { deadZone: 0.15, curve: 2 }),
    Input.pointer("x", { zone: right }), { _tag: "Pointer", axis: "y", zone: right, hover: false },
    Input.wheel("y")
  ]
  for (const source of sources) {
    const text = JSON.stringify(Schema.encodeUnknownSync(Schema.Array(Input.Source))([source]))
    assert.deepEqual(Schema.decodeUnknownSync(Schema.Array(Input.Source))(JSON.parse(text)), [source])
  }
  assert.throws(() => Input.click({ zone: { x: 0.8, y: 0, width: 0.5, height: 1 } }), RangeError)
})

test("a resting stick reads nothing inside its dead zone, and leaves it from zero", () => {
  const Helm = Input.actions("Helm", {
    Steer: Input.axis([Input.padAxis("LeftX", { deadZone: 0.2 }), Input.keys("KeyA", "KeyD")]),
    Aim: Input.axis([Input.padAxis("RightX", { deadZone: 0.2, curve: 2 })])
  })
  const seats = TestDevices.seats({ actions: [Helm] })
  const stick = (at: number) => seats.axis(0, "LeftX", at).axis(0, "RightX", at).sample()[0]!
  // A worn stick rests off its center. It must not steer, nor beat a key.
  assert.deepEqual(stick(0.2).actions, {})
  assert.deepEqual(stick(-0.12).actions, {})
  assert.equal(read(seats.key("KeyA", true).sample()[0]!, Helm.Steer), -1)
  seats.key("KeyA", false)
  assert.ok(read(stick(0.21), Helm.Steer) < 0.02)
  assert.ok(Math.abs(read(stick(-0.6), Helm.Steer) + 0.5) < 1e-12)
  assert.ok(Math.abs(read(stick(-0.6), Helm.Aim) + 0.25) < 1e-12)
  assert.equal(read(stick(1), Helm.Aim), 1)
  for (const options of [{ deadZone: 1 }, { deadZone: -0.1 }, { deadZone: Number.NaN }, { curve: 0 }]) {
    assert.throws(() => Input.padAxis("LeftX", options), RangeError)
  }
})

const Chart = Input.actions("Map", {
  X: Input.axis([Input.pointer("x", { surface: true })]),
  Y: Input.axis([Input.pointer("y", { surface: true })]),
  Place: Input.button([Input.click({ surface: true })])
})

test("a surface pointer reads the canvas under it and ignores the page around it", () => {
  const seats = TestDevices.seats({ actions: [Chart] })
  // The pointer is over the page but not over a renderer surface, so neither the axes nor the press answer.
  const outside = seats.pointer({ type: "move", id: 1, device: "mouse", x: 0.2, y: 0.9, buttons: 0 })
  assert.deepEqual(outside.sample()[0]!.actions, {})
  const over = seats.pointer({
    type: "move", id: 1, device: "mouse", x: 0.2, y: 0.4, buttons: 0, on: { x: 0.75, y: 0.25 }
  })
  assert.deepEqual(over.sample()[0]!.actions, { "Map.X": 0.5, "Map.Y": -0.5 })
  const down = seats.pointer({
    type: "down", id: 1, device: "mouse", x: 0.2, y: 0.4, buttons: 1, on: { x: 0.75, y: 0.25 }
  })
  assert.deepEqual(read(down.sample()[0]!, Chart.Place), true)
  // A press on the page outside every surface is not a press on the map.
  const chrome = seats.pointer({ type: "up", id: 1, device: "mouse", x: 0.2, y: 0.9, buttons: 0 })
    .pointer({ type: "down", id: 2, device: "mouse", x: 0.2, y: 0.9, buttons: 1 })
  assert.equal(read(chrome.sample()[0]!, Chart.Place), false)
})

test("a surface pointer cannot also name a zone of the mounted element", () => {
  const zone = { x: 0, y: 0, width: 0.5, height: 1 }
  assert.throws(() => Input.pointer("x", { zone, surface: true }))
  assert.throws(() => Input.click({ zone, surface: true }))
})

test("a tap too short to span a tick is read where it landed, and a lifted finger steers nothing", () => {
  const seats = TestDevices.seats({ actions: [Chart] })
  const at = (type: "down" | "up", x: number, y: number, buttons: number) =>
    seats.pointer({ type, id: 7, device: "touch", x: 0.5, y: 0.5, buttons, on: { x, y } })
  const tap = at("down", 0.75, 0.25, 1).pointer({
    type: "up", id: 7, device: "touch", x: 0.5, y: 0.5, buttons: 0
  }).sample()[0]!
  assert.deepEqual(tap.actions, { "Map.X": 0.5, "Map.Y": -0.5, "Map.Place": { held: false, pressed: true } })
  // The next tick holds nothing: the finger is gone.
  assert.deepEqual(seats.sample()[0]!.actions, {})
})
