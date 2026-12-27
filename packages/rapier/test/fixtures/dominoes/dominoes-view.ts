import { Cause, Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Rapier3D } from "@arcadekit/rapier/3d"
import { count, DominoRun, Tabletop, TabletopKeys } from "./dominoes.ts"
import { boardView, DominoPage, Pieces, renderer } from "./dominoes-three.ts"

const panel = document.getElementById("ui")!
// A click leaves the focus on its button, and the next Space would press that button instead of the first tile.
const focus = () => panel.querySelector<HTMLElement>("[data-arcadekit-surface]")?.focus({ preventScroll: true })

const ResetButton = Browser.node(DominoRun, h => h.button.attr("id", "reset").on("click", () => {
  focus()
  return Tabletop.Reset
}).children("Reset"))

const PushButton = Browser.node(DominoRun, (h, { run }) => Effect.map(run, ({ running, fallen }) =>
  h.button.attr("id", "push").disabled(running).on("click", () => {
    focus()
    return Tabletop.Push
  }).children(fallen === count ? "Complete" : running ? "Running…" : "Push first tile")))

const Timer = Browser.node(DominoRun, (h, { run }) => Effect.map(run, ({ elapsed }) =>
  h.div.class("timer").children(h.span.attr("id", "time").children((elapsed / 60).toFixed(2)), " s")))

const Score = Browser.node(DominoRun, (h, { run }) => Effect.map(run, ({ fallen, impacts }) =>
  h.section(
    h.div(
      h.small("Tiles down"),
      h.div.class("counter").children(
        h.strong.attr("id", "fallen").children(String(fallen)),
        h.span("/"), h.span.attr("id", "total").children(String(count)),
        h.div.class("bar").children(h.div.attr("id", "progress").style({ width: fallen / count * 100 + "%" }))
      )
    ),
    h.div(h.small("Impacts"), h.strong.attr("id", "hits").children(String(impacts)))
  )))

const Page = Browser.node(DominoPage, (h, { match, overhead, turn }) => Effect.map(overhead, above =>
  h.div(
    h.header(
      h.h1("Domino Run"),
      h.nav.attr("aria-label", "Playback controls").children(
        h.button.attr("id", "angle").on("click", () => {
          focus()
          return turn
        }).children(above ? "Side view" : "Top view"),
        h.session(match, ResetButton),
        h.session(match, PushButton)
      )
    ),
    h.div.class("table").children(
      h.viewport(boardView, { label: "A winding row of colored dominoes. Press Space to start and R to reset." }),
      h.session(match, Timer)
    ),
    h.session(match, Score)
  )))

const play = Effect.scoped(Browser.run(Page, panel).pipe(Effect.provide(Input.layer(TabletopKeys)))).pipe(Effect.provide([
  Rapier3D.layer, Pieces.layer, renderer,
  Layer.provide(Input.layerStore({ key: "dominoes" }), KeyValueStore.layerMemory)
]))

const run = Effect.runFork(play.pipe(Effect.catchCause(cause => Effect.sync(() => {
  if (Cause.hasInterruptsOnly(cause)) return
  panel.textContent = "Could not start the 3D demo. Check WebGL 2 support."
  console.error(cause)
}))))
window.addEventListener("pagehide", () => run.interruptUnsafe(), { once: true })
