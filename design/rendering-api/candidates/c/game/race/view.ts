import { Browser } from "../../api/index.ts"
import { Boat } from "../boat/contract.ts"
import { BoatPanel, BoatView } from "../boat/view.ts"
import { CountdownView } from "../countdown/countdown.ts"
import { CourseView } from "../course/view.ts"
import { HudView } from "../hud/hud.ts"
import { PauseView } from "../pause/pause.ts"
import { ScoreboardView } from "../scoreboard/scoreboard.ts"
import { RaceLogic } from "./logic.ts"

export const RaceView = Browser.scene(RaceLogic).make({
  view: h => h.el("main",
    h.seats.map(seat => h.el("section",
      h.canvas({ label: "Harbor", size: [640, 480] }, c => [
        c.camera("follow", h.read(Boat.at(seat)) ?? { x: 0, y: 0 }, c.place(CourseView), c.place(BoatView)),
        c.place(CountdownView)
      ]),
      h.place(BoatPanel.at(seat)),
      h.place(HudView.of(seat))
    )),
    h.place(ScoreboardView),
    h.place(PauseView.of())
  )
})
