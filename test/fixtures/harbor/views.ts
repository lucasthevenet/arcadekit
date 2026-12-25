/** How the race looks. */
import { Effect } from "effect"
import { Browser } from "arcadekit/browser"
import { Boat } from "./boat.ts"
import { Race } from "./contracts.ts"
import { Countdown } from "./countdown.ts"
import { Course } from "./course.ts"
import { HudView } from "./hud.ts"
import { PauseView } from "./pause.ts"
import { RaceScreen } from "./race-screen.ts"
import { Scoreboard } from "./scoreboard.ts"

const CourseView = Browser.node(Course, (h, { buoys }) =>
  h.svg.attrs({ class: "course", viewBox: "0 0 120 120" }).children(
    ...buoys.map((buoy, at) => h.circle.key(String(at)).attrs({ cx: String(buoy.x), cy: String(buoy.y), r: "2" }))
  ))

const BoatView = Browser.node(Boat, (h, { sailing }) =>
  Effect.map(sailing, ({ player, x, y }) =>
    h.div.attrs({ class: "boat", "data-player": player, style: `left:${x.toFixed(2)}px;top:${y.toFixed(2)}px` })
      .children(player)))

const CountdownView = Browser.node(Countdown, (h, { left }) =>
  Effect.map(left, seconds => h.p.attrs({ class: "countdown" }).children(String(Math.ceil(seconds)))))

const ScoreboardView = Browser.node(Scoreboard, (h, scoreboard) =>
  Effect.map(scoreboard.laps, laps =>
    h.ol.attrs({ class: "scoreboard" }).children(
      ...Object.entries(laps).map(([player, lap]) =>
        h.li.key(player).attrs({ "data-player": player }).children(`${player}: ${lap}`))
    )))

const RaceView = Browser.node(Race, h =>
  h.div.attrs({ class: "water" }).children(...h.nodes(CourseView, BoatView, ScoreboardView, CountdownView)))

export const RaceScreenView = Browser.node(RaceScreen, (h, { match }) =>
  h.main.attrs({ class: "race" }).children(...h.nodes(HudView), h.session(match, RaceView), ...h.nodes(PauseView)))
