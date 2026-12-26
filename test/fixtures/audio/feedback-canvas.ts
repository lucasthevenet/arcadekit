/** The views of Wind Sprint: the track on a canvas, and the HTML page that reads the same nodes around it. */
import { Effect, Layer } from "effect"
import { Asset } from "arcadekit/assets"
import { Canvas, Browser, WebAudio } from "arcadekit/browser"
import { Pad, Practice, Run, Sprint } from "./cues.ts"

const TrackView = Canvas.node(Sprint, { size: [480, 96] }, h => [
  h.rect("surface", { x: 0, y: 0, width: 480, height: 96, fill: "#102a43" }),
  h.rect("track", { x: 24, y: 68, width: 432, height: 4, fill: "#527692" }),
  h.rect("finish", { x: 454, y: 56, width: 4, height: 28, fill: "#ffd16b" }),
  h.text("title", { x: 24, y: 35, font: "bold 21px system-ui", fill: "#fff", value: "Wind Sprint" }),
  h.circle("runner", { x: 24 + h.lerp(sprint => sprint.distance) * 4.32, y: 70, radius: 9, fill: "#7cedcf" })
])

/** The HUD is HTML over the same node the canvas draws, so it reads its state without a bridge. */
const SprintHud = Browser.node(Sprint, Effect.fnUntraced(function*(h, sprint) {
  const charges = yield* sprint.charges, finished = yield* sprint.finished
  return h.div.attrs({ class: "hud" }).children(
    h.viewport(TrackView, { label: "Wind Sprint. Space or a tap boosts, R starts again." }),
    h.span.attrs({ role: "status", id: "charges" }).children(
      finished ? "Finished!" : charges === 1 ? "1 boost left" : `${charges} boosts left`
    ),
    h.button.attrs({ type: "button", id: "boost" }).disabled(finished || charges === 0)
      .on("click", Pad.Boost).children("Boost")
  )
}))

const RunView = Browser.node(Run, (h, { match }) => h.div(h.session(match, SprintHud)))

export const PracticeView = Browser.node(Practice, h =>
  h.main.attrs({ class: "sprint" }).children(
    ...h.nodes(RunView),
    h.p("Focus the track · Space to boost · R to restart"),
    h.button.attrs({ type: "button", id: "restart" }).on("click", Pad.Restart).children("Run again")
  ))

/**
 * The browser entry: one element holds the whole page, because the HUD is part of the view and not a second mount.
 *
 * The device is unlocked by the player's first gesture and suspended while the page is hidden.
 */
export function play(element: HTMLElement) {
  return Effect.scoped(Effect.gen(function*() {
    yield* WebAudio.unlockOn(element.ownerDocument)
    yield* WebAudio.pauseWhileHidden(element.ownerDocument)
    yield* Browser.run(PracticeView, element, { actions: [Pad] })
  })).pipe(Effect.provide(Layer.mergeAll(
    Asset.layer(),
    WebAudio.layer()
  )))
}
