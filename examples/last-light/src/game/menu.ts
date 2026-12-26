import { Input } from "arcadekit"
import { Schema } from "effect"
import { courseIds } from "../road/courses.ts"

export const Menu = Input.actions("Menu", {
  Go: Input.button([Input.key("Enter"), Input.key("Space"), Input.pad("South")]),
  Again: Input.button([Input.key("KeyR"), Input.pad("North")]),
  Onward: Input.button([Input.key("KeyN"), Input.pad("East")]),
  Pause: Input.button([Input.key("Escape"), Input.key("KeyP"), Input.pad("Start")]),
  Leave: Input.button([Input.pad("Select")]),
  Previous: Input.button([Input.key("ArrowLeft"), Input.key("KeyA"), Input.pad("Left")]),
  Next: Input.button([Input.key("ArrowRight"), Input.key("KeyD"), Input.pad("Right")]),
  Browse: Input.axis([Input.padAxis("LeftX", { deadZone: 0.5 })]),
  Choose: Input.choice({ road: Schema.Literals(courseIds) }),
  Touch: Input.button([Input.press({ device: "touch" })]),
  Sound: Input.button([Input.key("KeyM")]),
  Fullscreen: Input.button()
})
