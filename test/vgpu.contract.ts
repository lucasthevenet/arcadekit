import { type Effect, type Scope } from "effect"
import type { DrawOptions, ShaderSource } from "vgpu"
import { Vgpu } from "@arcadekit/vgpu"
import { Asset } from "arcadekit/assets"
import { BrowserHost, Renderer } from "arcadekit/browser"
import { Art, Circuit } from "../examples/assets.ts"
import { Race } from "../examples/race.ts"

declare const shader: ShaderSource
declare const options: DrawOptions
declare const canvas: HTMLCanvasElement
const screen = Vgpu.scene(Race).withAssets({ car: Art.car }).make({
  size: [320, 180],
  view(h, f) {
    // @ts-expect-error vgpu requires a prepared shader module
    h.effect("shader", "raw wgsl")
    // @ts-expect-error draw into the host's target
    h.draw("mesh", options, {}, { target: null })
    // @ts-expect-error a ref must be acquired before drawing
    h.sprite("car", Art.car, { x: 8, y: 8 })
    // @ts-expect-error only the declared images are available
    void f.assets.missing
    return [
      h.effect("sky", shader, { tick: f.tick }),
      h.draw("terrain", options, { scroll: f.model.distance }, { instances: 3 }),
      h.batch("cars", f.assets.car, 50, (out, i) => { out.x = f.lerp(m => m.distance) + i })
    ]
  }
})
// @ts-expect-error the scene requires props
BrowserHost.mountEffect(screen, {}, canvas)
// @ts-expect-error only registered panels may declare assets
Vgpu.game(Circuit).withAssets({ Race: Art })
const mount = BrowserHost.mountEffect(screen, { runId: "local" }, canvas)
type Check<T extends true> = T
type Equal<X, Y> = [X, Y] extends [Y, X] ? true : false
export type Checks = [
  Check<Equal<Effect.Services<typeof mount>, Scope.Scope | Asset.Store>>,
  Check<Equal<Effect.Error<typeof mount>, Renderer.Unavailable | BrowserHost.CanvasUnavailable | Asset.LoadError>>
]
