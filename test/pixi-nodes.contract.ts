/** What the types refuse of nodes that draw themselves with PixiJS. Checking the types is the test. */
import { Effect } from "effect"
import { Node } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Pixi } from "@arcadekit/pixi"
import { Story } from "arcadekit/testing"

/** It says nothing of a renderer, so each of them can show it. */
class Plain extends Node.Service<Plain>()("Plain", {
  make: () => Draw2D.Circle.add("Dot", { x: 0, y: 0, radius: 1, fill: "red" })
}) {}
class Painted extends Node.Service<Painted>()("Painted", {
  make: Effect.fnUntraced(function*() {
    yield* Pixi.paint(h => h.circle("dot", { radius: h.alpha, fill: 0xff0000 }))
    yield* Pixi.paint(h => h.text("name", "Ada", { font: "bold 12px serif", anchor: "baseline", fill: "red" }))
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
  Effect.runPromise(Effect.scoped(Effect.provide(Story.run(Browser.surface(Painted, { size })), Pixi.configure({ antialias: true }).layer))),
  // @ts-expect-error a canvas cannot show what is painted with PixiJS
  Effect.runPromise(Effect.scoped(Effect.provide(Story.run(Browser.surface(Painted, { size })), Canvas.layer))),
  // @ts-expect-error PixiJS cannot show what is painted on a canvas
  Effect.runPromise(Effect.scoped(Effect.provide(Story.run(Browser.surface(Sketched, { size })), Pixi.layer)))
]
