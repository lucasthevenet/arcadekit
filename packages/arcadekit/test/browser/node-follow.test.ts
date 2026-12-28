/** Nodes that follow a game and draw themselves, on a real canvas. */
import { expect, it, vi } from "@effect/vitest"
import { Effect } from "effect"
import { Node, Node2D, Session } from "arcadekit"
import { Animation } from "arcadekit/animation"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { drawnBy, shown, tiles } from "../draw2d-scenes.ts"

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
    const match = yield* Session.add("Match", Node.simulation(Bay))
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

it.live("gives a frame the seconds of its node, and none while that stands still", () => Effect.gen(function*() {
  const seen: Record<string, number[]> = { full: [], half: [], still: [] }
  class Sparks extends Node.Service<Sparks>()("Sparks", {
    make: ({ of }: { readonly of: string }) => Node.frame(seconds => Effect.sync(() => void seen[of]!.push(seconds)))
  }) {}
  class Sky extends Node.Service<Sky>()("Sky", {
    make: Effect.gen(function*() {
      yield* Sparks.add("Full", { of: "full" })
      yield* Node.box("Slow", Node.timeScale(0.5), Sparks.add("Half", { of: "half" }))
      yield* Node.box("Stopped", Node.timeScale(0), Sparks.add("Still", { of: "still" }))
    })
  }) {}
  const surface = Browser.surface(Sky, { size: [10, 10] }), element = document.body.appendChild(document.createElement("div"))
  yield* Effect.addFinalizer(() => Effect.sync(() => element.remove()))
  yield* Effect.forkScoped(Effect.provide(Browser.run(Browser.node(Sky, h => h.main(h.viewport(surface, { label: "Sky" }))), element), Canvas.layer))
  yield* Effect.promise(() => vi.waitFor(() => expect(seen.full!.filter(seconds => seconds > 0).length).toBeGreaterThan(5), { timeout: 5000 }))
  const { full, half, still } = seen
  expect(half).toEqual(full!.slice(0, half!.length).map(seconds => seconds * 0.5))
  // Nothing goes by before the first tick has asked how fast it goes.
  expect(still!.every(seconds => seconds === 0)).toBe(true)
  expect(still!.length).toBeLessThan(full!.length)
}).pipe(Effect.scoped))

const black = [0, 0, 0], white = [255, 255, 255], red = [255, 0, 0], lime = [0, 255, 0], blue = [0, 0, 255]

it.live("rounds a rectangle, draws a line inside its edge, and ends the fill where that begins", () => Effect.gen(function*() {
  class Card extends Node.Service<Card>()("Card", {
    make: Effect.fnUntraced(function*() {
      yield* Draw2D.Rect.add("Behind", { x: 0, y: 80, width: 200, height: 40, fill: "white" })
      yield* Draw2D.Rect.add("Card", { x: 20, y: 20, width: 80, height: 60, fill: "red", radius: 20, stroke: { color: "lime", width: 6 } })
      yield* Draw2D.Rect.add("Sharp", { x: 160, y: 80, width: -40, height: -60, fill: "red", stroke: { color: "blue", width: 4 } })
      yield* Draw2D.Rect.add("Glass", { x: 20, y: 90, width: 80, height: 20, fill: "red", opacity: 0.5, stroke: { color: "blue", width: 4 } })
    })
  }) {}
  const { at } = yield* shown(Card, Canvas.layer)
  // The corner, the line at the edge, the line at the corner, and the fill.
  expect([at(22, 22), at(60, 22), at(60, 25), at(28, 28), at(60, 27), at(34, 34)]).toEqual([black, lime, lime, lime, red, red])
  expect([at(120, 20), at(123, 23), at(124, 24), at(119, 30)]).toEqual([blue, blue, red, black])
  // Half of a line over white, with nothing of the fill in it.
  const near = ([r, g, b]: readonly number[]) => [r, g, b].map(n => expect.closeTo(n!, -0.5))
  expect([at(60, 91), at(60, 100)]).toEqual([near([127, 127, 255]), near([255, 127, 127])])
}))

it.live("shows what lies in a box, and in every box around that", () => Effect.gen(function*() {
  class Cut extends Node.Service<Cut>()("Cut", {
    make: () => drawnBy((draw, key) => {
      const all = draw.rect("all", { x: 0, y: 0, width: 200, height: 160, fill: "white" })
      return [draw.clip(key, { x: 20, y: 20, width: 60, height: 60 }, [
        draw.clip("inner", { x: 60, y: 60, width: 60, height: 60 }, [all]), draw.rect("after", { x: 0, y: 0, width: 30, height: 30, fill: "red" })
      ]), draw.rect("free", { x: 100, y: 100, width: 9, height: 9, fill: "red" })]
    })
  }) {}
  const { at } = yield* shown(Cut, Canvas.layer)
  expect([at(70, 70), at(50, 50), at(90, 90), at(25, 25), at(10, 10), at(104, 104)]).toEqual([white, black, black, red, black, red])
}))

it.live("an animated sprite shows the cell of its clip, and both cells in the middle of a fade", () => Effect.gen(function*() {
  const Lamp = Animation.sprites({
    sheet: Animation.sheet({ width: 8, height: 8, columns: 2, rows: 2 }), initial: "Off",
    clips: { Off: { frames: [0] }, On: { frames: [2], blend: 2 } }
  })
  const half = Lamp.step(Lamp.play(Lamp.initial, "On")).state, on = Lamp.step(half).state
  class Lamps extends Node.Service<Lamps>()("Lamps", {
    make: () => Effect.forEach([Lamp.initial, half, on], (state, i) =>
      Draw2D.AnimatedSprite.add(`Lamp${i}`, { image: tiles(), pose: Lamp.pose(state), x: 50 * i, y: 0, width: 40, height: 40 }),
    { discard: true })
  }) {}
  const { at } = yield* shown(Lamps, Canvas.layer)
  expect(at(20, 20)).toEqual([255, 0, 0])
  expect(at(120, 20)).toEqual([0, 0, 255])
  // Over black, the new one has half of the light, and the old one half of what shines through it.
  const [red, green, blue] = at(70, 20)
  expect(red).toBeCloseTo(64, -1)
  expect(green).toBe(0)
  expect(blue).toBeCloseTo(128, -1)
}).pipe(Effect.scoped))
