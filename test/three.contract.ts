import { Effect } from "effect"
import type { Asset } from "arcadekit/assets"
import type { Browser } from "arcadekit/browser"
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

/** What a view in a group or in a layer needs reaches the view with the canvas, however deep it is. */
const size = [320, 180] as const
const car = Three.node(Sprint, { assets: { car: Three.gltf("car.glb") } }, h => h.model("car", h.assets.car))
const ball = Three.node(Sprint, h => h.sphere("ball"))
const grouped = Three.node(Sprint, { size }, h => h.group("race", { position: [0, 1, 0] }, h.group("cars", ...h.nodes(car))))
const layered = Three.node(Sprint, { size }, Effect.fnUntraced(function*(h) {
  return [h.camera("eye"), ...h.nodes(ball), h.layer("mirror", h.camera("back"), ...h.nodes(ball, car))]
}))
const free = Three.node(Sprint, { size }, h => [h.camera("eye"), h.layer("mirror", h.camera("back"), ...h.nodes(ball))])
export const needs: Asset.Store extends Browser.Needs<typeof grouped> ? true : false = true
export const layerNeeds: Asset.Store extends Browser.Needs<typeof layered> ? true : false = true
export const needsNothing: Asset.Store extends Browser.Needs<typeof free> ? true : false = false
