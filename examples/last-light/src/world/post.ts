import { Gpu } from "@arcadekit/gpu"
import { code, library, type Scope } from "./code.ts"
import { world } from "./given.ts"
import adaptCode from "./shaders/post-adapt.wgsl?raw"
import airCode from "./shaders/post-air.wgsl?raw"
import aroundCode from "./shaders/post-around.wgsl?raw"
import dragCode from "./shaders/post-drag.wgsl?raw"
import gatherCode from "./shaders/post-gather.wgsl?raw"
import layCode from "./shaders/post-lay.wgsl?raw"
import longestCode from "./shaders/post-longest.wgsl?raw"
import mendCode from "./shaders/post-mend.wgsl?raw"
import settleCode from "./shaders/post-settle.wgsl?raw"
import showCode from "./shaders/post-show.wgsl?raw"
import shrinkCode from "./shaders/post-shrink.wgsl?raw"
import trailCode from "./shaders/post-trail.wgsl?raw"
import widenCode from "./shaders/post-widen.wgsl?raw"
import postCode from "./shaders/post.wgsl?raw"
import { air, scope } from "./shared.ts"

/** Halvings of the picture that make its glow. */
const halvings = 6
/** How much of each halving is the wider glow below it. */
const spread = 0.64

/** The share of the picture that a tile is, see post.wgsl. */
const tile = 1 / 24

const post = library(postCode, scope, air)
/** A file of functions for the finished picture, which reads these `paints`. */
const file = (text: string, paints: Scope = {}, more: Scope = {}, ...uses: readonly Gpu.Wgsl[]) =>
  library(text, { ...scope, paints, ...more }, post, ...uses)
/** A paint out of a call of a function in such a file, with its name. `at` is the middle of the pixel. */
const paint = (call: string, file: (paints: { readonly before: Gpu.Image }) => Gpu.Wgsl, size = 1) =>
  Gpu.paint({
    name: call,
    size,
    color: ({ uv, size, before }) => code(`return ${call};`, { uv, at: Gpu.wgsl`${uv} * ${size}` }, [file({ before })])
  })

const thin = file(airCode)
const corners = paint("crevice(at)", () => thin, 0.5)
const shafts = paint("march(at, uv)", () => thin, 0.25)
const lit = paint("lay(at, uv)", () => file(layCode, { corners, shafts }, { clear: world.clear }))
const settled = paint("settle(at, uv)", past => file(settleCode, { lit }, { past }))

// The shutter.
const flow = paint("drag(at, uv)", () => file(dragCode))
const longest = paint("longest(at)", () => file(longestCode, { flow }), tile)
const around = paint("around(at)", () => file(aroundCode, { tiles: longest }), tile)
const trail = file(trailCode, { flow, around })
const streaked = paint("gather(at, uv)", () => file(gatherCode, { flow, settled }, {}, trail))
const mended = paint("mend(at, uv)", () => file(mendCode, { streaked }, {}, trail))

// The glow. Each step is half as large as the one before.
const halves: Gpu.Image[] = []
for (let i = 0; i < halvings; i++) {
  const half = library(shrinkCode, { from: halves[i - 1] ?? mended })
  // The first step averages squashed colours, so a lone glint does not flash, and only then returns to real light.
  halves.push(Gpu.paint({
    name: `half ${i + 1}`,
    size: 0.5 ** (i + 1),
    color: ({ uv }) => i ? Gpu.wgsl`
      // ${half}
      return vec4f(five(${uv}), 1.);` : Gpu.wgsl`
      // ${half}
      // ${post}
      return vec4f(min(unsquash(five(${uv})), vec3f(40.)), 1.);`
  }))
}
const dimmest = halves[halvings - 1]!
const glow = halves.slice(0, -1).reduceRight((wide, half, i) => {
  const wider = library(widenCode, { from: wide })
  return Gpu.paint({
    name: `glow ${i + 1}`,
    size: 0.5 ** (i + 1),
    color: ({ uv }) => Gpu.wgsl`
      // ${wider}
      return vec4f(mix(${half}(${uv}).rgb, widened(${uv}), ${Gpu.constant(spread)}), 1.);`
  })
}, dimmest)

const opened = Gpu.paint({
  name: "eye",
  size: [1, 1],
  color: ({ before }) => code("return adapt();", {}, [file(adaptCode, { dimmest }, { past: { before } })])
})
/** The picture on the screen. */
export const film = paint("show(at, uv)", () => file(showCode, { mended, glow, opened }))
