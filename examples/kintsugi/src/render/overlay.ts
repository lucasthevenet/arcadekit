import type * as V from "vgpu"
import type { Studio } from "./renderer.ts"
import type { Shot } from "./shot.ts"

/** Particles, trails and projectiles: whatever is drawn over the traced picture, tested against its distance. */
export function createOverlay(_studio: Studio, _picture: V.Target) {
  return {
    compile: (): Promise<unknown> => Promise.resolve(),
    /** Upload what changed, before the frame opens. */
    prepare(_shot: Shot, _frame: number) {},
    simulate(_pass: V.FrameComputePass) {},
    draw(_pass: V.FramePass) {}
  }
}
