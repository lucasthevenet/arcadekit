import * as V from "vgpu"
import type { Studio } from "./renderer.ts"
import type { Shot } from "./shot.ts"
import shader from "./shaders/ambience.wgsl"

/** The numbers of the kinds in `ambience.wgsl`. */
const Kind = { leaf: 0, firefly: 1, rain: 2, splash: 3 } as const

interface Layer {
  readonly kind: number
  readonly count: number
  /** The lake is dark enough to show it once more. */
  readonly mirrored: boolean
}
function weather({ mood }: Shot): readonly Layer[] {
  if (mood.rain > 0.02) {
    return [
      { kind: Kind.splash, count: Math.round(900 * mood.rain), mirrored: false },
      { kind: Kind.rain, count: Math.round(5200 * mood.rain), mirrored: false }
    ]
  }
  return mood.stage === 1
    ? [{ kind: Kind.firefly, count: 44, mirrored: true }]
    : [{ kind: Kind.leaf, count: 110, mirrored: true }]
}

/** Leaves, fireflies and rain. They are always there, so they are computed from the time instead of simulated. */
export function createAmbience({ gpu, keep, scene, linear, traced, sky }: Studio, picture: V.Target) {
  // One draw per kind and side, because each keeps the numbers it was last given.
  const draws = Array.from({ length: 2 }, () =>
    keep(V.draw(gpu, {
      label: "ambience", shader, blend: "premultiplied", vertices: 6, set: { scene, traced, skyMap: sky, linear }
    }))
  )
  let plan: { readonly draw: V.Draw; readonly count: number }[] = []
  return {
    compile: (): Promise<unknown> => draws[0]!.compile(picture),
    prepare(shot: Shot) {
      const lamps = Array.from({ length: 4 }, (_, i) => {
        const lamp = shot.lamps?.length ? shot.lamps[i % shot.lamps.length] : undefined
        return lamp ? [...lamp, 1] : [0, 0, 0, 0]
      })
      plan = weather(shot)
        .flatMap(layer => (layer.mirrored ? [1, 0] : [0]).map(under => ({ ...layer, under })))
        .map(({ kind, count, under }, i) => ({
          count, draw: draws[i]!.set({ how: { view: [under, kind, shot.seconds, 0], lamps } })
        }))
    },
    draw(pass: V.FramePass) {
      for (const { draw, count } of plan) pass.draw(draw, { instances: count })
    }
  }
}
