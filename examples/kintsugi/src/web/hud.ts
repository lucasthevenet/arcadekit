import { Browser } from "arcadekit/browser"
import { DuelLogic } from "../fight/duel.ts"
import { maxHealth } from "../fight/model.ts"

/** Everything laid over the picture while a duel is played. */
export function duelScreen() {
  return Browser.scene(DuelLogic).make({
    view(h, m) {
      const [a, b] = m.fighters
      return h.div.class("duel").children(
        h.div.class("hud").children(
          h.div.class("health").style({ width: (40 * a.health) / maxHealth + "%" }),
          h.strong(String(Math.ceil(m.clock / 60))),
          h.div.class("health").style({ width: (40 * b.health) / maxHealth + "%" })
        )
      )
    }
  })
}
