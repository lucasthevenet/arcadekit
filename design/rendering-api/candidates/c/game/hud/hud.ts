import { Schema } from "effect"
import { Browser, Player, Scene } from "../../api/index.ts"
import { Boat } from "../boat/contract.ts"
import { Course } from "../course/contract.ts"

const Hud = Scene.define({
  name: "Hud", local: true, key: Player.Id,
  model: Schema.Struct({ banner: Schema.Int })
})

const HudLogic = Hud.logic({
  uses: [Boat, Course],
  init: () => ({ banner: 0 }),
  on: { Boat: { LapCompleted: ($, _, player) => player === $.key ? $.set({ banner: 90 }) : $.model } },
  step: $ => $.model.banner > 0 ? $.evolve({ banner: n => n - 1 }) : $.model
})

export const HudView = Browser.scene(HudLogic).make({
  view: (h, { banner }) => {
    const boat = h.read(Boat.at(h.key))
    return h.el("dl",
      h.el("dt", "Speed"), h.el("dd", (boat?.speed ?? 0).toFixed(0)),
      h.el("dt", "Lap"), h.el("dd", `${boat?.lap ?? 0} / ${h.read(Course).laps}`),
      banner > 0 && h.el("strong").attr("data-flash", String(banner % 20 < 10)).children("Lap!"))
  }
})
