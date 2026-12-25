import * as V from "vgpu"
import type { Studio } from "./renderer.ts"
import type { Shot } from "./shot.ts"
import shader from "./shaders/bolt.wgsl"

const limit = 4
/** The grid in `bolt.wgsl`: 40 by 10 cells of two triangles. */
const vertices = 40 * 10 * 6

/** What the fighters throw: a crescent of glaze and light, or a breaking wave of stone. */
export function createBolts({ gpu, keep, scene, linear, traced, sky }: Studio, picture: V.Target) {
  const draws = [1, 0].map(under => ({
    under,
    draw: keep(V.draw(gpu, {
      label: "bolts", shader, blend: "premultiplied", vertices, set: { scene, traced, skyMap: sky, linear }
    }))
  }))
  let count = 0
  return {
    compile: (): Promise<unknown> => draws[0]!.draw.compile(picture),
    prepare({ bolts = [] }: Shot) {
      count = Math.min(limit, bolts.length)
      if (!count) return
      const packed = Array.from({ length: limit }, (_, i) => {
        const bolt = bolts[i]
        return bolt
          ? { at: [...bolt.at, bolt.seconds], look: [bolt.toward, bolt.look, bolt.strength, bolt.seed] }
          : { at: [0, 0, 0, 0], look: [0, 0, 0, 0] }
      })
      for (const { under, draw } of draws) draw.set({ how: { view: [under, 0, 0, 0], bolts: packed } })
    },
    draw(pass: V.FramePass) {
      if (count) for (const { draw } of draws) pass.draw(draw, { instances: count })
    }
  }
}
