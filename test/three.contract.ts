import { Three } from "@arcadekit/three"
import { Art, SprintLogic } from "../examples/assets/assets.ts"

Three.scene(SprintLogic).withAssets({ car: Three.gltf("car.glb"), png: Art.car }).make({
  size: [320, 180],
  view(h, model) {
    // @ts-expect-error a texture is not a parsed model
    h.model("wrong", h.assets.png)
    // @ts-expect-error world positions have three coordinates
    h.camera("wrong", { position: [0, 1] })
    // @ts-expect-error renderer-specific vocabulary
    h.sprite("wrong", h.assets.png)
    return h.group("race", h.camera("eye"), h.model("car", h.assets.car, { position: [0, 0, -model.x] }))
  }
})
// @ts-expect-error manifests contain asset references
Three.scene(SprintLogic).withAssets({ Race: { car: Art.car } })
