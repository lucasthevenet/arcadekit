import { Input, Player, Scene } from "arcadekit"
import { Schema } from "effect"
import { Menu } from "./menu.ts"

const { delay, interval } = Input.repeatDefault

/**
 * Lets a stick press the arrows of a menu, and repeats them like a held button. Every seat has one, so a press still
 * says whose thumb it was.
 */
export const Stick = Scene.local({
  name: "Stick", key: Player.Id, input: { Across: Menu.Across, Along: Menu.Along },
  model: Schema.Struct({ across: Schema.Int, along: Schema.Int, ticks: Schema.Int })
})
export const StickLogic = Stick.logic({
  init: () => ({ across: 0, along: 0, ticks: 0 }),
  step($) {
    const { input: { Across: across, Along: along }, model } = $
    if (across === 0 && along === 0)
      return model.across === 0 && model.along === 0 ? $ : $.set({ across, along, ticks: 0 })
    const ticks = across === model.across && along === model.along ? model.ticks + 1 : 0
    const next = $.set({ across, along, ticks })
    const again = ticks >= delay && (ticks - delay) % interval === 0
    if (ticks > 0 && !again) return next
    // A stick is rarely pushed quite straight. Menus are lists, so up and down win.
    return next.press(along !== 0 ? along > 0 ? Menu.Down : Menu.Up : across > 0 ? Menu.Right : Menu.Left)
  }
})
