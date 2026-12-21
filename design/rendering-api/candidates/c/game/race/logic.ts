import { Boat } from "../boat/contract.ts"
import { BoatLogic } from "../boat/logic.ts"
import { Countdown, CountdownLogic } from "../countdown/countdown.ts"
import { Course } from "../course/contract.ts"
import { CourseLogic } from "../course/logic.ts"
import { ScoreboardLogic } from "../scoreboard/scoreboard.ts"
import { Race, RaceOver } from "./contract.ts"

export const RaceLogic = Race.logic({
  uses: [Boat, Course, Countdown.optional],
  init: () => ({ started: false }),
  children: ({ model, props, players }) => [
    CourseLogic.of({ laps: props.laps, boats: players.length }),
    players.map((player, lane) => BoatLogic.of(player, { lane })),
    ScoreboardLogic.of(),
    !model.started && CountdownLogic.of()
  ],
  on: {
    Countdown: { Go: $ => $.set({ started: true }) },
    Course: { AllHome: ($, { order }) => $.emit(new RaceOver({ order })) }
  }
})
