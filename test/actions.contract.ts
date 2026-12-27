import { Schema } from "effect"
import { Input, Message } from "arcadekit"
import { TestDevices } from "arcadekit/testing"

const Sail = Input.actions("Sail", {
  Steer: Input.axis([Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX")], { steps: 127 }),
  Boost: Input.button([Input.key("Space"), Input.pad("South")], { repeat: { delay: 20, interval: 6 } })
})
const System = Input.actions("System", { Pause: Input.button([Input.key("Escape")], { global: true }) })
const Hold = Input.actions("Hold", { Close: Input.button() })
class Stow extends Message.player("Hold.Stow", { slot: Schema.Int, note: Schema.optionalKey(Schema.String) }) {}

const frame = TestDevices.seats({ actions: [Sail, System] }).sample()[0]!

// Ids are literal, so a frame, a recording and a saved binding share one key.
const id: "Sail.Boost" = Sail.Boost.id
const global: Input.Button<true> = System.Pause.control
const names: Input.Buttons<typeof Sail> = "Boost"
const binding: Input.Binding = Input.bind(Sail.Steer, Input.padAxis("RightX"))
const stowed: Input.Act = new Stow({ slot: 2 })
const carried: { readonly slot: number; readonly note?: string } = new Stow({ slot: 2 })
Input.raise(frame, stowed, Hold.Close, Sail.Boost)
void [id, global, names, binding, carried]

// @ts-expect-error an axis is driven by axis sources
Input.axis([Input.key("KeyA")])
// @ts-expect-error a button is driven by button sources
Input.button([Input.keys("KeyA", "KeyD")])
// @ts-expect-error a seat replaces the defaults with sources of the same kind
Input.axis([Input.keys("KeyA", "KeyD")], { seats: { 1: [Input.key("KeyJ")] } })
// @ts-expect-error a control is declared, not a source
Input.actions("Sail", { Steer: Input.keys("KeyA", "KeyD") })
// @ts-expect-error repeat timing is counted in ticks
Input.button([Input.key("Space")], { repeat: { delay: "20" } })
// @ts-expect-error a global button cannot be declared not global
const notGlobal: Input.Button<true> = Input.button([Input.key("Escape")])
// @ts-expect-error a mouse has no such button
Input.click("RMB")
// @ts-expect-error bind takes the declared action, not its id
Input.bind("Sail.Boost", Input.key("Space"))
// @ts-expect-error an action id that was never declared
Input.bind(Sail.Jump, Input.key("Space"))
// @ts-expect-error the sources must match the action's control
Input.bind(Sail.Steer, Input.key("KeyA"))
// @ts-expect-error a sampler reads declarations, not sources
Input.sampler({ actions: [Input.key("Space")] })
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
Input.bind(Stow, Input.key("KeyE"))
// @ts-expect-error a message is not a button of the group
const wrongButton: Input.Buttons<typeof Hold> = "Stow"
// @ts-expect-error a frame is read-only
frame.actions["Sail.Boost"] = { held: true, pressed: true }
void [notGlobal, wrongName, wrongButton, read]
