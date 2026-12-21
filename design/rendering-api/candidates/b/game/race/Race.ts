import { Schema } from "effect"
import { Event, Player, Scene } from "../../api/index.ts"
import { BoatLive } from "../boat/BoatLive.ts"
import { CountdownLive } from "../countdown/Countdown.ts"
import { CourseLive } from "../course/CourseLive.ts"
import { ScoreboardLive } from "../scoreboard/Scoreboard.ts"

export class RaceOver extends Event.make("RaceOver", { winner: Player.Id }) {}

export class Race extends Scene.Simulation<Race>()("Race", {
  props: { laps: Schema.Int },
  model: { phase: Schema.Literals(["start", "racing", "finished"]) },
  shares: ["phase"],
  events: [RaceOver]
}) {}

export const RaceLive = Race.compose({
  children: ({ model, props, roster }) => ({
    course: Scene.child(CourseLive, { props: { laps: props.laps } }),
    scoreboard: Scene.child(ScoreboardLive),
    boats: Scene.each(BoatLive, { keys: roster, owner: id => id, props: (_, lane) => ({ lane }) }),
    countdown: model.phase === "start" && Scene.child(CountdownLive)
  })
}).logic({
  init: () => ({ phase: "start" }),
  on: {
    Countdown: { Go: $ => $.set({ phase: "racing" }) },
    Course: { AllFinished: ($, { winner }) => $.set({ phase: "finished" }).emit(new RaceOver({ winner })) }
  }
})
