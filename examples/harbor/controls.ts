import { Actions } from "arcadekit"

// Shared vocabulary. A feature's own controls live next to the feature.

export const Ui = Actions.actions("ui", {
  up: Actions.button([Actions.key("ArrowUp"), Actions.pad("Up")], { repeat: { delay: 20, interval: 6 } }),
  down: Actions.button([Actions.key("ArrowDown"), Actions.pad("Down")], { repeat: { delay: 20, interval: 6 } }),
  confirm: Actions.button([Actions.key("Enter"), Actions.pad("South")]),
  back: Actions.button([Actions.key("Backspace"), Actions.pad("East")])
})

export const System = Actions.actions("system", {
  pause: Actions.button([Actions.key("Escape"), Actions.pad("Start")], { global: true }),
  screenshot: Actions.button([Actions.key("F12")], { global: true })
})

export const Sail = Actions.actions("sail", {
  steer: Actions.axis([Actions.keys("KeyA", "KeyD"), Actions.padAxis("LeftX")], {
    steps: 127, seats: { 1: [Actions.keys("KeyJ", "KeyL"), Actions.padAxis("LeftX")] }
  }),
  throttle: Actions.axis([Actions.keys("KeyS", "KeyW"), Actions.padAxis("RightY")], {
    steps: 127, seats: { 1: [Actions.keys("KeyK", "KeyI"), Actions.padAxis("RightY")] }
  }),
  // The pad maps throttle to the right stick: this vocabulary has no trigger axis.
  // South is also `Ui.confirm`. While an inventory captures `ui.*`, one press confirms and does not boost.
  boost: Actions.button([Actions.key("Space"), Actions.pad("South")]),
  inventory: Actions.button([Actions.key("Tab"), Actions.pad("Select")])
})
