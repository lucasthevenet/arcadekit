import { Schema } from "effect"
import { Player, Scene } from "../../api/index.ts"
import { Boat } from "../boat/Boat.ts"
import { Course, Finish } from "../course/Course.ts"

const Standing = Schema.Struct({ player: Player.Id, lap: Schema.Int, tick: Schema.Int })

export class Scoreboard extends Scene.Simulation<Scoreboard>()("Scoreboard", {
  model: { standings: Schema.Array(Standing) }
}) {}

export const ScoreboardLive = Scoreboard.compose({
  uses: [Scene.many(Boat), Course]
}).logic({
  init: () => ({ standings: [] }),
  on: {
    Boat: {
      LapCompleted: ($, { lap }) => {
        const entry = { player: $.from, lap, tick: $.tick }
        const standings = [...$.model.standings.filter(s => s.player !== $.from), entry]
          .sort((a, b) => b.lap - a.lap || a.tick - b.tick)
        const next = $.set({ standings })
        return lap === $.read(Course).laps ? next.send(Course, new Finish({ player: $.from })) : next
      }
    }
  }
})
