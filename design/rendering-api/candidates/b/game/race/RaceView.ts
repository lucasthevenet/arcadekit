import { Browser } from "../../api/index.ts"
import { BoatScreen } from "../boat/BoatView.ts"
import { CountdownLive } from "../countdown/Countdown.ts"
import { CourseLive } from "../course/CourseLive.ts"
import { HudScreen } from "../hud/Hud.ts"
import { ScoreboardLive } from "../scoreboard/Scoreboard.ts"
import { RaceLive } from "./Race.ts"

const CourseScreen = Browser.view(CourseLive, (h, { buoys }) =>
  h.div.class("course").children(
    buoys.map(({ x, y }, i) => h.i.key(String(i)).style({ left: `${x}px`, top: `${y}px` }))
  ))

const ScoreboardScreen = Browser.view(ScoreboardLive, (h, { standings }) =>
  h.ol.children(standings.map(s => h.li.key(s.player).children(`${s.player}: lap ${s.lap}`))))

const CountdownScreen = Browser.view(CountdownLive, (h, { ticks }) =>
  h.output.children(String(Math.ceil(ticks / 60))))

export const RaceScreen = Browser.view(RaceLive, h =>
  h.section.class("race").children(
    h.viewers.map(viewer =>
      h.div.key(viewer).class("pane").children(
        h.place(CourseScreen),
        h.roster.map(id => h.place(BoatScreen, id)),
        h.mount(HudScreen, { key: viewer })
      )),
    h.place(ScoreboardScreen),
    h.place(CountdownScreen)
  ))
