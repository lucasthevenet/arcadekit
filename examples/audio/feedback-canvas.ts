/** The views of Wind Sprint: the track on a canvas, and the HTML page that reads the same scenes around it. */
import { Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Actions } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Canvas, Screen, WebAudio } from "arcadekit/browser"
import { Boost, PracticeLogic, Restart, SprintLogic } from "./cues.ts"

/** The keys the page offers. A click on the button sends the same message the key press does. */
export const Pad = Actions.actions("sprint", {
  boost: Actions.button([Actions.key("Space"), Actions.press()]),
  restart: Actions.button([Actions.key("KeyR")])
})

export const TrackView = Canvas.scene(SprintLogic).make({
  size: [480, 96],
  view: h => [
    h.rect("surface", { x: 0, y: 0, width: 480, height: 96, fill: "#102a43" }),
    h.rect("track", { x: 24, y: 68, width: 432, height: 4, fill: "#527692" }),
    h.rect("finish", { x: 454, y: 56, width: 4, height: 28, fill: "#ffd16b" }),
    h.text("title", { x: 24, y: 35, font: "bold 21px system-ui", fill: "#fff", value: "Wind Sprint" }),
    h.circle("runner", { x: 24 + h.lerp(m => m.distance) * 4.32, y: 70, radius: 9, fill: "#7cedcf" })
  ]
})

/** The HUD is HTML over the same scene the canvas draws, so it reads the model without a bridge. */
export const SprintHud = Screen.scene(SprintLogic).make({
  view: (h, model) => h.div.attrs({ class: "hud" }).children(
    h.viewport(TrackView, { label: "Wind Sprint. Space or a tap boosts, R starts again." }),
    h.span.attrs({ role: "status", id: "charges" }).children(
      model.finished ? "Finished!" : model.charges === 1 ? "1 boost left" : `${model.charges} boosts left`
    ),
    h.button.attrs({ type: "button", id: "boost" }).disabled(model.finished || model.charges === 0)
      .on("click", new Boost()).children("Boost")
  )
})

export const PracticeView = Screen.scene(PracticeLogic).make({
  view: h => h.main.attrs({ class: "sprint" }).children(
    h.children.sprint(SprintHud),
    h.p("Focus the track · Space to boost · R to restart"),
    h.button.attrs({ type: "button", id: "restart" }).on("click", new Restart()).children("Run again")
  )
})

/**
 * The browser entry: one element holds the whole tree, because the HUD is part of the view and not a second mount.
 *
 * The device is unlocked by the player's first gesture and suspended while the page is hidden.
 */
export function play(element: HTMLElement) {
  return Effect.scoped(Effect.gen(function*() {
    yield* WebAudio.unlockOn(element.ownerDocument)
    yield* WebAudio.pauseWhileHidden(element.ownerDocument)
    yield* Screen.run(PracticeView, element, { actions: [Pad] })
  })).pipe(Effect.provide(Layer.mergeAll(
    Asset.layer(),
    WebAudio.layer(),
    Layer.provide(Actions.layerBindings({ key: "sprint" }), KeyValueStore.layerMemory)
  )))
}
