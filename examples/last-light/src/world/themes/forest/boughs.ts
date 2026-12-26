import { mix, smooth } from "../../../road/road.ts"
import { around } from "../../growth.ts"
import { add, builder, Kind, scale, unit, type Mesh, type Surface, type Vec } from "../../mesh.ts"
import { random } from "../../noise.ts"
import type { Detail } from "../../solid.ts"
import type { Distances } from "./trunk.ts"

type Builder = ReturnType<typeof builder>
/** The pictures that share the painted surface `sprays`, by the corner of their quarter. Each grows from v = 0 up. */
const pictures = { spray: [0, 0], loose: [0.5, 0], fern: [0, 0.5], crown: [0.5, 0.5] } as const
type Picture = keyof typeof pictures

interface Card {
  readonly picture: Picture
  readonly root: Vec
  /** Direction on the ground. */
  readonly angle: number
  readonly long: number
  readonly wide: number
  /** Slope at the root, and how much of it is gone at the tip. */
  readonly rise: number
  readonly droop: number
  /** The roughness of a leaf says where it grows instead, from 0 in the heart of the crown to 1 at its rim. */
  readonly surface: (t: number) => Surface
  /** How far the two halves hang down from the spine, as a share of the width. */
  readonly fold: number
  readonly steps: number
  /** Which way the crown faces here. */
  readonly out: Vec
}

/** A bough: a strip along a bent spine, folded like a roof, so that it has a body from every side. */
function card(mesh: Builder, { picture, root, angle, long, wide, rise, droop, fold, steps, surface, out }: Card) {
  const [x0, y0] = pictures[picture]
  const [c, s] = [Math.cos(angle), Math.sin(angle)]
  let last: readonly number[] = []
  for (let k = 0; k <= steps; k++) {
    const t = k / steps
    const slope = rise - droop * t
    const spine = add(root, [c * long * t, (slope + rise) * 0.5 * long * t, s * long * t])
    const own = surface(t)
    const row = [-1, 0, 1].map(side => {
      const p = add(spine, [-s * side * wide * 0.5, side ? -fold * wide * 0.5 : 0, c * side * wide * 0.5])
      const normal = unit(add(out, [-s * side * 0.45 - c * slope * 0.3, 0.35, c * side * 0.45 - s * slope * 0.3]))
      // A hair inside the quarter, so that the neighbours do not bleed in.
      return mesh.vertex(p, normal, own, [x0 + 0.25 + side * 0.246, y0 + 0.004 + 0.492 * t])
    })
    if (last.length) {
      for (const i of [0, 1] as const) {
        mesh.triangle(last[i]!, last[i + 1]!, row[i]!)
        mesh.triangle(last[i + 1]!, row[i + 1]!, row[i]!)
      }
    }
    last = row
  }
}

export interface Conifer {
  readonly seed: number
  readonly tall: number
  /** Height of the lowest bough. */
  readonly base: number
  /** Length of the longest boughs, and metres from one to the next up the trunk. */
  readonly reach: number
  readonly step: number
  /** Radius of the trunk that belongs to the crown itself, or 0 where a trunk of its own carries it. */
  readonly thick: number
  /** Colour of the needles deep in the crown, and at its rim. */
  readonly deep: Vec
  readonly rim: Vec
}

const tone = (deep: Vec, rim: Vec, t: number) => deep.map((n, i) => mix(n, rim[i]!, t)) as unknown as Vec
const twig: Surface = { color: [0.24, 0.17, 0.12], kind: Kind.bark, sway: 0.1, open: 0.5 }

/** How long the boughs are at a share of the crown's height. */
const outline = (t: number) => (0.62 + 0.38 * smooth(0, 0.22, t)) * (1 - t) ** 0.8 + 0.07

/**
 * Boughs all the way up. `share` is how many of them are drawn: the rest are left out one by one, and those that stay
 * grow, so that the crown keeps its outline.
 */
function crownMesh({ seed, tall, base, reach, step, thick, deep, rim }: Conifer, share: number): Mesh {
  const r = random(seed)
  const mesh = builder()
  if (thick) {
    const heights = [-0.5, 0, 0.3, 1.2, tall * 0.4, tall * 0.7, tall * 0.98]
    const wide = (i: number) => thick * (1.02 - Math.max(0, heights[i]!) / tall) * (i < 2 ? 1.5 : 1)
    mesh.tube(heights.map((y): Vec => [0, y, 0]), wide, share < 1 ? 5 : 9, { ...twig, sway: 0.05 })
  }
  let left = 0
  let i = 0
  for (let y = base; y < tall - 0.2; y += step * mix(1.1, 0.55, (y - base) / (tall - base)), i++) {
    const t = (y - base) / (tall - base)
    const angle = i * 2.4 + around(r, 0.45)
    const [luck, own, slant, lefty] = [r(), r(), r(), r()]
    // Old crowns have gaps where a bough has gone.
    if (luck < 0.1) continue
    left += share
    if (left < 1) continue
    left -= 1
    const grown = share < 1 ? 1.12 : 1
    const long = reach * outline(t) * (0.62 + 0.55 * luck) * grown
    const rise = mix(-0.12, 0.75, t ** 1.3) + 0.24 * (slant - 0.5)
    const droop = mix(0.55, 0.3, t)
    const [c, s] = [Math.cos(angle), Math.sin(angle)]
    const out: Vec = [c, 0.25 + 0.7 * t, s]
    const surface = (along: number): Surface => {
      const open = Math.min(1, 0.18 + 0.62 * along + 0.2 * t)
      const color = tone(deep, rim, open * (0.5 + 0.6 * own))
      return { color, kind: Kind.leaf, sway: 0.05 + 0.1 * along, open, rough: 0.2 + 0.8 * along }
    }
    const root: Vec = [0, y, 0]
    const spread = { rise, droop, fold: 0.62, out }
    card(mesh, {
      ...spread, picture: own < 0.5 ? "spray" : "loose", root, angle, long, wide: long * (share < 1 ? 0.95 : 0.66),
      steps: share < 1 ? 2 : 3, surface
    })
    if (share < 1 || long < 1.1) continue
    // Two boughs fork off it, which fills the crown between its spokes.
    for (const side of [-1, 1]) {
      const from = side * (lefty - 0.5) > 0 ? 0.24 : 0.42
      const at = add(root, [c * long * from, (rise - 0.5 * droop * from) * long * from, s * long * from])
      card(mesh, {
        ...spread, picture: "loose", root: at, angle: angle + side * (0.62 + 0.25 * slant), long: long * 0.6,
        wide: long * 0.44, rise: rise - droop * from, steps: 2, surface: along => surface(from + 0.55 * along)
      })
    }
    if (long > 2.2) {
      const path = [0, 0.3, 0.6].map(k => long * k).map((x, k): Vec =>
        [c * x, y + (rise - 0.15 * droop * k) * x - 0.03, s * x]
      )
      mesh.tube(path, n => 0.075 * (1 - 0.36 * n), 3, twig)
    }
  }
  return mesh.build()
}

/** From far away a crown is a picture of itself on three sheets that cross. */
function crownCards({ seed, tall, base, reach, thick, deep, rim }: Conifer): Mesh {
  const r = random(seed + 90)
  const mesh = builder()
  if (thick) mesh.tube([[0, -0.4, 0], [0, tall * 0.6, 0]], n => thick * (1 - 0.6 * n), 4, twig)
  const [x0, y0] = pictures.crown
  const wide = reach * 1.12
  for (let k = 0; k < 3; k++) {
    const angle = ((k + 0.3 * r()) / 3) * Math.PI
    const [c, s] = [Math.cos(angle), Math.sin(angle)]
    const rows = [0, 0.5, 1].map(t =>
      [-1, 0, 1].map(side => {
        const y = mix(base - 0.06 * (tall - base), tall, t)
        const surface: Surface = {
          color: tone(deep, rim, 0.3 + 0.35 * t + (side ? 0.2 : 0)), kind: Kind.leaf, sway: 0.03,
          open: 0.4 + 0.3 * t + (side ? 0.3 : 0), rough: side ? 1 : 0.1
        }
        return mesh.vertex([c * side * wide, y, s * side * wide], unit([c * side, 0.45, s * side]), surface,
          [x0 + 0.25 + side * 0.246, y0 + 0.004 + 0.492 * t])
      })
    )
    for (let j = 0; j < 2; j++) {
      for (const i of [0, 1] as const) {
        const [a, b, d, e] = [rows[j]![i]!, rows[j]![i + 1]!, rows[j + 1]![i]!, rows[j + 1]![i + 1]!]
        mesh.triangle(a, b, d)
        mesh.triangle(b, e, d)
      }
    }
  }
  return mesh.build()
}

export const conifer = (kind: Conifer, [near, far, gone]: Distances): Detail => [
  { mesh: crownMesh(kind, 1), until: near },
  { mesh: crownMesh(kind, 0.55), until: far },
  { mesh: crownCards(kind), until: gone }
]

/** A sword fern: fronds in a loose shuttlecock, the outer ones lower and longer. */
export function fern(seed: number, tall: number, [near, far, gone]: Distances): Detail {
  const plant = (fronds: number, steps: number) => {
    const r = random(seed)
    const mesh = builder()
    for (let i = 0; i < fronds; i++) {
      const inner = i / fronds
      const angle = i * 2.4 + around(r, 0.4)
      const long = tall * (1.25 - 0.45 * inner + 0.3 * r())
      const shade = 0.7 + 0.5 * r()
      card(mesh, {
        picture: "fern", root: [0, 0.02, 0], angle, long, wide: long * 0.3, fold: 0.34, steps,
        rise: mix(0.62, 1.9, inner), droop: mix(1.15, 1.9, inner),
        out: scale([Math.cos(angle), 1.6, Math.sin(angle)], 0.6),
        surface: t => ({
          color: tone([0.03, 0.05, 0.014], [0.1, 0.155, 0.04], shade * (0.35 + 0.6 * t)),
          kind: Kind.leaf, sway: 0.25 * t, gives: true, open: 0.3 + 0.6 * t, rough: 1
        })
      })
    }
    return mesh.build()
  }
  return [
    { mesh: plant(13, 4), until: near },
    { mesh: plant(9, 2), until: far },
    { mesh: plant(6, 1), until: gone }
  ]
}
