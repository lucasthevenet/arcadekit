import { Effect } from "effect"
import { Three } from "@arcadekit/three"
import { Art, Sprint } from "./fixtures/assets/assets.ts"

Three.node(Sprint, { size: [320, 180], assets: { car: Three.gltf("car.glb"), png: Art.car } }, Effect.fnUntraced(function*(h, sprint) {
  // @ts-expect-error a texture is not a parsed model
  h.model("wrong", h.assets.png)
  // @ts-expect-error world positions have three coordinates
  h.camera("wrong", { position: [0, 1] })
  // @ts-expect-error renderer-specific vocabulary
  h.sprite("wrong", h.assets.png)
  // @ts-expect-error the game says at which time of the clip it is
  h.model("wrong", h.assets.car, { clips: [{ name: "Drive" }] })
  return h.group("race", h.camera("eye"), h.model("car", h.assets.car, { position: [0, 0, -(yield* sprint.x)] }))
}))
// @ts-expect-error manifests contain asset references
Three.node(Sprint, { size: [320, 180], assets: { Race: { car: Art.car } } }, () => [])
