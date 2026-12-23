import { Schema } from "effect"
import { Message, Player, Scene } from "arcadekit"
import { BoatLogic } from "./boat.ts"
import { Countdown, CountdownLogic } from "./countdown.ts"
import { Course, CourseLogic } from "./course.ts"
import { ScoreboardLogic } from "./scoreboard.ts"

export class RaceOver extends Message.make("RaceOver", { winner: Player.Id }) {}

export const Race = Scene.simulation({
  name: "Race",
  props: Schema.Struct({ laps: Schema.Int }),
  model: Schema.Struct({ phase: Schema.Literals(["Start", "Racing", "Over"]) }),
  emits: [RaceOver]
})

export const RaceLogic = Race.logic({
  uses: [Course, Scene.optional(Countdown)],
  children: ({ model, players, props }) => ({
    countdown: model.phase === "Start" && Scene.child(CountdownLogic),
    course: Scene.child(CourseLogic, { props: { laps: props.laps } }),
    boats: players.map((key, lane) => Scene.child(BoatLogic, { key, props: { lane } })),
    scoreboard: Scene.child(ScoreboardLogic)
  }),
  init: () => ({ phase: "Start" as const }),
  on: {
    Countdown: { Go: $ => $.set({ phase: "Racing" }) },
    Course: { Won: ($, { player }) => $.set({ phase: "Over" }).emit(new RaceOver({ winner: player })) }
  }
})
