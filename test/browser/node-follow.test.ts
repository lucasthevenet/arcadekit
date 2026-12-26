/** Nodes that follow a game and draw themselves, on a real canvas. */
import { expect, it, vi } from "@effect/vitest"
import { Effect } from "effect"
import { Node, Node2D, Session } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"

class Buoy extends Node.Service<Buoy>()("Buoy", {
  make: Effect.fnUntraced(function*() {
    const lit = yield* Node.state(false)
    yield* Node2D.place({ x: 0, y: 0, angle: Math.PI / 2 })
    yield* Node.after("300 millis", lit.set(true))
    yield* Node.after("1 second", Node.free)
    return { color: Effect.map(lit.get, lit => lit ? "rgb(0, 255, 0)" : "rgb(255, 0, 0)") }
  })
}) {}
class Bay extends Node.Service<Bay>()("Bay", {
  make: Effect.fnUntraced(function*() {
    const buoys = yield* Node.group("Buoys", Buoy)
    yield* buoys.spawn()
  })
}) {}

let frames = 0
class BuoyView extends Node.Service<BuoyView>()("BuoyView", {
  make: Effect.fnUntraced(function*(buoy: Node.Observed<typeof Buoy>) {
    yield* Node.frame(() => Effect.sync(() => void frames++))
    yield* Canvas.paint(h => h.rect("under", { x: -10, y: -10, width: 20, height: 20, fill: "blue" }))
    // It is turned with the buoy, so what is right of its middle is below it on the screen.
    yield* Draw2D.Rect.add("Lamp", { x: 2, y: -3, width: 6, height: 6, fill: buoy.color })
  })
}) {}
class Page extends Node.Service<Page>()("Page", {
  make: Effect.fnUntraced(function*() {
    const match = yield* Session.add("Match", Session.local(Node.simulation(Bay)))
    yield* Node.follow(Buoy, BuoyView, { in: match })
    yield* Draw2D.Camera.add("Camera", { zoom: 2 })
  })
}) {}
const Water = Browser.surface(Page, { size: [100, 100] })
const PageView = Browser.node(Page, h => h.main(h.viewport(Water, { label: "Water" })))

it.live("draws what follows the game on a canvas, frame by frame", () => Effect.gen(function*() {
  const element = document.body.appendChild(document.createElement("div"))
  yield* Effect.addFinalizer(() => Effect.sync(() => element.remove()))
  frames = 0
  yield* Effect.forkScoped(Effect.provide(Browser.run(PageView, element), Canvas.layer))
  const pixel = (x: number, y: number) => {
    const canvas = element.querySelector("canvas")!
    return [...canvas.getContext("2d")!.getImageData(x, y, 1, 1).data]
  }
  const until = (check: () => void) => Effect.promise(() => vi.waitFor(check, { timeout: 5000, interval: 5 }))
  // The camera looks at the middle of the page's world, twice as large.
  yield* until(() => expect(pixel(50, 60)).toEqual([255, 0, 0, 255]))
  expect(pixel(50, 40)).toEqual([0, 0, 255, 255])
  expect(pixel(50, 75)).toEqual([0, 0, 0, 0])
  yield* until(() => expect(pixel(50, 60)).toEqual([0, 255, 0, 255]))
  expect(frames).toBeGreaterThan(5)
  yield* until(() => expect(pixel(50, 60)).toEqual([0, 0, 0, 0]))
}).pipe(Effect.scoped))
