import type * as V from "vgpu"
import { createAmbience } from "./ambience.ts"
import { createBolts } from "./bolts.ts"
import type { Studio } from "./renderer.ts"
import { createRibbons } from "./ribbons.ts"
import type { Shot } from "./shot.ts"
import { createSparks } from "./sparks.ts"

/** Particles, trails and projectiles: whatever is drawn over the traced picture, tested against its distance. */
export function createOverlay(studio: Studio, picture: V.Target) {
  const sparks = createSparks(studio, picture)
  // Back to front, as near as it can be said without sorting.
  const layers = [createAmbience(studio, picture), createBolts(studio, picture), createRibbons(studio, picture), sparks]
  return {
    compile: (): Promise<unknown> => Promise.all(layers.map(layer => layer.compile())),
    /** Upload what changed, before the frame opens. */
    prepare(shot: Shot, _frame: number) {
      for (const layer of layers) layer.prepare(shot)
    },
    simulate(pass: V.FrameComputePass) {
      sparks.simulate(pass)
    },
    draw(pass: V.FramePass) {
      for (const layer of layers) layer.draw(pass)
    }
  }
}
