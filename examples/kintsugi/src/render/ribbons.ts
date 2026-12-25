import * as V from "vgpu"
import type { Studio } from "./renderer.ts"
import type { Shot } from "./shot.ts"
import shader from "./shaders/ribbon.wgsl"

/** Two hands of an Art leave up to 3300 points on a display of 540 Hz. */
const limit = 4096
const floats = 12

/** Brush strokes behind the limbs. Every pair of neighbouring points is one instance. */
export function createRibbons({ gpu, keep, scene, linear, traced, sky }: Studio, picture: V.Target) {
  const data = new Float32Array((limit + 1) * floats)
  const points = keep(V.storage(gpu, data.byteLength, "read"))
  const draws = [1, 0].map(under =>
    keep(V.draw(gpu, {
      label: "ribbons", shader, blend: "premultiplied", vertices: 6,
      set: { scene, traced, skyMap: sky, linear, points, how: { view: [under, 0, 0, 0] } }
    }))
  )
  let count = 0
  return {
    compile: (): Promise<unknown> => draws[0]!.compile(picture),
    prepare(shot: Shot) {
      count = 0
      shot.ribbons?.forEach((ribbon, id) => {
        if (count + ribbon.points.length > limit) return
        let along = 0
        const steps = ribbon.points.map(({ at }, i) => {
          const before = ribbon.points[Math.max(0, i - 1)]!.at
          return along += Math.hypot(at[0] - before[0], at[1] - before[1], at[2] - before[2])
        })
        ribbon.points.forEach(({ at, age }, i) => {
          // A stroke lands thin, swells and leaves the paper thin again.
          const place = steps[i]! / Math.max(along, 1e-6)
          const swell = Math.min(1, place * 3.2) ** 0.7 * (0.72 + 0.28 * Math.min(1, (1 - place) * 6))
          data.set([
            ...at, steps[i]!, age, Math.max(0.001, ribbon.width * swell), id + 1, Number(ribbon.gold),
            along, ribbon.seed, 0, 0
          ], count++ * floats)
        })
      })
      // A point that belongs to no stroke ends the last one, or its tip would look on into an older frame.
      data.fill(0, count * floats, (count + 1) * floats)
      if (count) points.write(data.subarray(0, (count + 1) * floats))
    },
    draw(pass: V.FramePass) {
      if (count > 1) for (const draw of draws) pass.draw(draw, { instances: count - 1 })
    }
  }
}
