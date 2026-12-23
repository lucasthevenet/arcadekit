import { Schema } from "effect"
import { Input } from "arcadekit"
import { TestDevices } from "arcadekit/testing"

const Sail = Input.actions("Sail", {
  Steer: Input.axis([Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX")], { steps: 127 }),
  Boost: Input.button([Input.key("Space"), Input.pad("South")], { repeat: { delay: 20, interval: 6 } })
})
const System = Input.actions("System", { Pause: Input.button([Input.key("Escape")], { global: true }) })
const Hold = Input.actions("Hold", {
  Stow: Input.choice({ slot: Schema.Int, note: Schema.optionalKey(Schema.String) }),
  Close: Input.button()
})

const frame = TestDevices.seats({ actions: [Sail, System] }).sample()[0]!

// Ids are literal, so a frame, a recording and a saved binding share one key.
const id: "Sail.Boost" = Sail.Boost.id
const global: Input.Button<true> = System.Pause.control
const names: Input.Buttons<typeof Sail> = "Boost"
const steer: number = Input.read(frame, Sail.Steer)
const boost: boolean = Input.read(frame, Sail.Boost)
const press: boolean = Input.pressed(frame, Sail.Boost)
const binding: Input.Binding = Input.bind(Sail.Steer, Input.padAxis("RightX"))
const choices: Input.Choices<typeof Hold> = "Stow"
const stowed: Input.Pressable = Hold.Stow({ slot: 2 })
const carried: { readonly slot: number; readonly note?: string } = {} as Input.DataOf<typeof Hold.Stow>
Input.raise(frame, stowed, Hold.Close, Sail.Boost)
void [id, global, names, steer, boost, press, binding, choices, carried]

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
// @ts-expect-error bind takes the declared action, not its id
Input.bind("Sail.Boost", Input.key("Space"))
// @ts-expect-error an action id that was never declared
Input.bind(Sail.Jump, Input.key("Space"))
// @ts-expect-error the sources must match the action's control
Input.bind(Sail.Steer, Input.key("KeyA"))
// @ts-expect-error a sampler reads declarations, not sources
Input.sampler({ actions: [Input.key("Space")] })
// @ts-expect-error a button is not a number
const wrong: number = Input.read(frame, Sail.Boost)
// @ts-expect-error an axis is not a boolean
const wrongAxis: boolean = Input.read(frame, Sail.Steer)
// @ts-expect-error an axis has no press
Input.pressed(frame, Sail.Steer)
// @ts-expect-error an axis is not a button of its group
const wrongName: Input.Buttons<typeof Sail> = "Steer"
// @ts-expect-error a choice comes with its data
Hold.Stow()
// @ts-expect-error of the declared type
Hold.Stow({ slot: "2" })
// @ts-expect-error and with no field nobody declared
Hold.Stow({ slot: 2, weight: 9 })
// @ts-expect-error a button carries nothing
Hold.Close({ slot: 2 })
// @ts-expect-error a choice without its data is not input
Input.raise(frame, Hold.Stow)
// @ts-expect-error nor is an axis, which only a device moves
Input.raise(frame, Sail.Steer)
// @ts-expect-error no source drives a choice
Input.bind(Hold.Stow, Input.key("KeyE"))
// @ts-expect-error a choice is handled, not read
Input.read(frame, Hold.Stow)
// @ts-expect-error a choice is not a button of its group
const wrongButton: Input.Buttons<typeof Hold> = "Stow"
// @ts-expect-error a frame is read-only
frame.actions["Sail.Boost"] = { held: true, pressed: true }
void [notGlobal, wrong, wrongAxis, wrongName, wrongButton]
