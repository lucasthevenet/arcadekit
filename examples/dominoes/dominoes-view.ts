import { Cause, Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Rapier3D } from "@arcadekit/rapier/3d"
import { count, dominoes, Push, Restart, settings, Tabletop } from "./dominoes.ts"
import { boardView, CameraLogic, Turn } from "./dominoes-three.ts"

const panel = document.getElementById("ui")!
// A click leaves the focus on its button, and the next Space would press that button instead of the first tile.
const focus = () => panel.querySelector("canvas")?.focus({ preventScroll: true })

const Angle = Browser.scene(CameraLogic).make({
  view: (h, { overhead }) => h.button.attr("id", "angle").on("click", () => {
    focus()
    return new Turn()
  }).children(overhead ? "Side view" : "Top view")
})

const play = Effect.scoped(Effect.gen(function*() {
  const { DominoRunLogic } = yield* dominoes
  const Board = yield* boardView(DominoRunLogic)
  const DominoRunView = Browser.scene(DominoRunLogic).make({
    view: (h, model) => h.div(
      h.header(
        h.h1("Domino Run"),
        h.nav.attr("aria-label", "Playback controls").children(
          h.place(Angle),
          h.button.attr("id", "reset").on("click", () => {
            focus()
            return new Restart()
          }).children("Reset"),
          h.button.attr("id", "push").disabled(model.running).on("click", () => {
            focus()
            return new Push()
          }).children(model.fallen === count ? "Complete" : model.running ? "Running…" : "Push first tile")
        )
      ),
      h.div.class("table").children(
        h.viewport(Board, { label: "A winding row of colored dominoes. Press Space to start and R to reset." }),
        h.div.class("timer").children(
          h.span.attr("id", "time").children((model.elapsed / 60).toFixed(2)), " s"
        )
      ),
      h.section(
        h.div(
          h.small("Tiles down"),
          h.div.class("counter").children(
            h.strong.attr("id", "fallen").children(String(model.fallen)),
            h.span("/"), h.span.attr("id", "total").children(String(count)),
            h.div.class("bar").children(
              h.div.attr("id", "progress").style({ width: model.fallen / count * 100 + "%" })
            )
          )
        ),
        h.div(h.small("Impacts"), h.strong.attr("id", "hits").children(String(model.impacts)))
      )
    )
  })

  yield* Browser.run(Browser.game(DominoRunView), panel, { actions: [Tabletop] })
})).pipe(Effect.provide([
  Rapier3D.layer(settings),
  Layer.provide(Input.layerBindings({ key: "dominoes" }), KeyValueStore.layerMemory)
]))

const run = Effect.runFork(play.pipe(Effect.catchCause(cause => Effect.sync(() => {
  if (Cause.hasInterruptsOnly(cause)) return
  panel.textContent = "Could not start the 3D demo. Check WebGL 2 support."
  console.error(cause)
}))))
window.addEventListener("pagehide", () => run.interruptUnsafe(), { once: true })
