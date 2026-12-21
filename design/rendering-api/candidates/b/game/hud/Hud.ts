import { Schema } from "effect"
import { Browser, Message, Player, Scene } from "../../api/index.ts"
import { Boat } from "../boat/Boat.ts"
import { Countdown } from "../countdown/Countdown.ts"

class HideBanner extends Message.make("HideBanner") {}

export class Hud extends Scene.Local<Hud>()("Hud", {
  key: Player.Id,
  model: { banner: Schema.NullOr(Schema.Int) },
  messages: [HideBanner]
}) {}

export const HudLive = Hud.compose({ uses: [Scene.many(Boat), Scene.optional(Countdown)] }).logic({
  init: () => ({ banner: null }),
  on: {
    Boat: {
      LapCompleted: ($, { lap }) => $.from === $.key
        ? $.evolve({ banner: lap }).after("banner", 90, new HideBanner())
        : $.model
    }
  },
  update: {
    HideBanner: $ => $.evolve({ banner: null })
  }
})

export const HudScreen = Browser.view(HudLive, (h, { banner }) => {
  const boat = h.read(Boat).get(h.key)
  return h.aside.class("hud").children(
    h.read(Countdown) && h.p.children("Get ready"),
    boat && h.p.children(`${boat.speed.toFixed(0)} kn, lap ${boat.lap + 1}`),
    banner !== null && h.strong.class("flash").children(`Lap ${banner}!`)
  )
})
