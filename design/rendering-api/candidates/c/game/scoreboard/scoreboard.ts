import { Schema } from "effect"
import { Browser, Player, Scene } from "../../api/index.ts"
import { Boat } from "../boat/contract.ts"
import { Course, Finish } from "../course/contract.ts"

export const Scoreboard = Scene.define({
  name: "Scoreboard",
  model: Schema.Array(Schema.Struct({ player: Player.Id, lap: Schema.Int, tick: Schema.Int }))
})

export const ScoreboardLogic = Scoreboard.logic({
  uses: [Boat, Course],
  init: $ => $.players.map(player => ({ player, lap: 0, tick: 0 })),
  on: {
    Boat: {
      LapCompleted: ($, { lap }, player) => {
        const ranked = $.set($.model
          .map(row => row.player === player ? { player, lap, tick: $.tick } : row)
          .toSorted((a, b) => b.lap - a.lap || a.tick - b.tick))
        return lap === $.read(Course).laps ? ranked.send(Course, new Finish({ player })) : ranked
      }
    }
  }
})

export const ScoreboardView = Browser.scene(ScoreboardLogic).make({
  view: (h, rows) => h.el("ol", rows.map(row => h.el("li").children(`${row.player} · lap ${row.lap}`)))
})
