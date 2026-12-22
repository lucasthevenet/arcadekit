import { Input } from "../../api/index.ts"

export const Sail = Input.actions("sail", {
  steer: Input.axis([Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX")], {
    steps: 127, seats: { 1: [Input.keys("KeyJ", "KeyL"), Input.padAxis("LeftX")] }
  }),
  throttle: Input.axis([Input.keys("KeyS", "KeyW"), Input.padAxis("RightTrigger")], {
    steps: 127, seats: { 1: [Input.keys("KeyK", "KeyI"), Input.padAxis("RightTrigger")] }
  }),
  // South is also `Ui.confirm`. While an inventory captures `ui.*`, one press confirms and does not boost.
  boost: Input.button([Input.key("Space"), Input.pad("South")]),
  inventory: Input.button([Input.key("Tab"), Input.pad("Select")])
})
