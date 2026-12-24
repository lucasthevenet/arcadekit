import { Input } from "arcadekit"

// Four thumb zones across the lower half of the game. A second finger can
// fire the boost without interrupting the finger holding a turn.
const zone = (column: number) => Input.press({ zone: { x: column / 4, y: 0.5, width: 0.25, height: 0.5 } })

export const Pilot = Input.actions("Pilot", {
  Steer: Input.axis(
    [
      Input.keys("ArrowLeft", "ArrowRight"),
      Input.keys("KeyA", "KeyD"),
      Input.padAxis("LeftX", { deadZone: 0.12, curve: 1.25 })
    ],
    { steps: 127 }
  ),
  Left: Input.button([Input.pad("Left"), zone(0)]),
  Right: Input.button([Input.pad("Right"), zone(1)]),
  Brake: Input.button([
    Input.key("ArrowDown"),
    Input.key("KeyS"),
    Input.pad("East"),
    Input.pad("LeftTrigger"),
    zone(2)
  ]),
  Boost: Input.button([Input.key("Space"), Input.pad("South"), zone(3)])
})
