import { Context, Effect, Layer } from "effect"
import * as T from "three"
import { scenery, sky } from "./canyon.ts"
import { air, sparks } from "./effects.ts"
import { shadow, ship } from "./ship.ts"
import { track } from "./track.ts"

// The first one is the pilot's.
const palette = [0xd6ff12, 0xf83612, 0x09a6fc, 0xffad14, 0x9b57fa, 0xff375a]

// The geometry, textures and materials of the canyon. The program makes them
// once and disposes of them at its end, so races and restarts share them.
export class Art extends Context.Service<Art>()("ion-rush/Art", {
  make: Effect.acquireRelease(
    Effect.sync(() => ({
      ...scenery(),
      track: track(),
      sky: sky(),
      shadow: shadow(),
      sparks: sparks(),
      air: air(),
      ships: palette.map((color, i) => ship(color, i === 0))
    })),
    ({ ships, track, batches, ...single }) =>
      Effect.sync(() => {
        const resources = new Set<T.BufferGeometry | T.Material | T.Texture>()
        for (const part of [...Object.values(single), ...track, ...batches, ...ships.flatMap(ship => Object.values(ship))]) {
          resources.add(part.geometry)
          resources.add(part.material)
          if ("map" in part.material && part.material.map instanceof T.Texture) resources.add(part.material.map)
        }
        for (const resource of resources) resource.dispose()
      })
  )
}) {
  static readonly layer = Layer.effect(Art, Art.make)
}
