import { Input } from "arcadekit"

/** What a pilot can do. Which keys do it is in `web/keys.ts`. */
export const Pilot = Input.actions("Pilot", {
  Steer: Input.axis({ steps: 127 }),
  Left: Input.button(),
  Right: Input.button(),
  Accelerate: Input.button(),
  Brake: Input.button(),
  Boost: Input.button()
})
