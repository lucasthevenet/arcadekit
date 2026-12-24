import { Browser } from "arcadekit/browser"
import { gameLogic, Menu, type Services } from "../game/game.ts"
import { TheatreLogic } from "../view/theatre.ts"
import type { World } from "../view/world.ts"
import { duelScreen } from "./hud.ts"

/** Title, setup, pause, results and settings, over the duel that is always running underneath. */
export function screens(services: Services, world: World) {
  const duel = duelScreen()
  const theatre = Browser.scene(TheatreLogic).make({
    view: h => h.div.class("theatre").children(h.viewport(world.view, { label: "Two porcelain fighters on a mirror lake" }))
  })
  return Browser.scene(gameLogic(services)).make({
    view(h, m) {
      world.picture = m.settings.picture
      return h.main.attr("data-screen", m.screen).children(
        h.children.theatre(theatre),
        h.children.duel(duel),
        m.screen === "title"
          ? h.div.class("title").children(h.h1("Kintsugi"), h.button.on("click", Menu.Confirm).children("Fight"))
          : null,
        m.screen === "setup" ? h.button.on("click", Menu.Confirm).children("Begin") : null
      )
    }
  })
}
