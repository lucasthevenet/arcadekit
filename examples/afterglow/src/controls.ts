/** What a player can do, with the default keys, buttons and touch halves. */
import { Input } from "arcadekit"
import { CourseId } from "./track/course.ts"

/** One side of the screen for one thumb. The strip at the top stays out of it, because the buttons are there. */
const half = (x: number) => Input.press({ device: "touch", zone: { x, y: 0.2, width: 0.5, height: 0.8 } })

/** A craft pushes forward by itself, so flying takes three controls. Two thumbs do without the airbrake. */
export const Flight = Input.actions("Flight", {
  Steer: Input.axis([
    Input.keys("ArrowLeft", "ArrowRight"), Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX", { deadZone: 0.12, curve: 1.4 })
  ]),
  /** Spend the reactor for speed. */
  Burn: Input.button([Input.key("Space"), Input.key("ArrowUp"), Input.key("KeyW"), Input.pad("South"), Input.pad("RightTrigger")]),
  /** Trade speed for a tighter corner. */
  Airbrake: Input.button([Input.key("ArrowDown"), Input.key("KeyS"), Input.key("ShiftLeft"), Input.pad("LeftTrigger"), Input.pad("West")]),
  /** One thumb steers to its own side. Both thumbs burn. */
  Port: Input.button([half(0)]),
  Starboard: Input.button([half(0.5)])
})

/** Everything that is not flying. The keys and the buttons on the page press the same actions. */
export const Menu = Input.actions("Menu", {
  /** Start a race, or hold one and let it go again. */
  Go: Input.button([Input.key("Enter"), Input.pad("Start")]),
  /** Step back: out of the results to the title, and in and out of a pause. */
  Back: Input.button([Input.key("Escape"), Input.key("KeyP"), Input.pad("Select")]),
  Next: Input.button([Input.key("ArrowRight"), Input.key("KeyD"), Input.pad("Right")]),
  Previous: Input.button([Input.key("ArrowLeft"), Input.key("KeyA"), Input.pad("Left")]),
  Pick: Input.choice({ course: CourseId }),
  /** Take back the last seconds of a race. */
  Rewind: Input.button([Input.key("KeyR"), Input.pad("North")]),
  /** Restart and Quit only answer during a pause, since West is the airbrake in flight. */
  Restart: Input.button([Input.key("KeyT"), Input.pad("West")]),
  Quit: Input.button([Input.key("KeyQ"), Input.pad("East")]),
  Mute: Input.button([Input.key("KeyM"), Input.pad("Up")])
})
