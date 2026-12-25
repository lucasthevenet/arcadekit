import * as V from "vgpu"
import type { Studio } from "./renderer.ts"
import type { Camera } from "./shot.ts"
import developShader from "./shaders/develop.wgsl"
import pathShader from "./shaders/path.wgsl"

/** Asks for a photograph instead of a frame of the game. */
export interface Exposure {
  /** Changes with whatever is in front of the camera. */
  readonly subject: string
  /** Metres from the lens to what is sharp, and the radius of the aperture. */
  readonly focus: number
  readonly aperture: number
}
/** After this many paths per pixel the picture no longer changes visibly, and the GPU may rest. */
export const enough = 1024

/** The progressive path tracer behind photo mode. Its pipeline is large, so it is compiled when it is first wanted. */
export function createPhoto({ gpu, keep, linear }: Studio, inputs: Readonly<Record<string, unknown>>, settled: readonly V.Target[], picture: V.Target) {
  let live = false
  let asked = false
  let count = 0
  let exposed = ""
  const sums = [0, 1].map(i => keep(V.target(gpu, { size: [8, 8], format: "rgba32float", label: "photo" + i })))
  const paths = sums.map(() => keep(V.effect(gpu, pathShader, {
    label: "photo", set: { ...inputs, photo: { lens: [0, 1, 0, 0], size: [1, 1, 0, 0] } }
  })))
  const develop = settled.map(target => keep(V.effect(gpu, developShader, {
    label: "develop", set: { settled: target, linear }
  })))
  let turn = 0
  const keyOf = ({ subject, focus, aperture }: Exposure, { eye, target, roll, fov }: Camera, size: readonly [number, number]) =>
    [subject, focus, aperture, ...eye, ...target, roll, fov, ...size].join()
  return {
    get count() {
      return count
    },
    /** True once there is a photograph to show instead of the game's picture. */
    get ready() {
      return live && count > 0
    },
    /** True when the photograph is finished and nothing moved since, so there is nothing left to draw. */
    resting: (exposure: Exposure, camera: Camera, size: readonly [number, number]) =>
      count >= enough && keyOf(exposure, camera, size) === exposed,
    warm() {
      if (asked) return
      asked = true
      Promise.all([paths[0]!.compile(sums[0]), develop[0]!.compile(picture)]).then(
        () => {
          live = true
        },
        cause => console.error(cause)
      )
    },
    /** Add one path to every pixel, or start again when anything moved. */
    expose(frame: V.Frame, exposure: Exposure, camera: Camera, size: readonly [number, number], live_: Readonly<Record<string, unknown>>) {
      if (!live) return
      const key = keyOf(exposure, camera, size)
      if (key !== exposed) {
        exposed = key
        count = 0
        for (const target of sums) target.resize(size)
      }
      if (count >= enough) return
      turn = 1 - turn
      const path = paths[turn]!
      path.set({ ...live_, sum: sums[1 - turn]!, photo: { lens: [exposure.aperture, exposure.focus, count, 0], size: [...size, 0, 0] } })
      frame.pass({ target: sums[turn]!, clear: false }, path)
      count++
    },
    /** Draw the photograph over the picture of the game. */
    develop(pass: V.FramePass, history: number) {
      const shown = Math.min(1, Math.max(0, (count - 4) / 28))
      const effect = develop[history]!
      effect.set({ sum: sums[turn]!, how: { look: [count, shown * shown * (3 - 2 * shown), 0, 0] } })
      pass.draw(effect)
    },
    reset() {
      if (!exposed) return
      // The sums take 32 bytes for every pixel, which is too much to keep for a photograph that is over.
      for (const target of sums) target.resize([8, 8])
      exposed = ""
      count = 0
    }
  }
}
