import { Cause, Effect, Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Browser, BrowserHost } from "arcadekit/browser"
import { Rapier3D } from "@arcadekit/rapier/3d"
import { count, dominoes, Push, Restart, settings } from "./dominoes.ts"
import { boardView } from "./dominoes-three.ts"

// Only the view knows about the camera. Changing it never queues a physics message.
const Camera = UiSchema.TaggedEnum({ Toggle: {} })
const Angle = Html.component({
  name: "Camera", model: Schema.Boolean, message: Camera, events: Schema.Boolean
}).make({
  init: () => false,
  update: { Toggle: $ => $.set(!$.model).emit(!$.model) },
  view: (h, overhead) => h.button.attr("id", "angle").on("click", Camera.Toggle())
    .children(overhead ? "Side view" : "Top view")
})

const panel = document.getElementById("ui")!
const play = Effect.scoped(Effect.gen(function*() {
  const { scene } = yield* dominoes
  let overhead = false
  const Board = yield* boardView(scene, () => overhead)
  const focus = () => panel.querySelector("canvas")?.focus({ preventScroll: true })
  const aim = (next: boolean) => {
    overhead = next
    focus()
    return undefined
  }
  const DominoRun = Browser.scene(scene).make({
    view: (h, model) => h.div(
      h.header(
        h.h1("Domino Run"),
        h.nav.attr("aria-label", "Playback controls").children(
          Angle(h, { onEmit: aim }),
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
          h.span.attr("id", "time").children((model.elapsed / scene.spec.clock.hz).toFixed(2)), " s"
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

  yield* BrowserHost.run(DominoRun, {}, panel)
})).pipe(Effect.provide(Rapier3D.layer(settings)))

const run = Effect.runFork(play.pipe(Effect.catchCause(cause => Effect.sync(() => {
  if (Cause.hasInterruptsOnly(cause)) return
  panel.textContent = "Could not start the 3D demo. Check WebGL 2 support."
  console.error(cause)
}))))
window.addEventListener("pagehide", () => run.interruptUnsafe(), { once: true })
