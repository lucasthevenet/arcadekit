import { Browser, Scene } from "../../api/index.ts"
import { BoatLogic, BoatView } from "../boat/boat.ts"
import { Countdown, CountdownLogic, CountdownView } from "../countdown/countdown.ts"
import { Course } from "../course/contract.ts"
import { CourseLogic, CourseView } from "../course/course.ts"
import { HudView } from "../hud/hud.ts"
import { PauseView } from "../pause/pause.ts"
import { ScoreboardLogic, ScoreboardView } from "../scoreboard/scoreboard.ts"
import { Race, RaceOver } from "./contract.ts"

export const RaceLogic = Race.logic({
  uses: [Course, Scene.optional(Countdown)],
  children: ({ model, props, players }) => ({
    countdown: model.phase === "Start" && Scene.child(CountdownLogic),
    course: Scene.child(CourseLogic, { props: { laps: props.laps } }),
    boats: players.map((key, lane) => Scene.child(BoatLogic, { key, props: { lane } })),
    scoreboard: Scene.child(ScoreboardLogic)
  }),
  init: () => ({ phase: "Start" }),
  on: {
    Countdown: { Go: $ => $.set({ phase: "Racing" }) },
    Course: { Won: ($, { player }) => $.set({ phase: "Over" }).emit(new RaceOver({ winner: player })) }
  }
})

export const RaceView = Browser.scene(RaceLogic).make({
  view: h => h.main(
    ...h.seats.map(({ player }) => h.section.key(player).children(
      h.children.course(CourseView),
      h.children.boats(BoatView),
      h.place(HudView, { key: player })
    )),
    h.children.scoreboard(ScoreboardView),
    h.children.countdown(CountdownView),
    h.place(PauseView)
  )
})
