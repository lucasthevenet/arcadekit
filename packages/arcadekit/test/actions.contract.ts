import { Effect, Schema } from "effect"
import { Input, Message } from "arcadekit"
import { TestDevices } from "arcadekit/testing"

const Sail = Input.actions("Sail", {
  Steer: Input.axis({ steps: 127 }),
  Boost: Input.button({ repeat: { delay: 20, interval: 6 } })
})
const System = Input.actions("System", { Pause: Input.button({ global: true }) })
const Hold = Input.actions("Hold", { Close: Input.button() })
class Stow extends Message.player("Hold.Stow", { slot: Schema.Int, note: Schema.optionalKey(Schema.String) }) {}

const SailKeys = Input.bind(Sail, { Steer: [Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX")], Boost: [Input.key("Space"), Input.pointerDown()] })
const SystemKeys = Input.bind(System, { Pause: [] })
const frame = TestDevices.seats([{ controls: [SailKeys, SystemKeys] }]).sample()[0]!

// Ids are literal, so a frame, a recording and a saved binding share one key.
const id: "Sail.Boost" = Sail.Boost.id
const global: Input.Button<true> = System.Pause.control
const names: Input.Buttons<typeof Sail> = "Boost"
const bound: Input.Bound<"Sail.Steer" | "Sail.Boost"> = SailKeys
const stowed: Input.Act = new Stow({ slot: 2 })
const carried: { readonly slot: number; readonly note?: string } = new Stow({ slot: 2 })
Input.raise(frame, stowed, Hold.Close, Sail.Boost)
void [id, global, names, bound, carried]

// @ts-expect-error an axis is driven by axis sources
Input.bind(Sail, { Steer: [Input.key("KeyA")], Boost: [] })
// @ts-expect-error a button is driven by button sources
Input.bind(Sail, { Steer: [], Boost: [Input.keys("KeyA", "KeyD")] })
// @ts-expect-error every action has a line, if only an empty one
Input.bind(Sail, { Steer: [] })
// @ts-expect-error an action that the group does not have
Input.bind(Sail, { Steer: [], Boost: [], Jump: [] })
// @ts-expect-error a source goes into a list
Input.bind(Sail, { Steer: [], Boost: Input.key("Space") })
// @ts-expect-error a control is declared, not a source
Input.actions("Sail", { Steer: Input.keys("KeyA", "KeyD") })
// @ts-expect-error repeat timing is counted in ticks
Input.button({ repeat: { delay: "20" } })
// @ts-expect-error a global button cannot be declared not global
const notGlobal: Input.Button<true> = Input.button()
// @ts-expect-error a mouse has no such button
Input.pointerDown("RMB")
// @ts-expect-error a sampler reads tables, not declarations
Input.sampler({ controls: [Sail] })
// @ts-expect-error nor sources
Input.sampler({ controls: [Input.key("Space")] })
// @ts-expect-error a machine has a seat
Input.layerSeats([])
// @ts-expect-error a layer has tables, not declarations
Input.layer(Sail)
// @ts-expect-error an axis has no press
Input.pressed(Sail.Steer)
// @ts-expect-error a message is told, not pressed
Input.pressed(Stow)
// @ts-expect-error nor is one of these a button
const pressable: Input.Pressable = stowed
// @ts-expect-error a message is heard, not read
const read: { readonly Stow: unknown } = {} as Input.Values<typeof Hold>
// @ts-expect-error an axis is not a button of its group
const wrongName: Input.Buttons<typeof Sail> = "Steer"
// @ts-expect-error a message comes with its data
new Stow()
// @ts-expect-error of the declared type
new Stow({ slot: "2" })
// @ts-expect-error and with no field nobody declared
new Stow({ slot: 2, weight: 9 })
// @ts-expect-error a button carries nothing
Hold.Close({ slot: 2 })
// @ts-expect-error a message without its data is nothing to raise
Input.raise(frame, Stow)
// @ts-expect-error nor is an axis, which only a device moves
Input.raise(frame, Sail.Steer)
// @ts-expect-error no source drives a message
Input.bind({ Stow }, { Stow: [Input.key("KeyE")] })
// @ts-expect-error a message is not a button of the group
const wrongButton: Input.Buttons<typeof Hold> = "Stow"
// @ts-expect-error a frame is read-only
frame.actions["Sail.Boost"] = { held: true, pressed: true }
void [notGlobal, wrongName, wrongButton, read]

const Walk = Input.actions("Walk", { Move: Input.vector({ steps: 127, deadZone: 0.15 }), Jump: Input.button() })
const stick = [Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX"), Input.pointer("x")]
const WalkKeys: Input.Bound<"Walk.Move" | "Walk.Jump"> = Input.bind(Walk, { Move: { x: stick, y: [] }, Jump: [] })
// It is two axes in a frame and in a saved binding, with ids of their own.
const half: Input.Action<"Walk.Move.x", Input.Axis> = Walk.Move.x
const whole: Input.VectorAction<"Walk.Move"> = Walk.Move
const way: { readonly x: number; readonly y: number } = ({} as Input.Values<typeof Walk>).Move
Input.sampler({ controls: [WalkKeys] }).hold(Walk.Move, { x: 1, y: 0 }).move({ x: 0, y: 1 })
void [half, whole, way]

// @ts-expect-error a vector has a line for each of its axes
Input.bind(Walk, { Move: { x: stick }, Jump: [] })
// @ts-expect-error and not one list for both
Input.bind(Walk, { Move: stick, Jump: [] })
// @ts-expect-error a wheel says how far it turned, which is no direction
Input.bind(Walk, { Move: { x: [Input.wheel("x")], y: [] }, Jump: [] })
// @ts-expect-error a key is down or up
Input.bind(Walk, { Move: { x: [Input.key("KeyA")], y: [] }, Jump: [] })
// @ts-expect-error a button has one list
Input.bind(Walk, { Move: { x: [], y: [] }, Jump: { x: [], y: [] } })
// @ts-expect-error a vector has no press
Input.pressed(Walk.Move)
// @ts-expect-error it is not a button of its group
const stickButton: Input.Buttons<typeof Walk> = "Move"
// @ts-expect-error an element that holds a vector has a place for it
Input.sampler({ controls: [WalkKeys] }).hold(Walk.Move, 1)
// @ts-expect-error a map gives a vector back whole
Input.map(Walk, () => Effect.succeed({ Move: 1 }))
// @ts-expect-error so does a bot
Input.drive(Walk, Effect.succeed({ Move: { x: 1 } }))
void stickButton
