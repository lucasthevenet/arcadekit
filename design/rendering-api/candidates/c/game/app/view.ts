import { Browser } from "../../api/index.ts"
import { RaceView } from "../race/view.ts"
import { TitleView } from "../title/title.ts"
import { GameLogic } from "./logic.ts"

export const GameView = Browser.scene(GameLogic).make({
  view: h => h.el("div", h.place(TitleView), h.place(RaceView))
})
