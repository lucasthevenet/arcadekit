import { Input } from "arcadekit"
import { Pixi } from "@arcadekit/pixi"
import { Art, Circuit } from "../examples/assets.ts"
import { Rink } from "../examples/rink.ts"

Pixi.scene(Rink).make({
  size: [320, 180],
  // @ts-expect-error an axis needs a key pair
  bindings: { steer: Input.key("ArrowLeft") },
  view(h, f) {
    // @ts-expect-error undeclared assets
    void f.assets
    return h.circle("dot", { x: f.model.x, radius: 8, fill: 0xaa4400 })
  }
})

Pixi.game(Circuit).withAssets({ Sprint: Art }).make({
  size: [320, 180],
  views: { Sprint: { view(h, f) {
    // @ts-expect-error prepared course data is not an image
    h.sprite("bad", f.assets.course)
    // @ts-expect-error renderer-specific vocabulary
    h.camera("wrong")
    // @ts-expect-error a frame is a rectangle
    h.sprite("short", f.assets.car, { frame: [0, 1] })
    return h.container("track", h.sprite("car", f.assets.car, { x: f.lerp(m => m.x) }))
  } } }
})
