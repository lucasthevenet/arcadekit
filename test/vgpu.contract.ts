import type { DrawOptions, ShaderSource } from "vgpu"
import { Vgpu } from "@arcadekit/vgpu"
import { Art, SprintLogic } from "../examples/assets/assets.ts"

declare const shader: ShaderSource
declare const options: DrawOptions
Vgpu.scene(SprintLogic).withAssets({ car: Art.car }).make({
  size: [320, 180],
  view(h, model) {
    // @ts-expect-error vgpu requires a prepared shader module
    h.effect("shader", "raw wgsl")
    // @ts-expect-error draw into the host's target
    h.draw("mesh", options, {}, { target: null })
    // @ts-expect-error a ref must be acquired before drawing
    h.sprite("car", Art.car, { x: 8, y: 8 })
    // @ts-expect-error only the declared images are available
    void h.assets.missing
    return [
      h.effect("sky", shader, { tick: h.tick }),
      h.draw("terrain", options, { scroll: model.x }, { instances: 3 }),
      h.batch("cars", h.assets.car, 50, (out, i) => { out.x = h.lerp(m => m.x) + i })
    ]
  }
})
// @ts-expect-error manifests contain asset references
Vgpu.scene(SprintLogic).withAssets({ Race: Art })
