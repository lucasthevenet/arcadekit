import { Effect, Fiber } from "effect"
import { Node, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Art, garageOf, type OnCourse, Pad, Sprint, SprintGame } from "./assets.ts"

/** The track. `Node.load` holds the lease of the car for as long as this node lives, and gives nothing until it is there. */
class SprintView extends Node.Service<SprintView>()("SprintView", {
  make: Effect.fnUntraced(function*({ course: { finish, name }, x }: Node.Observed<typeof Sprint>) {
    const car = yield* Node.load(Art.car)
    yield* Draw2D.Rect.add("Sky", { x: 0, y: 0, width: 480, height: 160, fill: "#102940" })
    yield* Draw2D.Text.add("Name", { x: 16, y: 31, font: "bold 20px sans-serif", fill: "#fff7df", value: name })
    yield* Draw2D.Rect.add("Track", { x: 0, y: 54, width: 480, height: 60, fill: "#294567" })
    yield* Draw2D.Rect.add("Line", { x: finish, y: 54, width: 5, height: 60, fill: "#68ebe2" })
    yield* Draw2D.Image.add("Car", { image: car, x: Node.between(x), y: 68, width: 48, height: 32 })
    yield* Draw2D.Text.add("Status", {
      x: 16, y: 141, font: "16px sans-serif", fill: "#68ebe2",
      value: Effect.map(x, x => x === finish ? "Finished! Press Space to race again" : "Go!")
    })
  })
}) {}

class Run extends Node.Service<Run>()("Run", {
  make: Effect.fnUntraced(function*({ course }: OnCourse) {
    const match = yield* Session.add("Match", Session.local(SprintGame, { props: { course } }))
    yield* Node.follow(Sprint, SprintView, { in: match })
    // It asks for the same car as the picture does, so both share one lease.
    const car = yield* Node.load(Art.car)
    return { ready: Effect.map(car, car => car !== undefined) }
  })
}) {}
const Garage = garageOf(Run)

/** Nothing is drawn before the car is there, so the picture never shows a track without it. */
const track = Browser.surface(Run, {
  size: [480, 160], until: run => run.ready, label: "Coral Loop. Press Space to send the car back to the start."
})
const RunView = Browser.node(Run, h => h.div(h.viewport(track)))

/** The root. There is no sprint to show until the garage has the course. */
export const screen = Browser.node(Garage, Effect.fnUntraced(function*(h, { ready }) {
  return h.main((yield* ready) ? h.nodes(RunView) : h.p.attrs({ id: "loading" }).children("Loading the course…"))
}))

/** Mount on localhost or HTTPS so Web Crypto can verify the course. */
export const play = (element: HTMLElement) =>
  Browser.run(screen, element, { actions: [Pad] }).pipe(Effect.provide([Asset.layer(), Canvas.layer]))

/** Interrupting the host on `pagehide` ends every node, which gives every lease back. */
export const mount = (element: HTMLElement) => {
  const fiber = Effect.runFork(Effect.scoped(play(element)))
  window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
  return fiber
}
