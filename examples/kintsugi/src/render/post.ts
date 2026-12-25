import * as V from "vgpu"
import { clamp, length, normalize, sub } from "../rig/math.ts"
import { aim } from "./aim.ts"
import type { Studio } from "./renderer.ts"
import type { Shot } from "./shot.ts"
import defocusShader from "./shaders/defocus.wgsl"
import downShader from "./shaders/down.wgsl"
import lensShader from "./shaders/lens.wgsl"
import shaftsShader from "./shaders/shafts.wgsl"
import smearShader from "./shaders/smear.wgsl"
import upShader from "./shaders/up.wgsl"

const levels = 6
/** Output pixels along one side of a tile that shares one direction of motion blur. */
const tile = 24
/** Metres of lens opening. A whole fight is almost sharp with it, and a face up close has a soft world behind it. */
const aperture = 0.009
/** Seconds during which the film is exposed. On a slow machine a share of the frame would smear the picture. */
const shutter = 0.55 / 60
/** Metres behind the fighters where the veil and the prints count as background. */
const depthOfStage = 1.7

/**
 * Where the sun, the moon and the gap in the storm are painted, as `orb` in `sky.wgsl` has it. A sky brighter than
 * `least` sends shafts of light past the fighters, and all of it does from `full` on.
 */
const orbs = [
  { at: [0.135, 0.128, -1], beam: 0.13, least: 1.1, full: 2.4 },
  { at: [0.150, 0.190, -1], beam: 0.32, least: 0.5, full: 1.3 },
  { at: [-0.200, 0.030, -1], beam: 0.32, least: 0.5, full: 1.3 }
] as const

/** Wider levels are drawn out sideways and warmer, like light in an old anamorphic lens. */
const glow = Array.from({ length: levels - 1 }, (_, i) => {
  const wide = i / (levels - 2)
  return { stretch: 1 + wide * 1.5, tint: [0.84 - wide * 0.16, 0.82 - wide * 0.24, 0.82 - wide * 0.34, 0] }
})

/** Everything between the finished picture and the canvas. `output` is bound to `present.wgsl` by name. */
export function createPost({ gpu, keep, scene, linear, traced }: Studio, picture: V.Target) {
  const plate = (label: string, format: GPUTextureFormat = "rgba16float") =>
    keep(V.target(gpu, { size: [8, 8], format, label }))
  const bloom = Array.from({ length: levels }, (_, i) => plate("bloom" + i))
  const down = bloom.map((_, i) => keep(V.effect(gpu, downShader, { label: "bloom-down" + i, set: { linear } })))
  const up = bloom.slice(1).map((_, i) =>
    keep(V.effect(gpu, upShader, { label: "bloom-up" + i, blend: "additive", set: { linear } }))
  )
  const beams = [plate("beams-raw"), plate("beams")] as const
  const shafts = beams.map((_, i) =>
    keep(V.effect(gpu, shaftsShader, { label: "shafts", set: { linear, source: i ? beams[0] : traced } }))
  )
  const tiles = [plate("smear", "rg16float"), plate("smear-wide", "rg16float")] as const
  const smear = tiles.map(() => keep(V.effect(gpu, smearShader, { label: "smear", set: { linear } })))
  const blurred = plate("defocus")
  const defocus = keep(V.effect(gpu, defocusShader, { label: "defocus", set: { linear, picture, traced } }))
  const film = plate("film")
  const lens = keep(V.effect(gpu, lensShader, {
    label: "lens", set: { scene, linear, picture, traced, fastest: tiles[1], blurred, beams: beams[1] }
  }))
  let size: readonly [number, number] = [8, 8]
  let lit = false
  let soft = false
  const output: Record<string, unknown> = { picture: film, bloom: bloom[0] }

  /** Share of the light shafts that the camera sees. They fade as the sun leaves the picture. */
  function sunlight({ mood, camera }: Shot, aspect: number) {
    const orb = orbs[mood.stage] ?? orbs[0]
    const { uv, depth } = aim(camera, aspect).direction(normalize(orb.at))
    const outside = Math.max(0, Math.abs(uv[0] - 0.5) - 0.5, Math.abs(uv[1] - 0.5) - 0.5)
    const strength = depth > 0 ? clamp(1 - outside / 0.45) : 0
    return { uv, strength, orb }
  }

  return {
    output: output as Readonly<Record<string, unknown>>,
    compile: (): Promise<unknown> => Promise.all([
      down[0]!.compile(bloom[0]), up[0]!.compile(bloom[0]), shafts[0]!.compile(beams[0]), smear[0]!.compile(tiles[0]),
      defocus.compile(blurred), lens.compile(film)
    ]),
    resize([width, height]: readonly [number, number]) {
      size = [width, height]
      const part = (by: number) => [Math.max(1, Math.ceil(width / by)), Math.max(1, Math.ceil(height / by))] as const
      bloom.forEach((target, i) => target.resize([Math.max(1, width >> (i + 1)), Math.max(1, height >> (i + 1))]))
      for (const target of beams) target.resize(part(4))
      for (const target of tiles) target.resize(part(tile))
      blurred.resize(part(2))
      film.resize(size)
    },
    prepare(shot: Shot) {
      const { camera, finish, mood } = shot
      const [width, height] = size
      const aspect = width / height
      const view = aim(camera, aspect)
      down.forEach((pass, i) => {
        const from = i === 0 ? picture : bloom[i - 1]!
        pass.set({ source: from, level: { texel: [from.texelSize[0], from.texelSize[1], i === 0 ? 1 : 0, 0] } })
      })
      up.forEach((pass, i) => {
        const from = bloom[i + 1]!
        const { stretch, tint } = glow[i]!
        pass.set({ small: from, level: { texel: [from.texelSize[0], from.texelSize[1], stretch, 0], tint } })
      })

      const sun = sunlight(shot, aspect)
      lit = sun.strength > 0.01
      shafts.forEach((pass, i) => pass.set({
        shafts: { sun: [...sun.uv, i ? 0.05 : 0.92, 1 - i], how: [sun.orb.least, sun.orb.full, 0, 0] }
      }))

      // A target's own textures are replaced when it is resized, so bind the current ones.
      const motion = traced.colors[1]!
      smear[0]!.set({ motion, tile: { taps: [tile / 6 / width, tile / 6 / height, 6, 0] } })
      smear[1]!.set({ motion: tiles[0], tile: { taps: [tiles[0].texelSize[0], tiles[0].texelSize[1], 3, 0] } })

      const reach = length(sub(camera.target, camera.eye))
      const focus = Math.max(0.1, camera.focus ?? reach)
      const spread = (camera.aperture ?? aperture) / (4 * focus * Math.tan(camera.fov / 2)) * height
      const most = Math.min(spread * 1.5, height * 0.032)
      soft = most > 0.6
      if (soft) defocus.set({ optics: { lens: [focus, spread, most, 0], size: [width, height, 0, 0] } })

      const shocks = Array.from({ length: 4 }, (_, i) => {
        const shock = finish.shocks?.[i]
        if (!shock) return [0, 0, 0, 0]
        const { uv, depth, metre } = view.point(shock.at)
        return depth > 0.2 ? [...uv, shock.radius * metre, shock.push * metre] : [0, 0, 0, 0]
      })
      const print = finish.print
      const beam = sun.strength * sun.orb.beam
      const open = Math.min(0.55, shutter / Math.max(shot.step, 1e-3))
      lens.set({
        motion,
        lens: {
          optics: [open, Number(soft), camera.bars ?? 0, reach + depthOfStage],
          shafts: [beam, beam, beam, 0],
          flash: [...(finish.flash ?? [0, 0, 0]), finish.veil ?? 0],
          print: print ? [...view.point(print.at).uv, print.style === "ink" ? 1 : 2, print.amount] : [0, 0, 0, 0],
          shocks
        }
      })
      output.finish = {
        bloom: finish.bloom, exposure: finish.exposure, vignette: finish.vignette, grain: finish.grain,
        seconds: shot.seconds % 10, shift: finish.shift, fade: finish.fade, spare: mood.stage
      }
    },
    run(frame: V.Frame) {
      bloom.forEach((target, i) => frame.pass({ target, clear: false }, down[i]!))
      for (let i = levels - 2; i >= 0; i--) frame.pass({ target: bloom[i]!, clear: false }, up[i]!)
      beams.forEach((target, i) => frame.pass({ target, clear: [0, 0, 0, 1] }, pass => {
        if (lit) pass.draw(shafts[i]!)
      }))
      tiles.forEach((target, i) => frame.pass({ target, clear: false }, smear[i]!))
      if (soft) frame.pass({ target: blurred, clear: false }, defocus)
      frame.pass({ target: film, clear: false }, lens)
    }
  }
}
