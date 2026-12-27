import { Input } from "arcadekit"

// Shared vocabulary. A feature's own controls live next to the feature.

export const Ui = Input.actions("Ui", {
  Up: Input.button({ repeat: { delay: 20, interval: 6 } }),
  Down: Input.button({ repeat: { delay: 20, interval: 6 } }),
  Confirm: Input.button(),
  Back: Input.button()
})
export const UiKeys = Input.bind(Ui, {
  Up: [Input.key("ArrowUp"), Input.pad("Up")],
  Down: [Input.key("ArrowDown"), Input.pad("Down")],
  Confirm: [Input.key("Enter"), Input.pad("South")],
  Back: [Input.key("Backspace"), Input.pad("East")]
})

export const System = Input.actions("System", {
  Pause: Input.button({ global: true }),
  Screenshot: Input.button({ global: true })
})
export const SystemKeys = Input.bind(System, { Pause: [Input.key("Escape"), Input.pad("Start")], Screenshot: [Input.key("F12")] })

export const Sail = Input.actions("Sail", {
  Steer: Input.axis({ steps: 127 }),
  Throttle: Input.axis({ steps: 127 }),
  // The pad maps throttle to the right stick: this vocabulary has no trigger axis.
  // South is also `Ui.Confirm`. While an inventory captures `Ui`, one press confirms and does not boost.
  Boost: Input.button(),
  Bag: Input.button()
})
export const LeftSail = Input.bind(Sail, {
  Steer: [Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX")],
  Throttle: [Input.keys("KeyS", "KeyW"), Input.padAxis("RightY")],
  Boost: [Input.key("Space"), Input.pad("South")],
  Bag: [Input.key("Tab"), Input.pad("Select")]
})
export const RightSail = Input.bind(Sail, {
  Steer: [Input.keys("KeyJ", "KeyL"), Input.padAxis("LeftX")],
  Throttle: [Input.keys("KeyK", "KeyI"), Input.padAxis("RightY")],
  Boost: [Input.key("Space"), Input.pad("South")],
  Bag: [Input.key("Tab"), Input.pad("Select")]
})
