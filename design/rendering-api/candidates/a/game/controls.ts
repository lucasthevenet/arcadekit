import { Input } from "../api/index.ts"

// Shared vocabulary. A feature's own controls live next to the feature (see boat/contract.ts).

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
