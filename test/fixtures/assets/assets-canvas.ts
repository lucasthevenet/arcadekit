import { Effect, Fiber } from "effect"
import { Asset } from "arcadekit/assets"
import { Canvas, Browser } from "arcadekit/browser"
import { Art, Garage, Pad, Run, Sprint } from "./assets.ts"

/**
 * The track. `assets` names the manifest this view draws with, and `h.assets` holds its loaded values.
 *
 * The surface acquires that manifest before the first draw, so it never shows a frame without its car.
 */
export const track = Canvas.node(Sprint, { size: [480, 160], assets: { car: Art.car } }, Effect.fnUntraced(function*(h, sprint) {
  const { finish, name } = sprint.course
  const done = (yield* sprint.x) === finish
  return [
    h.rect("sky", { x: 0, y: 0, width: 480, height: 160, fill: "#102940" }),
    h.text("name", { x: 16, y: 31, font: "bold 20px sans-serif", fill: "#fff7df", value: name }),
    h.rect("track", { x: 0, y: 54, width: 480, height: 60, fill: "#294567" }),
    h.rect("line", { x: finish, y: 54, width: 5, height: 60, fill: "#68ebe2" }),
    h.image("car", { image: h.assets.car, x: h.lerp(sprint => sprint.x), y: 68, width: 48, height: 32 }),
    h.text("status", { x: 16, y: 141, font: "16px sans-serif", fill: "#68ebe2",
      value: done ? "Finished! Press Space to race again" : "Go!" })
  ]
}))

/** The page around the track. */
const RunView = Browser.node(Run, (h, { match }) =>
  h.div(h.session(match, track, { label: "Coral Loop. Press Space to send the car back to the start." })))

/** The root. There is no sprint to show until the garage has the course. */
export const screen = Browser.node(Garage, Effect.fnUntraced(function*(h, { ready }) {
  return h.main((yield* ready) ? h.nodes(RunView) : h.p.attrs({ id: "loading" }).children("Loading the course…"))
}))

/** Mount on localhost or HTTPS so Web Crypto can verify the course. */
export const play = (element: HTMLElement) =>
  Browser.run(screen, element, { actions: [Pad] }).pipe(Effect.provide(Asset.layer()))

/** Interrupting the host on `pagehide` closes the surface, which gives every lease back. */
export const mount = (element: HTMLElement) => {
  const fiber = Effect.runFork(Effect.scoped(play(element)))
  window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
  return fiber
}
