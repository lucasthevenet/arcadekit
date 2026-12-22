import { Schema } from "effect"
import { Browser, Player, Scene } from "../../api/index.ts"
import { Boat } from "../boat/contract.ts"
import { Course, Finish } from "../course/contract.ts"

export const Scoreboard = Scene.simulation({
  name: "Scoreboard",
  model: Schema.Struct({ laps: Schema.Record(Player.Id, Schema.Int) })
})

export const ScoreboardLogic = Scoreboard.logic({
  uses: [Boat, Course],
  init: () => ({ laps: {} }),
  on: {
    Boat: {
      LapCompleted: ($, { lap }) => {
        const next = $.evolve({ laps: laps => ({ ...laps, [$.from]: lap }) })
        return lap === $.get(Course).laps ? next.send(Course, new Finish({ player: $.from })) : next
      }
    }
  }
})

export const ScoreboardView = Browser.scene(ScoreboardLogic).make({
  view: (h, model) => h.ol(...[...h.all(Boat).keys()]
    .sort((a, b) => (model.laps[b] ?? 0) - (model.laps[a] ?? 0))
    .map(player => h.li.key(player).children(`${player}: ${model.laps[player] ?? 0}`)))
})
