/** Views for the simulation scenes. They read through `shares` and send nothing but player messages. */
import { Browser } from "arcadekit/browser"
import { BoatLogic } from "./boat.ts"
import { CountdownLogic } from "./countdown.ts"
import { CourseLogic } from "./course.ts"
import { HudView } from "./hud.ts"
import { PauseView } from "./pause.ts"
import { RaceLogic } from "./race.ts"
import { ScoreboardLogic } from "./scoreboard.ts"

export const CourseView = Browser.scene(CourseLogic).make({
  view: (h, model) =>
    h.svg.attrs({ class: "course", viewBox: "0 0 120 120" }).children(
      ...model.buoys.map((buoy, at) =>
        h.circle.key(String(at)).attrs({ cx: String(buoy.x), cy: String(buoy.y), r: "2" }))
    )
})

export const BoatView = Browser.scene(BoatLogic).make({
  view: (h, model) =>
    h.div.attrs({
      class: "boat",
      "data-player": h.key,
      style: `left:${model.x.toFixed(2)}px;top:${model.y.toFixed(2)}px`
    }).children(h.key)
})

export const CountdownView = Browser.scene(CountdownLogic).make({
  view: (h, model) => h.p.attrs({ class: "countdown" }).children(String(Math.ceil(model.ticks / 60)))
})

export const ScoreboardView = Browser.scene(ScoreboardLogic).make({
  view: (h, model) =>
    h.ol.attrs({ class: "scoreboard" }).children(
      ...Object.entries(model.laps).map(([player, lap]) =>
        h.li.key(player).attrs({ "data-player": player }).children(`${player}: ${lap}`))
    )
})

export const RaceView = Browser.scene(RaceLogic).make({
  view: h =>
    h.main.attrs({ class: "race" }).children(
      ...h.seats.map(({ player }) =>
        h.section.key(player).attrs({ "data-seat-player": player }).children(h.place(HudView, { key: player }))),
      h.children.course(CourseView),
      ...h.children.boats.each(BoatView),
      h.children.scoreboard(ScoreboardView),
      h.children.countdown(CountdownView),
      h.place(PauseView)
    )
})
