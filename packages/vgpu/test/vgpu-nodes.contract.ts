/** What the types refuse of nodes that draw themselves with vgpu. Checking the types is the test. */
import { Effect } from "effect"
import type { ShaderSource } from "vgpu"
import { Node } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Vgpu } from "@arcadekit/vgpu"
import { Story } from "arcadekit/testing"

declare const shader: ShaderSource

/** It says nothing of a renderer, so each of them can show it. */
class Plain extends Node.Service<Plain>()("Plain", {
  make: () => Draw2D.Circle.add("Dot", { x: 0, y: 0, radius: 1, fill: "red" })
}) {}
class Painted extends Node.Service<Painted>()("Painted", {
  make: Effect.fnUntraced(function*() {
    yield* Vgpu.paint(h => [
      h.circle("dot", { x: 0, y: 0, radius: h.alpha, fill: 0xff0000 }),
      h.effect("sky", shader, (_, at) => ({ at: [at.x, at.y, at.angle, at.scale] }))
    ])
    // @ts-expect-error a camera is a node of its own
    yield* Vgpu.paint(h => h.camera("eye"))
    // @ts-expect-error a canvas shape is no shape of vgpu
    yield* Vgpu.paint(() => Canvas.draw.circle("dot", { x: 0, y: 0, radius: 1, fill: "red" }))
  })
}) {}
class Sketched extends Node.Service<Sketched>()("Sketched", {
  make: () => Canvas.paint(h => h.circle("dot", { x: 0, y: 0, radius: 1, fill: "red" }))
}) {}
const size = [320, 180] as const

export const pages = [
  Effect.runPromise(Effect.scoped(Effect.provide(Story.run(Browser.surface(Plain, { size })), Vgpu.layer))),
  Effect.runPromise(Effect.scoped(Effect.provide(Story.run(Browser.surface(Painted, { size })), Vgpu.configure({ antialias: true }).layer))),
  // @ts-expect-error a canvas cannot show what is painted with vgpu
  Effect.runPromise(Effect.scoped(Effect.provide(Story.run(Browser.surface(Painted, { size })), Canvas.layer))),
  // @ts-expect-error vgpu cannot show what is painted on a canvas
  Effect.runPromise(Effect.scoped(Effect.provide(Story.run(Browser.surface(Sketched, { size })), Vgpu.layer)))
]
