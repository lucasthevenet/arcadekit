import { Three } from "@arcadekit/three"
import { Effect, Layer } from "effect"
import { Art } from "../world/art.ts"
import { Lens, optics } from "../world/optics.ts"
import { drawingScale } from "../world/resolution.ts"

// The camera and renderer must use the same panel. Build them in the same
// scope as the art, so a new mount also gets its own quality controller.
export const graphics = Layer.unwrap(
  Effect.map(Art, ({ environment }) => {
    const lens = optics(!!environment)
    const renderer = Three.configure({
      shadows: true,
      ...(environment && { environment }),
      graph: lens.graph,
      beforeRender: lens.beforeRender,
      antialias: false,
      background: 0x0888a6,
      pixelRatio: 1,
      resolution() {
        const { innerWidth, innerHeight, devicePixelRatio } = window
        return drawingScale(innerWidth, innerHeight, devicePixelRatio, lens.quality.resolution())
      }
    })
    return Layer.merge(Layer.succeed(Lens, lens), renderer.layer)
  })
).pipe(Layer.provideMerge(Art.layer))
