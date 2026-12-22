import { Schema } from "effect"
import { Player, Scene } from "arcadekit"
import { Boat } from "./boat.ts"
import { Course, Finish } from "./course.ts"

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
