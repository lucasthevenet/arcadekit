import { Input } from "arcadekit"

// A thumb on either side steers and a thumb in the middle slides. With no thumb on the glass the rider tucks, so the
// screen stays clear on the straights. `Touch` tells the rules that a glass is in use at all.
const zone = (x: number, width: number) => Input.press({ zone: { x, y: 0, width, height: 1 } })

export const Skater = Input.actions("Skater", {
  Steer: Input.axis(
    [
      Input.keys("ArrowLeft", "ArrowRight"),
      Input.keys("KeyA", "KeyD"),
      Input.padAxis("LeftX", { deadZone: 0.12 })
    ],
    { steps: 127 }
  ),
  Left: Input.button([Input.pad("Left"), zone(0, 0.33)]),
  Right: Input.button([Input.pad("Right"), zone(0.67, 0.33)]),
  Tuck: Input.button([Input.key("ArrowUp"), Input.key("KeyW"), Input.pad("LeftTrigger"), Input.pad("Up")]),
  Slide: Input.button([
    Input.key("Space"),
    Input.key("ArrowDown"),
    Input.key("KeyS"),
    Input.key("ShiftLeft"),
    Input.key("ShiftRight"),
    Input.pad("South"),
    Input.pad("RightTrigger"),
    zone(0.33, 0.34)
  ]),
  Touch: Input.button([Input.press({ device: "touch" })])
})
