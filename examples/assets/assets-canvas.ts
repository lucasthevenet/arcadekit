import { Effect, Fiber, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Actions } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Canvas, Screen } from "arcadekit/browser"
import { Art, GarageLogic, Pad, SprintLogic } from "./assets.ts"

/**
 * The track. `withAssets` names the manifest this panel draws with, and `h.assets` holds its loaded values.
 *
 * The surface acquires that manifest before the first draw, so the panel never shows a frame without its car.
 */
export const track = Canvas.scene(SprintLogic).withAssets({ car: Art.car }).make({
  size: [480, 160],
  view(h, model) {
    const { finish, name } = h.props.course
    const done = model.x === finish
    return [
      h.rect("sky", { x: 0, y: 0, width: 480, height: 160, fill: "#102940" }),
      h.text("name", { x: 16, y: 31, font: "bold 20px sans-serif", fill: "#fff7df", value: name }),
      h.rect("track", { x: 0, y: 54, width: 480, height: 60, fill: "#294567" }),
      h.rect("line", { x: finish, y: 54, width: 5, height: 60, fill: "#68ebe2" }),
      h.image("car", { image: h.assets.car, x: h.lerp(m => m.x), y: 68, width: 48, height: 32 }),
      h.text("status", { x: 16, y: 141, font: "16px sans-serif", fill: "#68ebe2",
        value: done ? "Finished! Press Space to race again" : "Go!" })
    ]
  }
})

/** The page around the track. The canvas and this HTML are two views of one scene. */
export const sprint = Screen.scene(SprintLogic).make({
  view: h => h.div(h.viewport(track, { label: "Coral Loop. Press Space to send the car back to the start." }))
})

/** The root. It shows nothing until the garage has the course, because the sprint has no props before then. */
export const screen = Screen.scene(GarageLogic).make({
  view: (h, model) => h.main(
    model.course === undefined
      ? h.p.attrs({ id: "loading" }).children("Loading the course…")
      : h.children.sprint(sprint)
  )
})

// Coral Loop has no rebinding screen, so its bindings live for the page.
const bindings = Layer.provide(Actions.layerBindings({ key: "assets" }), KeyValueStore.layerMemory)

/** Mount on localhost or HTTPS so Web Crypto can verify the course. */
export const play = (element: HTMLElement) =>
  Screen.run(screen, element, { actions: [Pad] }).pipe(Effect.provide(bindings), Effect.provide(Asset.layer()))

/** Interrupting the host on `pagehide` closes the surface, which gives every lease back. */
export const mount = (element: HTMLElement) => {
  const fiber = Effect.runFork(Effect.scoped(play(element)))
  window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
  return fiber
}
