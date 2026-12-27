/** What the types refuse of nodes that draw themselves with PixiJS. Checking the types is the test. */
import { Effect, Layer } from "effect"
import { Node } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Pixi } from "@arcadekit/pixi"
import { Story } from "arcadekit/testing"
import { Asset } from "arcadekit/assets"
import { Art } from "../../arcadekit/test/fixtures/assets/assets.ts"

/** It says nothing of a renderer, so each of them can show it. */
class Plain extends Node.Service<Plain>()("Plain", {
  make: () => Draw2D.Circle.add("Dot", { x: 0, y: 0, radius: 1, fill: "red" })
}) {}
class Painted extends Node.Service<Painted>()("Painted", {
  make: Effect.fnUntraced(function*() {
    yield* Pixi.paint(h => h.circle("dot", { radius: h.alpha, fill: 0xff0000 }))
    yield* Pixi.paint(h => h.text("name", "Ada", { font: "bold 12px serif", anchor: "baseline", fill: "red" }))
    const car = yield* Node.load(Art.car)
    yield* Pixi.paint(Effect.fnUntraced(function*(h) {
      const image = yield* car
      // @ts-expect-error it may not have been loaded yet
      h.sprite("early", image)
      // @ts-expect-error a frame is a rectangle
      if (image) h.sprite("short", image, { frame: [0, 1] })
      return image ? h.container("track", h.sprite("car", image, { x: 8 })) : null
    }))
    const course = yield* Node.load(Art.course)
    // @ts-expect-error the course is data, not an image
    yield* Pixi.paint(h => Effect.map(course, course => course ? h.sprite("bad", course) : null))
    // @ts-expect-error a camera is a node of its own
    yield* Pixi.paint(h => h.camera("eye"))
    // @ts-expect-error a canvas shape is no shape of PixiJS
    yield* Pixi.paint(() => Canvas.draw.circle("dot", { x: 0, y: 0, radius: 1, fill: "red" }))
  })
}) {}
class Sketched extends Node.Service<Sketched>()("Sketched", {
  make: () => Canvas.paint(h => h.circle("dot", { x: 0, y: 0, radius: 1, fill: "red" }))
}) {}
const size = [320, 180] as const

export const pages = [
  Effect.runPromise(Effect.scoped(Effect.provide(Story.run(Browser.surface(Plain, { size })), Canvas.layer))),
  Effect.runPromise(Effect.scoped(Effect.provide(Story.run(Browser.surface(Plain, { size })), Pixi.layer))),
  Effect.runPromise(Effect.scoped(Effect.provide(Story.run(Browser.surface(Painted, { size })), Layer.merge(Pixi.configure({ antialias: true }).layer, Asset.layer())))),
  // @ts-expect-error a canvas cannot show what is painted with PixiJS
  Effect.runPromise(Effect.scoped(Effect.provide(Story.run(Browser.surface(Painted, { size })), Layer.merge(Canvas.layer, Asset.layer())))),
  // @ts-expect-error PixiJS cannot show what is painted on a canvas
  Effect.runPromise(Effect.scoped(Effect.provide(Story.run(Browser.surface(Sketched, { size })), Pixi.layer)))
]
