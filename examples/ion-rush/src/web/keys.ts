import { Input } from "arcadekit"
import { Menu } from "../game/menu.ts"
import { Pilot } from "../race/controls.ts"

export const PilotKeys = Input.bind(Pilot, {
  Steer: [
    Input.keys("ArrowLeft", "ArrowRight"),
    Input.keys("KeyA", "KeyD"),
    Input.padAxis("LeftX", { deadZone: 0.12, curve: 1.25 })
  ],
  Left: [Input.pad("Left")],
  Right: [Input.pad("Right")],
  Accelerate: [Input.key("ArrowUp"), Input.key("KeyW"), Input.pad("RightTrigger")],
  Brake: [Input.key("ArrowDown"), Input.key("KeyS"), Input.pad("East"), Input.pad("LeftTrigger")],
  Boost: [Input.key("Space"), Input.pad("South")]
})

export const MenuKeys = Input.bind(Menu, {
  Confirm: [Input.key("Enter"), Input.pad("South")],
  Pause: [Input.key("Escape"), Input.key("KeyP"), Input.pad("Start")],
  Controls: [Input.key("KeyC"), Input.pad("West")],
  Restart: [Input.key("KeyR"), Input.pad("North")],
  Leave: [Input.pad("Select")],
  Sound: [Input.key("KeyM")],
  // Only a button of the page has it.
  Fullscreen: []
})
