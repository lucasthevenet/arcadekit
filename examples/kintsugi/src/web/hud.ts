import { Browser } from "arcadekit/browser"
import { DuelLogic } from "../fight/duel.ts"
import type { Look } from "../fight/model.ts"
import { Game } from "../game/game.ts"
import type { World } from "../view/world.ts"
import { announcement, callout, caption, spokenNews } from "./calls.ts"
import { clock, combo, hoard, side } from "./gauges.ts"
import { linkPanel, type LinkStats } from "./lab.ts"
import { thumbpad } from "./thumbpad.ts"
import { boxLayer, framePanel } from "./training.ts"

/** Everything laid over the picture while a duel is played. All of it is read from the duel, so a rollback undoes it. */
export function duelScreen(world: World, link?: () => LinkStats | undefined) {
  return Browser.scene(DuelLogic).make({
    uses: [Game],
    view(h, m) {
      const game = h.get(Game)
      if (!game) return h.div.class("duel")
      const { boxes, delay, drill, mode, screen, touch } = game
      const [a, b] = m.fighters
      const training = mode === "training"
      const shown = (screen === "duel" || screen === "pause") && m.phase !== "over"
      if (!shown) return h.div.class("duel")
      const words = (seat: Look) => h.div.key("words" + seat).class("words", seat === 0 ? "west" : "east").children(
        combo(h, m.fighters[seat === 0 ? 1 : 0], seat), callout(h, m, seat)
      )
      return h.div.class("duel", screen === "pause" && "held", touch && "touched").attr("data-phase", m.phase).children(
        boxes ? boxLayer(h, m, world.project) : null,
        m.phase === "enter" ? null : h.div.key("hud").class("hud").children(
          side(h, a, 0, training), clock(h, m, training), side(h, b, 1, training), hoard(h, a, 0), hoard(h, b, 1), words(0), words(1)
        ),
        caption(h, m),
        announcement(h, m, training),
        boxes ? framePanel(h, m, drill) : null,
        mode === "link" ? linkPanel(h, link?.(), delay) : null,
        touch && screen === "duel" ? thumbpad(h, a) : null,
        h.p.key("news").class("unseen").attr("aria-live", "polite").children(spokenNews(m))
      )
    }
  })
}
