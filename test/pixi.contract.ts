import { Pixi } from "@arcadekit/pixi"
import { Art, SprintLogic } from "../examples/assets/assets.ts"

Pixi.scene(SprintLogic).make({
  size: [320, 180],
  view(h, model) {
    // @ts-expect-error undeclared assets
    void h.assets
    return h.circle("dot", { x: model.x, radius: 8, fill: 0xaa4400 })
  }
})

Pixi.scene(SprintLogic).withAssets(Art).make({
  size: [320, 180],
  view(h) {
    // @ts-expect-error the course is data, not an image
    h.sprite("bad", h.assets.course)
    // @ts-expect-error renderer-specific vocabulary
    h.camera("wrong")
    // @ts-expect-error a frame is a rectangle
    h.sprite("short", h.assets.car, { frame: [0, 1] })
    return h.container("track", h.sprite("car", h.assets.car, { x: h.lerp(m => m.x) }))
  }
})
