/**
 * The afterglow: two ribbons of light behind every craft, about as long as the wake a rival can fly in.
 *
 * The ribbons never change shape in memory. A small texture remembers where every wing tip was, one row for each tick
 * and one column for each ribbon, and the vertex shader looks up its own spot in it. A frame
 * writes only the ticks since the last one.
 */
import { BufferAttribute, BufferGeometry, Color, DataTexture, DoubleSide, FloatType, RGBAFormat } from "three"
import type { Three } from "@arcadekit/three"
import type { Vec3 } from "arcadekit/math"
import { fieldSize } from "../../race/race.ts"
import { liveries } from "../liveries.ts"
import { everywhere, luminous } from "./light.ts"

/** Where the wing tips are, in metres right of a craft's middle. */
export const tips = [-2.95, 2.95] as const
const ticks = 40
const ribbons = fieldSize * tips.length

/** Where the wing tips of one craft are, and how hard it burns. */
export interface Wake {
  readonly tips: readonly Vec3.Vec3[]
  readonly heat: number
}

const ribbon = (history: DataTexture, newest: { value: number }) => luminous({
  side: DoubleSide,
  uniforms: { history: { value: history }, newest },
  shared: /* glsl */ `
    attribute vec3 tint;
    attribute vec2 spot;
    attribute float ribbon;
    uniform sampler2D history;
    uniform float newest;
    varying vec3 vTint;
    varying vec2 vSpot;
    varying float vHeat;
  `,
  vertex: /* glsl */ `
    const float ticks = ${ticks}.;
    vec4 here = texelFetch(history, ivec2(ribbon, mod(newest - spot.x + ticks, ticks)), 0);
    vec4 before = texelFetch(history, ivec2(ribbon, mod(newest - min(spot.x + 1., ticks - 1.) + ticks, ticks)), 0);
    vSpot = vec2(spot.x / (ticks - 1.), spot.y);
    vTint = tint;
    vHeat = here.w;
    float width = (.1 + vHeat * .07) * (1. - vSpot.x * .6) + hairline(here.xyz) * 2.4;
    point = here.xyz + broadside(here.xyz - before.xyz, here.xyz) * spot.y * width;
  `,
  light: /* glsl */ `
    float core = exp(-vSpot.y * vSpot.y * 5.);
    c = mix(vTint, vec3(1.), .25 * vHeat) * core * pow(max(1. - vSpot.x, 0.), 1.4) * (.9 + vHeat * 1.6);
  `
})

/** Two vertices for each tick of each ribbon. They hold their place in the history and a colour, but no position. */
function shape() {
  const spot: number[] = [], owner: number[] = [], tint: number[] = [], index: number[] = []
  for (let column = 0; column < ribbons; column++) {
    const accent = new Color(liveries[Math.floor(column / tips.length)]!.accent)
    for (let age = 0; age < ticks; age++) {
      const first = owner.length
      for (const side of [-1, 1]) {
        spot.push(age, side)
        owner.push(column)
        tint.push(accent.r, accent.g, accent.b)
      }
      if (age > 0) index.push(first - 2, first - 1, first, first, first - 1, first + 1)
    }
  }
  const geometry = new BufferGeometry()
  const attributes = { spot: [spot, 2], ribbon: [owner, 1], tint: [tint, 3] } as const
  for (const [name, [values, size]] of Object.entries(attributes)) {
    geometry.setAttribute(name, new BufferAttribute(new Float32Array(values), size))
  }
  const blank = new BufferAttribute(new Float32Array(owner.length * 3), 3)
  geometry.setAttribute("position", blank)
  geometry.setAttribute("normal", blank)
  return everywhere(geometry.setIndex(index))
}
const geometry = shape()

/**
 * A view sees only the current tick, so the stage keeps the past of the wing tips itself, once for each course. It
 * starts over when the tick jumps back, as it does for a new race or a rewind.
 */
export function trails() {
  const texels = new Float32Array(ribbons * ticks * 4)
  const history = new DataTexture(texels, ribbons, ticks, RGBAFormat, FloatType)
  const newest = { value: 0 }
  const material = ribbon(history, newest)
  let noted = -Infinity

  /** Note where the wing tips are. Noting the same tick again moves its row along. */
  function note(tick: number, wakes: readonly Wake[]) {
    const passed = tick < noted || tick - noted > ticks ? ticks : tick - noted
    const row = wakes.flatMap(({ tips, heat }) => tips.flatMap(({ x, y, z }) => [x, y, z, heat]))
    // Every tick gets a row of its own, and the newest row follows the craft until the next tick.
    for (let age = Math.max(0, passed - 1); age >= 0; age--) texels.set(row, (tick - age + ticks) % ticks * ribbons * 4)
    newest.value = tick % ticks
    noted = tick
    history.needsUpdate = true
  }
  return { note, draw: (h: Three.Draw): Three.Node => h.mesh("trails", geometry, material, { renderOrder: 18 }) }
}
