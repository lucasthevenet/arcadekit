import { Input } from "arcadekit"
import { TestDevices } from "arcadekit/testing"

const Sail = Input.actions("sail", {
  steer: Input.axis([Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX")], { steps: 127 }),
  boost: Input.button([Input.key("Space"), Input.pad("South")], { repeat: { delay: 20, interval: 6 } })
})
const System = Input.actions("system", { pause: Input.button([Input.key("Escape")], { global: true }) })

const frame = TestDevices.seats({ actions: [Sail, System] }).sample()[0]!

// Ids are literal, so a frame, a recording and a saved binding share one key.
const id: "sail.boost" = Sail.boost.id
const global: Input.Button<true> = System.pause.control
const names: Input.Buttons<typeof Sail> = "boost"
const steer: number = Input.read(frame, Sail.steer)
const boost: boolean = Input.read(frame, Sail.boost)
const press: boolean = Input.pressed(frame, Sail.boost)
const binding: Input.Binding = Input.bind(Sail.steer, Input.padAxis("RightX"))
void [id, global, names, steer, boost, press, binding]

// @ts-expect-error an axis is driven by axis sources
Input.axis([Input.key("KeyA")])
// @ts-expect-error a button is driven by button sources
Input.button([Input.keys("KeyA", "KeyD")])
// @ts-expect-error a seat replaces the defaults with sources of the same kind
Input.axis([Input.keys("KeyA", "KeyD")], { seats: { 1: [Input.key("KeyJ")] } })
// @ts-expect-error a control is declared, not a source
Input.actions("sail", { steer: Input.keys("KeyA", "KeyD") })
// @ts-expect-error repeat timing is counted in ticks
Input.button([Input.key("Space")], { repeat: { delay: "20" } })
// @ts-expect-error a global button cannot be declared not global
const notGlobal: Input.Button<true> = Input.button([Input.key("Escape")])
// @ts-expect-error bind takes the declared action, not its id
Input.bind("sail.boost", Input.key("Space"))
// @ts-expect-error an action id that was never declared
Input.bind(Sail.jump, Input.key("Space"))
// @ts-expect-error the sources must match the action's control
Input.bind(Sail.steer, Input.key("KeyA"))
// @ts-expect-error a sampler reads declarations, not sources
Input.sampler({ actions: [Input.key("Space")] })
// @ts-expect-error a button is not a number
const wrong: number = Input.read(frame, Sail.boost)
// @ts-expect-error an axis is not a boolean
const wrongAxis: boolean = Input.read(frame, Sail.steer)
// @ts-expect-error an axis has no press
Input.pressed(frame, Sail.steer)
// @ts-expect-error an axis is not a button of its group
const wrongName: Input.Buttons<typeof Sail> = "steer"
// @ts-expect-error a frame is read-only
frame.actions["sail.boost"] = { held: true, pressed: true }
void [notGlobal, wrong, wrongAxis, wrongName]
