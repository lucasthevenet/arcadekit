import { Effect } from "effect"
import { Pixi } from "@arcadekit/pixi"
import { Art, Sprint } from "./fixtures/assets/assets.ts"

Pixi.node(Sprint, { size: [320, 180] }, Effect.fnUntraced(function*(h, sprint) {
  // @ts-expect-error undeclared assets
  void h.assets
  return h.circle("dot", { x: yield* sprint.x, radius: 8, fill: 0xaa4400 })
}))

Pixi.node(Sprint, { size: [320, 180], assets: Art }, h => {
  // @ts-expect-error the course is data, not an image
  h.sprite("bad", h.assets.course)
  // @ts-expect-error renderer-specific vocabulary
  h.camera("wrong")
  // @ts-expect-error a frame is a rectangle
  h.sprite("short", h.assets.car, { frame: [0, 1] })
  return h.container("track", h.sprite("car", h.assets.car, { x: h.lerp(sprint => sprint.x) }))
})
