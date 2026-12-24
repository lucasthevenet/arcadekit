import { Input } from "arcadekit"

// Shared vocabulary. A feature's own controls live next to the feature.

export const Ui = Input.actions("Ui", {
  Up: Input.button([Input.key("ArrowUp"), Input.pad("Up")], { repeat: { delay: 20, interval: 6 } }),
  Down: Input.button([Input.key("ArrowDown"), Input.pad("Down")], { repeat: { delay: 20, interval: 6 } }),
  Confirm: Input.button([Input.key("Enter"), Input.pad("South")]),
  Back: Input.button([Input.key("Backspace"), Input.pad("East")])
})

export const System = Input.actions("System", {
  Pause: Input.button([Input.key("Escape"), Input.pad("Start")], { global: true }),
  Screenshot: Input.button([Input.key("F12")], { global: true })
})

export const Sail = Input.actions("Sail", {
  Steer: Input.axis([Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX")], {
    steps: 127, seats: { 1: [Input.keys("KeyJ", "KeyL"), Input.padAxis("LeftX")] }
  }),
  Throttle: Input.axis([Input.keys("KeyS", "KeyW"), Input.padAxis("RightY")], {
    steps: 127, seats: { 1: [Input.keys("KeyK", "KeyI"), Input.padAxis("RightY")] }
  }),
  // The pad maps throttle to the right stick: this vocabulary has no trigger axis.
  // South is also `Ui.Confirm`. While an inventory captures `Ui`, one press confirms and does not boost.
  Boost: Input.button([Input.key("Space"), Input.pad("South")]),
  Bag: Input.button([Input.key("Tab"), Input.pad("Select")])
})
