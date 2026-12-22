import { Input } from "../../api/index.ts"

const repeat = { delay: 24, interval: 6 }

export const Ui = Input.controls("Ui", {
  up: Input.button([Input.key("ArrowUp"), Input.pad("Up")], { repeat }),
  down: Input.button([Input.key("ArrowDown"), Input.pad("Down")], { repeat }),
  confirm: Input.button([Input.key("Enter"), Input.pad("South")]),
  back: Input.button([Input.key("Backspace"), Input.pad("East")])
})
