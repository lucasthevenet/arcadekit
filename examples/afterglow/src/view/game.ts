/** Everything on the page: one canvas for whichever race is on, and the pages and instruments over it. */
import { Browser } from "arcadekit/browser"
import { Menu } from "../controls.ts"
import { GameLogic, rewind } from "../game/game.ts"
import { Hud } from "./hud.ts"
import { PauseView, ResultsView, TitleView } from "./pages.ts"
import { renderer, Stage } from "./stage/stage.ts"
import { wind } from "./stage/lens.ts"

/**
 * The canvas belongs to the game and not to a race. A race that starts, or picks up from an earlier moment, is another
 * session, and this way it finds the graphics device already open and every shader ready.
 */
const Screen = renderer.scene(GameLogic).make({
  size: [1920, 1080],
  view(h, { phase }) {
    wind(phase._tag === "Racing" ? phase.hold / rewind.hold : 0)
    return h.children.race(Stage)
  }
})

export const GameView = Browser.scene(GameLogic).make({
  view: (h, { muted, phase }) => h.main(
    h.viewport(Screen, { label: "Afterglow, a race above the clouds" }),
    phase._tag === "Racing" && !phase.paused && h.children.race(Hud),
    phase._tag === "Racing" && !phase.paused && h.div.class("tools").children(
      h.button.disabled(phase.rewinds === 0 || phase.past.length === 0).on("click", Menu.Rewind)
        .attr("aria-label", `Rewind, ${phase.rewinds} left`).children("↺", h.span("•".repeat(phase.rewinds))),
      h.button.on("click", Menu.Back).attr("aria-label", "Pause").children("II")
    ),
    phase._tag === "Racing" && phase.hold > 0 && h.p.class("rewound").children("Rewind"),
    h.children.title(TitleView),
    h.children.pause(PauseView),
    h.children.results(ResultsView),
    (phase._tag !== "Racing" || phase.paused) && h.button.class("mute").on("click", Menu.Mute)
      .children(muted ? "Unmute" : "Mute", h.kbd("M"))
  )
})
