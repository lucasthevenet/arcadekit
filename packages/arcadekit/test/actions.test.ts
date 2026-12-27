import assert from "node:assert/strict"
import { Schema } from "effect"
import { test } from "vitest"
import { Input } from "arcadekit"
import { TestDevices } from "arcadekit/testing"
import { pressed, read } from "./frames.ts"

const Sail = Input.actions("Sail", {
  Steer: Input.axis({ steps: 4 }),
  Look: Input.axis(),
  Boost: Input.button()
})
const SailKeys = Input.bind(Sail, {
  Steer: [Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX")],
  Look: [Input.pointer("x")],
  Boost: [Input.key("Space"), Input.pad("South")]
})
const SailKeys2 = Input.bind(Sail, {
  Steer: [Input.keys("KeyJ", "KeyL")],
  Look: [Input.pointer("x")],
  Boost: [Input.key("KeyN")]
})
const Ui = Input.actions("Ui", {
  Down: Input.button({ repeat: { delay: 2, interval: 3 } }),
  Confirm: Input.button()
})
const UiKeys = Input.bind(Ui, { Down: [Input.key("ArrowDown")], Confirm: [Input.key("Enter"), Input.pad("South")] })
const System = Input.actions("System", { Pause: Input.button({ global: true }) })
const SystemKeys = Input.bind(System, { Pause: [Input.pad("Start")] })

const one = (frames: readonly (readonly Input.Frame[])[]) => frames.map(seats => seats[0]!)

test("a tap shorter than a tick is a press without a hold, and several taps are one press", () => {
  const seats = TestDevices.seats([{ controls: [SailKeys] }])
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
  const seats = TestDevices.seats([{ controls: [SailKeys, UiKeys] }])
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
    Fire: Input.button()
  })
  const TwoKeys = Input.bind(Two, { Fire: [Input.key("Digit3"), Input.key("Space"), Input.pointerDown()] })
  const seat = Input.sampler({ controls: [TwoKeys] })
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
  const Menu = Input.actions("Menu", { Up: Input.button({ repeat: true }) })
  const MenuKeys = Input.bind(Menu, { Up: [Input.key("ArrowUp")] })
  const seats = TestDevices.seats([{ controls: [MenuKeys] }])
  const ticks = one(seats.key("ArrowUp", true).advance(28))
    .flatMap((frame, index) => pressed(frame, Menu.Up) ? [index + 1] : [])
  assert.deepEqual(ticks, [1, 21, 27])
})

test("an axis quantizes to its steps, the strongest source wins and neutral is absent", () => {
  const seats = TestDevices.seats([{ controls: [SailKeys] }])
  assert.deepEqual(seats.axis(0, "LeftX", -0.8).sample()[0]!.actions, { "Sail.Steer": -0.75 })
  assert.deepEqual(seats.key("KeyD", true).sample()[0]!.actions, { "Sail.Steer": 1 })
  assert.deepEqual(seats.key("KeyD", false).axis(0, "LeftX", 0).sample()[0]!.actions, {})
  const pointer = seats.pointer({ type: "move", id: 1, device: "mouse", x: 0.75, y: 0.5, buttons: 0 })
  assert.deepEqual(pointer.sample()[0]!.actions, { "Sail.Look": 0.5 })
  assert.equal(read(pointer.sample()[0]!, Sail.Look), 0.5)
})

test("each seat uses its own table", () => {
  const seats = TestDevices.seats([{ controls: [SailKeys] }, { controls: [SailKeys2] }])
  const frames = seats.key("KeyD", true).key("KeyL", true).tap("KeyN").sample()
  assert.deepEqual(frames[0]!.actions, { "Sail.Steer": 1 })
  assert.deepEqual(frames[1]!.actions, { "Sail.Steer": 1, "Sail.Boost": { held: false, pressed: true } })
})

test("a binding replaces the sources a seat drives an action with", () => {
  const seats = TestDevices.seats([{ controls: [SailKeys], bindings: [{ action: Sail.Boost.id, sources: [Input.key("KeyB")] }] }])
  assert.deepEqual(seats.tap("Space").sample()[0]!.actions, {})
  assert.deepEqual(seats.tap("KeyB").sample()[0]!.actions, { "Sail.Boost": { held: false, pressed: true } })
})

test("one physical button that drives two actions forms one press group", () => {
  const seats = TestDevices.seats([{ controls: [UiKeys, SailKeys] }])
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
  const Pause = Input.actions("Pause", { Menu: Input.button() })
  const PauseKeys = Input.bind(Pause, { Menu: [Input.pad("Start")] })
  const seats = TestDevices.seats([{ controls: [SystemKeys, PauseKeys] }])
  const frame = seats.button(0, "Start", true).sample()[0]!
  assert.deepEqual(frame.groups, [["System.Pause", "Pause.Menu"]])
})

test("losing focus releases held sources and drops the press", () => {
  const seats = TestDevices.seats([{ controls: [SailKeys] }])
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
  Zoom: Input.axis({ steps: 4 })
})
const LensKeys = Input.bind(Lens, { Zoom: [Input.keys("Minus", "Equal"), Input.wheel("y")] })
/** A frame in which this axis holds `at`, or in which a wheel turned it `by` while it holds `at`. */
const zoom = (at: number, by?: number): Input.Frame => ({
  ...Input.neutral, actions: { "Lens.Zoom": by ?? at }, ...(by !== undefined && { turned: { "Lens.Zoom": at } })
})
const { neutral } = Input

test("an axis that a wheel moved says so, with where the other sources put it", () => {
  const seats = TestDevices.seats([{ controls: [LensKeys] }])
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
  const seats = TestDevices.seats([{ controls: [UiKeys, SailKeys] }])
  const frame = seats.button(0, "South", true).axis(0, "LeftX", 0.5).key("ArrowDown", true).sample()[0]!
  assert.deepEqual(decode(JSON.parse(JSON.stringify(encode(frame)))), frame)
  assert.deepEqual(decode(encode(Input.neutral)), Input.neutral)
  assert.throws(() => decode({ actions: { "Sail.Boost": "down" }, groups: [] }))
})

test("declarations reject names, sources and timings that cannot be sampled", () => {
  assert.throws(() => Input.actions("sail.boat", {}), TypeError)
  assert.throws(() => Input.actions("Sail", { "A.B": Input.button() }), TypeError)
  assert.throws(() => Input.axis({ steps: 0 }), RangeError)
  assert.throws(() => Input.button({ repeat: { interval: 0 } }), RangeError)
  assert.throws(() => Input.key(" "), TypeError)
  assert.throws(() => TestDevices.seats([]), RangeError)
})

test("a stored binding of the wrong kind or for an unknown action is ignored", () => {
  const stored = Schema.decodeUnknownSync(Schema.Array(Input.Binding), { onExcessProperty: "error" })([
    { action: "Sail.Boost", sources: [{ _tag: "Keys", negative: "KeyA", positive: "KeyD" }] },
    { action: "sail.unknown", sources: [{ _tag: "Key", code: "KeyB" }] }
  ])
  const seats = TestDevices.seats([{ controls: [SailKeys], bindings: stored }])
  assert.deepEqual(seats.key("KeyD", true).tap("KeyB").sample()[0]!.actions, { "Sail.Steer": 1 })
})

test("a button of the mouse has a name, and the number that the browser gives it in what is saved", () => {
  const Mouse = Input.actions("Mouse", {
    Left: Input.button(), Middle: Input.button(), Right: Input.button(),
    Back: Input.button()
  })
  const MouseKeys = Input.bind(Mouse, {
    Left: [Input.pointerDown()],
    Middle: [Input.pointerDown("Middle")],
    Right: [Input.pointerDown("Right")],
    Back: [Input.pointerDown("Back")]
  })
  for (const [buttons, id] of [[1, "Mouse.Left"], [2, "Mouse.Right"], [4, "Mouse.Middle"], [8, "Mouse.Back"]] as const) {
    const seat = Input.sampler({ controls: [MouseKeys] })
    seat.pointer({ type: "down", device: "mouse", id: 1, x: 0.5, y: 0.5, buttons })
    assert.deepEqual(seat.sample().actions, { [id]: { held: true, pressed: true } })
  }
  // A binding that a player saved before the names has these numbers.
  assert.deepEqual(Input.pointerDown("Right", { device: "mouse" }), { _tag: "PointerDown", device: "mouse", button: 2 })
  assert.deepEqual(Input.pointerDown("Left"), Input.pointerDown())
  assert.throws(() => Input.pointerDown("RMB" as never), /Unknown button of a mouse RMB/)
})

const mouse = (type: Input.Pointer["type"], x: number, buttons = 0): Input.Pointer =>
  ({ type, id: 1, device: "mouse", x, y: 0.5, buttons })

test("a table has a line for every action of its group, with sources of its kind", () => {
  const bind = Input.bind as (group: Input.Group, sources: object) => Input.Bound
  assert.throws(() => bind(Ui, { Down: [], Confirm: [], Up: [] }), /There is no action Up to bind/)
  assert.throws(() => bind(Ui, { Down: [] }), /Ui.Confirm has no line. Give it an empty list if no device drives it/)
  assert.throws(() => bind(Ui, { Down: [], Confirm: [Input.wheel("y")] }), /Ui.Confirm cannot be driven by a source of another kind/)
  assert.deepEqual(Input.bind(Ui, { Down: [], Confirm: [Input.key("Enter")] }).bindings, [
    { action: "Ui.Down", sources: [] }, { action: "Ui.Confirm", sources: [Input.key("Enter")] }
  ])
})

test("a mouse aims from where it was last on the picture, and a finger only while it is down", () => {
  const seats = TestDevices.seats([{ controls: [SailKeys] }])
  const look = () => read(seats.sample()[0]!, Sail.Look)
  assert.equal(look(), 0)
  seats.pointer(mouse("move", 0.75))
  assert.deepEqual([look(), look()], [0.5, 0.5])
  // A finger goes before a mouse that rests, and leaves the aim to it again.
  seats.touch(2, "down", 0.25, 0.5)
  assert.equal(look(), -0.5)
  seats.touch(2, "up", 0.25, 0.5)
  assert.equal(look(), 0.5)
  seats.pointer(mouse("cancel", 0.75))
  assert.equal(look(), 0)
})

test("a finger that came first aims, whatever another one presses", () => {
  const Map = Input.actions("Map", { Aim: Input.axis(), Touch: Input.button(), Click: Input.button() })
  const seats = TestDevices.seats([{
    controls: [Input.bind(Map, { Aim: [Input.pointer("x")], Touch: [Input.pointerDown({ device: "touch" })], Click: [Input.pointerDown({ device: "mouse" })] })]
  }])
  assert.deepEqual(seats.touch(1, "down", 0.25, 0.5).sample()[0]!.actions, { "Map.Aim": -0.5, "Map.Touch": { held: true, pressed: true } })
  assert.deepEqual(seats.touch(2, "down", 1, 0.5).sample()[0]!.actions, { "Map.Aim": -0.5, "Map.Touch": { held: true, pressed: false } })
  assert.deepEqual(seats.touch(1, "up", 0.25, 0.5).touch(2, "up", 1, 0.5).sample()[0]!.actions["Map.Touch"], undefined)
  assert.deepEqual(seats.sample()[0]!.actions, {})
  assert.deepEqual(seats.pointer(mouse("down", 0.5, 1)).sample()[0]!.actions, { "Map.Click": { held: true, pressed: true } })
})

test("a gamepad button held through a lost focus has to be let go before it presses again", () => {
  const Jump = Input.actions("Jump", { Up: Input.button(), Walk: Input.axis() })
  const JumpKeys = Input.bind(Jump, { Up: [Input.pad("South")], Walk: [Input.padAxis("LeftX")] })
  const seats = TestDevices.seats([{ controls: [JumpKeys] }])
  assert.deepEqual(seats.button(0, "South", 1).sample()[0]!.actions, { "Jump.Up": { held: true, pressed: true } })
  assert.deepEqual(seats.blur().axis(0, "LeftX", -0.75).sample()[0]!.actions, { "Jump.Walk": -0.75 })
  seats.button(0, "South", 0).sample()
  assert.deepEqual(seats.button(0, "South", 1).sample()[0]!.actions["Jump.Up"], { held: true, pressed: true })
  // Unplugging lets go of everything the pad held.
  assert.deepEqual(seats.pad(0, null).sample()[0]!.actions, {})
})

test("what an element holds is like one more key", () => {
  const seat = Input.sampler({ controls: [SailKeys, UiKeys] }), boost = () => seat.sample().actions["Sail.Boost"]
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
  const seat = Input.sampler({ controls: [SailKeys] }), steer = () => seat.sample().actions["Sail.Steer"] ?? 0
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
  const seat = Input.sampler({ controls: [] })
  const hold = seat.hold(Sail.Boost)
  seat.rebind([])
  assert.deepEqual(seat.sample().actions, { "Sail.Boost": { held: true, pressed: true } })
  hold.end()
  // Its keys are not those of this seat.
  seat.key("Space", true)
  assert.deepEqual(seat.sample().actions, {})
})

test("a rebind keeps what is held and presses nothing by itself", () => {
  const seat = Input.sampler({ controls: [SailKeys] })
  seat.key("Space", true)
  seat.key("KeyQ", true)
  assert.deepEqual(seat.sample().actions, { "Sail.Boost": { held: true, pressed: true } })
  // Another action of this seat changed: the boost is still held, and it is not a second press.
  seat.rebind([])
  assert.deepEqual(seat.sample().actions, { "Sail.Boost": { held: true, pressed: false } })
  // The key that answered the question is still down when it becomes the boost.
  seat.rebind([{ action: Sail.Boost.id, sources: [Input.key("KeyQ")] }])
  assert.deepEqual(seat.sample().actions, { "Sail.Boost": { held: true, pressed: false } })
  seat.key("KeyQ", false)
  assert.deepEqual(seat.sample().actions, {})
  seat.key("KeyQ", true)
  assert.deepEqual(seat.sample().actions, { "Sail.Boost": { held: true, pressed: true } })

  // A repeating button goes on counting from its press, so opening a settings row does not restart the list.
  const menu = Input.sampler({ controls: [UiKeys] })
  menu.key("ArrowDown", true)
  const presses = (ticks: number) => Array.from({ length: ticks }, () => pressed(menu.sample(), Ui.Down))
  assert.deepEqual(presses(2), [true, false])
  menu.rebind([])
  assert.deepEqual(presses(4), [true, false, false, true])
})

test("every physical source a seat can be bound to round trips through the binding codec", () => {
  const sources: readonly Input.Source[] = [
    Input.key("Space"), Input.pad("South"), Input.pointerDown("Right", { device: "touch" }),
    Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX"), Input.padAxis("LeftY", { deadZone: 0.15, curve: 2 }),
    Input.pointer("y"), Input.wheel("y")
  ]
  for (const source of sources) {
    const text = JSON.stringify(Schema.encodeUnknownSync(Schema.Array(Input.Source))([source]))
    assert.deepEqual(Schema.decodeUnknownSync(Schema.Array(Input.Source))(JSON.parse(text)), [source])
  }
  // A place on the screen that a player had before is not the whole picture. What only named the picture still means it.
  const decode = Schema.decodeUnknownSync(Input.Source), zone = { x: 0, y: 0, width: 0.5, height: 1 }
  assert.throws(() => decode({ _tag: "PointerDown", device: "touch", button: 0, zone }))
  assert.throws(() => decode({ _tag: "Pointer", axis: "x", zone, hover: false }))
  assert.deepEqual(decode({ _tag: "PointerDown", device: "any", button: 0, surface: true }), Input.pointerDown())
  assert.deepEqual(decode({ _tag: "Pointer", axis: "x", surface: true }), Input.pointer("x"))
})

test("a resting stick reads nothing inside its dead zone, and leaves it from zero", () => {
  const Helm = Input.actions("Helm", {
    Steer: Input.axis(),
    Aim: Input.axis()
  })
  const HelmKeys = Input.bind(Helm, {
    Steer: [Input.padAxis("LeftX", { deadZone: 0.2 }), Input.keys("KeyA", "KeyD")],
    Aim: [Input.padAxis("RightX", { deadZone: 0.2, curve: 2 })]
  })
  const seats = TestDevices.seats([{ controls: [HelmKeys] }])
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
  X: Input.axis(),
  Y: Input.axis(),
  Place: Input.button()
})
const ChartKeys = Input.bind(Chart, {
  X: [Input.pointer("x")],
  Y: [Input.pointer("y")],
  Place: [Input.pointerDown()]
})

test("a pointer drives an axis for each side of the picture and presses where it is", () => {
  const seats = TestDevices.seats([{ controls: [ChartKeys] }])
  const at = (type: "move" | "down", buttons: number) => seats.pointer({ type, id: 1, device: "mouse", x: 0.75, y: 0.25, buttons })
  assert.deepEqual(at("move", 0).sample()[0]!.actions, { "Map.X": 0.5, "Map.Y": -0.5 })
  assert.deepEqual(at("down", 1).sample()[0]!.actions, { "Map.X": 0.5, "Map.Y": -0.5, "Map.Place": { held: true, pressed: true } })
})

test("a tap too short to span a tick is read where it landed, and a lifted finger steers nothing", () => {
  const seats = TestDevices.seats([{ controls: [ChartKeys] }])
  const tap = seats.touch(7, "down", 0.75, 0.25).touch(7, "up", 0.5, 0.5).sample()[0]!
  assert.deepEqual(tap.actions, { "Map.X": 0.5, "Map.Y": -0.5, "Map.Place": { held: false, pressed: true } })
  // The next tick holds nothing: the finger is gone.
  assert.deepEqual(seats.sample()[0]!.actions, {})
})
