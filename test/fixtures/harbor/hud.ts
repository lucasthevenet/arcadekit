import { Schema } from "effect"
import { Message, Player, Scene } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Boat } from "./boat.ts"
import { Sail } from "./controls.ts"
import { Countdown } from "./countdown.ts"
import { Course } from "./course.ts"

class HideBanner extends Message.make("HideBanner") {}

/** One per seat, placed by the race's view and keyed by the player it watches. */
export const Hud = Scene.local({
  name: "Hud",
  key: Player.Id,
  model: Schema.Struct({ banner: Schema.NullOr(Schema.Int), laps: Schema.Int }),
  accepts: [HideBanner]
})

export const HudLogic = Hud.logic({
  uses: [Boat, Course, Scene.optional(Countdown)],
  init: () => ({ banner: null, laps: 0 }),
  on: {
    HideBanner: $ => $.evolve({ banner: null }),
    Boat: {
      // A lap arrives once, when it is confirmed, so a counter is the plainest check that nothing is replayed twice.
      LapCompleted: ($, { lap }) =>
        $.from === $.key ? $.evolve({ banner: lap, laps: n => n + 1 }).after("banner", 90, new HideBanner()) : $
    }
  }
})

export const HudView = Browser.scene(HudLogic).make({
  view: (h, model) => {
    const boat = h.get(Boat, h.key), course = h.get(Course)
    if (!boat || course === undefined || h.get(Countdown) !== undefined) {
      return h.aside.attrs({ class: "hud" }).children("Get ready")
    }
    return h.aside.attrs({ class: "hud", "data-seat": h.key }).children(
      h.p.attrs({ class: "speed" }).children(`${boat.speed.toFixed(1)} kn`),
      h.p.attrs({ class: "lap" }).children(
        `Lap ${Math.min(course.lapOf(boat.rounded) + 1, course.laps)}/${course.laps}`
      ),
      h.button.attrs({ class: "boost" }).on("click", Sail.Boost).children("Boost"),
      model.banner !== null && h.strong(`Lap ${model.banner}!`)
    )
  }
})
