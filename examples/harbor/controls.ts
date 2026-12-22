import { Input } from "arcadekit"

// Shared vocabulary. A feature's own controls live next to the feature.

export const Ui = Input.actions("ui", {
  up: Input.button([Input.key("ArrowUp"), Input.pad("Up")], { repeat: { delay: 20, interval: 6 } }),
  down: Input.button([Input.key("ArrowDown"), Input.pad("Down")], { repeat: { delay: 20, interval: 6 } }),
  confirm: Input.button([Input.key("Enter"), Input.pad("South")]),
  back: Input.button([Input.key("Backspace"), Input.pad("East")])
})

export const System = Input.actions("system", {
  pause: Input.button([Input.key("Escape"), Input.pad("Start")], { global: true }),
  screenshot: Input.button([Input.key("F12")], { global: true })
})

export const Sail = Input.actions("sail", {
  steer: Input.axis([Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX")], {
    steps: 127, seats: { 1: [Input.keys("KeyJ", "KeyL"), Input.padAxis("LeftX")] }
  }),
  throttle: Input.axis([Input.keys("KeyS", "KeyW"), Input.padAxis("RightY")], {
    steps: 127, seats: { 1: [Input.keys("KeyK", "KeyI"), Input.padAxis("RightY")] }
  }),
  // The pad maps throttle to the right stick: this vocabulary has no trigger axis.
  // South is also `Ui.confirm`. While an inventory captures `ui.*`, one press confirms and does not boost.
  boost: Input.button([Input.key("Space"), Input.pad("South")]),
  inventory: Input.button([Input.key("Tab"), Input.pad("Select")])
})
