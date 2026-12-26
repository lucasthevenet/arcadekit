import { Quality } from "arcadekit/quality"
import { Context, Effect, Layer } from "effect"
import * as T from "three"
import { scenery } from "./canyon.ts"
import { air, fragments, sparks } from "./effects.ts"
import { flyover } from "./flyover.ts"
import { canyonLight, groundLight } from "./lighting.ts"
import { ship } from "./ship.ts"
import { sky } from "./sky.ts"
import { track } from "./track.ts"

// The first one is the pilot's.
const palette = [0xd6ff12, 0xf83612, 0x09a6fc, 0xffad14, 0x9b57fa, 0xff375a]

// The geometry, textures and materials of the canyon. The program makes them
// once and disposes of them at its end, so races and restarts share them.
export class Art extends Context.Service<Art>()("ion-rush/Art", {
  make: Effect.acquireRelease(
    Effect.map(Quality.probe, ({ floatTargets, webgpu }) => ({
      ...scenery(),
      track: track(),
      sky: sky(webgpu),
      flyover: flyover(),
      // Three needs a floating-point framebuffer to prefilter the panorama.
      environment: floatTargets ? canyonLight() : undefined,
      shadow: groundLight(),
      sparks: sparks(),
      fragments: fragments(),
      air: air(),
      ships: palette.map((color, i) => ship(color, i === 0))
    })),
    ({ ships, track, batches, environment, sky, flyover, ...single }) =>
      Effect.sync(() => {
        environment?.dispose()
        sky.dispose()
        flyover.dispose()
        const resources = new Set<T.BufferGeometry | T.Material | T.Texture>()
        for (const part of [
          ...Object.values(single),
          ...track,
          ...batches,
          ...ships.flatMap(ship => Object.values(ship))
        ]) {
          resources.add(part.geometry)
          resources.add(part.material)
          // The same texture can provide both colour and relief, or the
          // roughness and metalness of a ship's panels.
          for (const value of Object.values(part.material)) {
            if (value instanceof T.Texture) resources.add(value)
          }
        }
        for (const resource of resources) resource.dispose()
      })
  )
}) {
  static readonly layer = Layer.effect(Art, Art.make)
}
