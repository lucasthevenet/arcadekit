import * as V from "vgpu"
import type { Studio } from "./renderer.ts"
import type { Shot } from "./shot.ts"
import downShader from "./shaders/down.wgsl"
import upShader from "./shaders/up.wgsl"

const levels = 6

/** Everything between the finished picture and the canvas. `output` is bound to `present.wgsl` by name. */
export function createPost({ gpu, linear }: Studio, picture: V.Target) {
  const bloom = Array.from({ length: levels }, (_, i) => V.target(gpu, { size: [8, 8], format: "rgba16float", label: "bloom" + i }))
  const down = bloom.map((_, i) => V.effect(gpu, downShader, { label: "bloom-down" + i, set: { linear } }))
  const up = bloom.slice(1).map((_, i) => V.effect(gpu, upShader, { label: "bloom-up" + i, blend: "additive", set: { linear } }))
  return {
    output: { picture, bloom: bloom[0] } as Readonly<Record<string, unknown>>,
    compile: (): Promise<unknown> => Promise.all([down[0]!.compile(bloom[0]), up[0]!.compile(bloom[0])]),
    resize([width, height]: readonly [number, number]) {
      bloom.forEach((target, i) => target.resize([Math.max(1, width >> (i + 1)), Math.max(1, height >> (i + 1))]))
    },
    prepare(_shot: Shot) {
      down.forEach((pass, i) => {
        const from = i === 0 ? picture : bloom[i - 1]!
        pass.set({ source: from, level: { texel: [from.texelSize[0], from.texelSize[1], i === 0 ? 1 : 0, 0] } })
      })
      up.forEach((pass, i) => {
        const from = bloom[i + 1]!
        pass.set({ small: from, level: { texel: [from.texelSize[0], from.texelSize[1], 0.85, 0] } })
      })
    },
    run(frame: V.Frame) {
      bloom.forEach((target, i) => frame.pass({ target, clear: false }, down[i]!))
      for (let i = levels - 2; i >= 0; i--) frame.pass({ target: bloom[i]!, clear: false }, up[i]!)
    }
  }
}
