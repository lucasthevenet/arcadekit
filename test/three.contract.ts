import { type Effect, type Scope } from "effect"
import { Asset } from "arcadekit/assets"
import { BrowserHost, Renderer } from "arcadekit/browser"
import { Three } from "@arcadekit/three"
import { Art, Circuit, Sprint } from "../examples/assets/assets.ts"
import { Race } from "../examples/race/race.ts"

const view = Three.scene(Race).withAssets({ car: Three.gltf("car.glb"), png: Art.car }).make({
  size: [320, 180],
  view(h, model) {
    // @ts-expect-error a texture is not a parsed model
    h.model("wrong", h.assets.png)
    // @ts-expect-error world positions have three coordinates
    h.camera("wrong", { position: [0, 1] })
    // @ts-expect-error renderer-specific vocabulary
    h.sprite("wrong", h.assets.png)
    return h.group("race", h.camera("eye"), h.model("car", h.assets.car, { position: [0, 0, -model.distance] }))
  }
})
declare const canvas: HTMLCanvasElement
// @ts-expect-error race requires a runId
BrowserHost.mountEffect(view, {}, canvas)
// @ts-expect-error a prepared scene needs an initial fixture
Three.scene(Sprint).make({ size: [1, 1], view: () => [] })
// @ts-expect-error manifests contain asset references
Three.scene(Circuit).withAssets({ Race: { car: Art.car } })

const mount = BrowserHost.mountEffect(view, { runId: "local" }, canvas)
type Check<T extends true> = T
type Equal<X, Y> = [X, Y] extends [Y, X] ? true : false
export type Checks = [
  Check<Equal<Effect.Services<typeof mount>, Scope.Scope | Asset.Store>>,
  Check<Equal<Effect.Error<typeof mount>, Renderer.Unavailable | BrowserHost.CanvasUnavailable | Asset.LoadError>>
]
