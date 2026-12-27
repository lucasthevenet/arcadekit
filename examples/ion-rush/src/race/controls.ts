import { Input } from "arcadekit"

export const Pilot = Input.actions("Pilot", {
  Steer: Input.axis(
    [
      Input.keys("ArrowLeft", "ArrowRight"),
      Input.keys("KeyA", "KeyD"),
      Input.padAxis("LeftX", { deadZone: 0.12, curve: 1.25 })
    ],
    { steps: 127 }
  ),
  Left: Input.button([Input.pad("Left")]),
  Right: Input.button([Input.pad("Right")]),
  Brake: Input.button([
    Input.key("ArrowDown"),
    Input.key("KeyS"),
    Input.pad("East"),
    Input.pad("LeftTrigger")
  ]),
  Boost: Input.button([Input.key("Space"), Input.pad("South")])
})
