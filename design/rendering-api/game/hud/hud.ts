import { Schema } from "effect"
import { Browser, Message, Player, Scene } from "../../api/index.ts"
import { Boat, TapBoost } from "../boat/contract.ts"
import { Countdown } from "../countdown/countdown.ts"
import { Course } from "../course/contract.ts"

class HideBanner extends Message.make("HideBanner") {}
class TappedBoost extends Message.make("TappedBoost") {}

export const Hud = Scene.local({
  name: "Hud",
  key: Player.Id,
  model: Schema.Struct({ banner: Schema.NullOr(Schema.Int) }),
  messages: [HideBanner, TappedBoost]
})

export const HudLogic = Hud.logic({
  uses: [Boat, Course, Scene.optional(Countdown)],
  init: () => ({ banner: null }),
  update: {
    HideBanner: $ => $.set({ banner: null }),
    TappedBoost: $ => $.send(Boat, new TapBoost(), $.key)
  },
  on: {
    Boat: {
      LapCompleted: ($, { lap }) => $.from === $.key
        ? $.set({ banner: lap }).after("banner", 90, new HideBanner()) : $
    }
  }
})

export const HudView = Browser.scene(HudLogic).make({
  view: (h, model) => {
    const boat = h.get(Boat, h.key), course = h.get(Course)
    if (!boat || h.get(Countdown) !== undefined) return h.aside("Get ready")
    return h.aside(
      h.p(`${boat.speed.toFixed(1)} kn`),
      h.p(`Lap ${Math.min(course.lapOf(boat.rounded) + 1, course.laps)}/${course.laps}`),
      h.button.on("click", new TappedBoost()).children("Boost"),
      model.banner !== null && h.strong(`Lap ${model.banner}!`)
    )
  }
})
