/** What a camera costs a page: in each tick, in each picture, and for each question that a game asks it. */
import assert from "node:assert/strict"
import { performance } from "node:perf_hooks"
import { Effect } from "effect"
import { Input, Node, Node2D } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Bounds2, Vec2 } from "arcadekit/math"
import { Story } from "arcadekit/testing"

const size = [960, 480] as const, ticks = 20_000, questions = 200_000
const limits = Bounds2.make(Vec2.zero, Vec2.make(1920, 960))
let camera: typeof Draw2D.Camera.Service | undefined
class Page extends Node.Service<Page>()("Page", {
  make: Effect.fnUntraced(function*({ film }: { readonly film: boolean }) {
    const at = yield* Node2D.place({ x: 0, y: 0 })
    yield* Node.process(at.update(({ x, y, ...pose }) => ({ ...pose, x: (x + 7) % 1800, y: (y + 3) % 900 })))
    yield* Draw2D.Circle.add("Dot", { x: 0, y: 0, radius: 9, fill: "red" })
    if (film) camera = yield* Draw2D.Camera.add("Camera", { zoom: 1.5, limits, smoothing: "110 millis", drag: 0.2 })
  })
}) {}
const View = Browser.surface(Page, { size })

const measure = (film: boolean) => Effect.gen(function*() {
  const story = yield* Story.run(View, { props: { film } }), took = { tick: 0, draw: 0 }
  story.paint(View)
  for (let i = 0; i < ticks; i++) {
    let start = performance.now()
    yield* story.tick()
    took.tick += performance.now() - start
    start = performance.now()
    story.paint(View, { alpha: 0.5 })
    took.draw += performance.now() - start
  }
  return { tick: took.tick / ticks * 1000, draw: took.draw / ticks * 1000 }
})
await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  yield* measure(false)
  const without = yield* measure(false), filmed = yield* measure(true)
  const start = performance.now()
  let miss = 0
  for (let i = 0; i < questions; i++) {
    const at = Vec2.make(i % 1800, i % 900)
    miss = Math.max(miss, Vec2.distance(yield* camera!.screenToWorld(yield* camera!.worldToScreen(at)), at))
  }
  assert.ok(miss < 1e-8)
  console.log("microseconds", {
    tick: filmed.tick - without.tick, picture: filmed.draw - without.draw, "point to the surface and back": (performance.now() - start) / questions * 1000
  })
})).pipe(Effect.provide([Canvas.layer, Input.layer()])) as Effect.Effect<void>)
