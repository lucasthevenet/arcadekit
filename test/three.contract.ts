import { Three } from "@arcadekit/three"
import { Art, SprintLogic } from "./fixtures/assets/assets.ts"

Three.scene(SprintLogic).withAssets({ car: Three.gltf("car.glb"), png: Art.car }).make({
  size: [320, 180],
  view(h, model) {
    // @ts-expect-error a texture is not a parsed model
    h.model("wrong", h.assets.png)
    // @ts-expect-error world positions have three coordinates
    h.camera("wrong", { position: [0, 1] })
    // @ts-expect-error renderer-specific vocabulary
    h.sprite("wrong", h.assets.png)
    // @ts-expect-error the game says at which time of the clip it is
    h.model("wrong", h.assets.car, { clips: [{ name: "Drive" }] })
    return h.group("race", h.camera("eye"), h.model("car", h.assets.car, { position: [0, 0, -model.x] }))
  }
})
// @ts-expect-error manifests contain asset references
Three.scene(SprintLogic).withAssets({ Race: { car: Art.car } })
