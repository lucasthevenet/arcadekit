import { Actions } from "arcadekit"
import { TestDevices } from "arcadekit/testing"

const Sail = Actions.actions("sail", {
  steer: Actions.axis([Actions.keys("KeyA", "KeyD"), Actions.padAxis("LeftX")], { steps: 127 }),
  boost: Actions.button([Actions.key("Space"), Actions.pad("South")], { repeat: { delay: 20, interval: 6 } })
})
const System = Actions.actions("system", { pause: Actions.button([Actions.key("Escape")], { global: true }) })

const frame = TestDevices.seats({ actions: [Sail, System] }).sample()[0]!

// Ids are literal, so a frame, a recording and a saved binding share one key.
const id: "sail.boost" = Sail.boost.id
const global: Actions.Button<true> = System.pause.control
const names: Actions.Buttons<typeof Sail> = "boost"
const steer: number = Actions.read(frame, Sail.steer)
const boost: boolean = Actions.read(frame, Sail.boost)
const press: boolean = Actions.pressed(frame, Sail.boost)
const binding: Actions.Binding = Actions.bind(Sail.steer, Actions.padAxis("RightX"))
void [id, global, names, steer, boost, press, binding]

// @ts-expect-error an axis is driven by axis sources
Actions.axis([Actions.key("KeyA")])
// @ts-expect-error a button is driven by button sources
Actions.button([Actions.keys("KeyA", "KeyD")])
// @ts-expect-error a seat replaces the defaults with sources of the same kind
Actions.axis([Actions.keys("KeyA", "KeyD")], { seats: { 1: [Actions.key("KeyJ")] } })
// @ts-expect-error a control is declared, not a source
Actions.actions("sail", { steer: Actions.keys("KeyA", "KeyD") })
// @ts-expect-error repeat timing is counted in ticks
Actions.button([Actions.key("Space")], { repeat: { delay: "20" } })
// @ts-expect-error a global button cannot be declared not global
const notGlobal: Actions.Button<true> = Actions.button([Actions.key("Escape")])
// @ts-expect-error bind takes the declared action, not its id
Actions.bind("sail.boost", Actions.key("Space"))
// @ts-expect-error an action id that was never declared
Actions.bind(Sail.jump, Actions.key("Space"))
// @ts-expect-error the sources must match the action's control
Actions.bind(Sail.steer, Actions.key("KeyA"))
// @ts-expect-error a sampler reads declarations, not sources
Actions.sampler({ actions: [Actions.key("Space")] })
// @ts-expect-error a button is not a number
const wrong: number = Actions.read(frame, Sail.boost)
// @ts-expect-error an axis is not a boolean
const wrongAxis: boolean = Actions.read(frame, Sail.steer)
// @ts-expect-error an axis has no press
Actions.pressed(frame, Sail.steer)
// @ts-expect-error an axis is not a button of its group
const wrongName: Actions.Buttons<typeof Sail> = "steer"
// @ts-expect-error a frame is read-only
frame.actions["sail.boost"] = { held: true, pressed: true }
void [notGlobal, wrong, wrongAxis, wrongName]
