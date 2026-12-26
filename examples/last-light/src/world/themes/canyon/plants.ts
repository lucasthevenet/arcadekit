import { behind, cut, edge } from "../../../road/canyon.ts"
import { smooth } from "../../../road/road.ts"
import { levels, rock, shrub, type Foliage } from "../../growth.ts"
import { add, builder, Kind, scale, unit, type Mesh, type Vec } from "../../mesh.ts"
import { noise, random } from "../../noise.ts"
import type { Copy, Crowd, Detail } from "../../solid.ts"
import type { Site } from "../../themes.ts"
import { crowds, scatter, sow, stand, type Spot } from "../../wild.ts"
import { juniper } from "./juniper.ts"

const scrub: Foliage = {
  cards: 420,
  card: [0.2, 0.09],
  slender: 0.8,
  deep: [0.05, 0.043, 0.024],
  rim: [0.18, 0.155, 0.088],
  lie: 0
}
const evergreen: Foliage = {
  cards: 1500,
  card: [0.27, 0.15],
  slender: 0.7,
  deep: [0.02, 0.023, 0.011],
  rim: [0.105, 0.108, 0.048],
  lie: 0.2,
  bark: [0.19, 0.165, 0.145]
}

/** Dry grass in a bunch, its stalks bent every way. */
function bunch(seed: number, stalks: number, wide: number): Mesh {
  const r = random(seed)
  const mesh = builder()
  for (let i = 0; i < stalks; i++) {
    const [angle, turn] = [r() * 6.28, r() * 6.28]
    const out = 0.13 * Math.sqrt(r())
    const root: Vec = [Math.cos(angle) * out, -0.03, Math.sin(angle) * out]
    const lean: Vec = [Math.cos(angle) * (0.1 + 0.5 * r()), 0, Math.sin(angle) * (0.1 + 0.5 * r())]
    const long = 0.22 + 0.3 * r()
    const side = scale([Math.cos(turn), 0, Math.sin(turn)], wide * (0.7 + 0.6 * r()))
    const normal = unit(add([0, 0.9, 0], lean))
    const pale = 0.7 + 0.5 * r()
    const at = (t: number): Vec => add(root, [lean[0] * long * t * t, long * t * (1 - 0.25 * t), lean[2] * long * t * t])
    const rows = [0, 0.55, 1].map(t => {
      const color = scale([0.25 + 0.13 * t, 0.185 + 0.1 * t, 0.095 + 0.055 * t], pale)
      const blade = { color, rough: 0.8, kind: Kind.leaf, sway: 0.35 * t, gives: true, open: 0.35 + 0.6 * t }
      const half = scale(side, 1 - 0.75 * t)
      return [mesh.vertex(add(at(t), scale(half, -1)), normal, blade), mesh.vertex(add(at(t), half), normal, blade)] as const
    })
    for (const [k, [a, b]] of rows.slice(0, 2).entries()) {
      const [c, d] = rows[k + 1]!
      mesh.triangle(a, b, d)
      mesh.triangle(a, d, c)
    }
  }
  return mesh.build()
}
const bunches = (seed: number): Detail => [
  { mesh: bunch(seed, 52, 0.006), until: 11 },
  { mesh: bunch(seed, 24, 0.012), until: 32 },
  { mesh: bunch(seed, 10, 0.026), until: 90 }
]

/** Scrub and dry grass on the sand, trees on the rim against the sky, and at the foot of the walls what fell off them. */
export function plants(site: Site): readonly Crowd[] {
  const { clear } = site.verge
  /** Metres of sand before the face of the wall, or null inside the rock. Behind the rim it counts back from there. */
  const room = ({ s, u }: { readonly s: number; readonly u: number }) => {
    const { foot, top, lean, pile } = cut(s, u < 0 ? -1 : 1)
    const d = Math.abs(u) - edge
    if (top < 1.5) return { sand: 9, rim: 9, heap: 0 }
    if (d < foot - 0.2) return { sand: foot - d, rim: 0, heap: Math.max(0, pile - 0.62 * (foot + 0.5 - d)) }
    const rim = d - foot - lean * top - behind
    return rim > 0.4 ? { sand: 9, rim, heap: 0 } : null
  }
  const high = (s: number, u: number) => cut(s, u < 0 ? -1 : 1).top

  const trees = scatter(site, 71, 1500, [7, 30], 3.6, spot => {
    const { s, u, at, luck } = spot
    const place = room(spot)
    if (!place || place.rim < 0.8 || high(s, u) < 6) return false
    return noise(at[0] * 0.03 + 9, at[2] * 0.03) + 0.55 * smooth(8, 1, place.rim) > 0.72 * luck()
  })
  const scrubby = (spot: Spot) => {
    const { s, u, at, steep, luck } = spot
    const thick = noise(at[0] * 0.07, at[2] * 0.07 + 12)
    return !!room(spot) && steep < 1 && clear(s, u, 0.9) && thick > 0.7 * luck() - 0.3
  }
  const brush = [
    ...scatter(site, 61, 1500, [1.3, 4.6], 0.8, scrubby),
    ...scatter(site, 62, 1500, [6, 48], 1.4, scrubby)
  ]
  const grassy = (spot: Spot) =>
    !!room(spot) && spot.steep < 1 && noise(spot.at[0] * 0.21 + 30, spot.at[2] * 0.21) > 0.75 * spot.luck() - 0.25
  const grass = [
    ...scatter(site, 83, 3600, [0.55, 4.8], 0.26, grassy),
    ...scatter(site, 84, 1600, [6, 24], 0.5, grassy)
  ]
  // Most stones lie where they landed: at the foot of the face and on the heaps against it.
  const near = (sand: number) => smooth(2.6, 0.2, sand)
  const strewn = (spot: Spot) => {
    const place = room(spot)
    if (!place || !clear(spot.s, spot.u, 0.7)) return false
    const heaped = noise(spot.at[0] * 0.13 + 50, spot.at[2] * 0.13)
    const fallen = Math.max(near(place.sand) * smooth(-0.35, 0.4, heaped), 0.8 * smooth(0, 0.5, place.heap))
    return 0.05 + 0.06 * heaped + 0.7 * fallen > spot.luck()
  }
  const rubble = sow(site, 67, 0.5, [0.7, 6.2], strewn)
  const blocks = [...sow(site, 69, 1.2, [1.4, 7], strewn), ...scatter(site, 68, 1000, [6, 26], 0.7, strewn)]
  // The rock paints itself red, so a stone only needs its own shade.
  const stone = (spot: Spot, size: number): Copy => {
    const copy = stand(spot, spot.luck() * 6.28, size, size * 0.12)
    return { ...copy, y: scale(copy.y, 0.75 + 0.45 * spot.luck()), tint: scale([1, 0.98, 0.96], 0.6 + 0.45 * spot.luck()) }
  }
  const broken = [1, 2, 3, 4].map(seed => rock(seed, 8))
  const small = broken.slice(0, 2).map(([, middle, far]): Detail => [{ ...middle!, until: 12 }, { ...far!, until: 48 }])

  const bushes = [2, 7, 12].map(seed => levels(shrub(seed, 0.62, 0.62), scrub, seed, 12, 40, 200))
  const alive = [4, 9, 17].map(seed => levels(juniper(seed, true), evergreen, seed, 26, 80, 500))
  const dead = [5].map(seed => levels(juniper(seed, false), { ...evergreen, bark: [0.36, 0.325, 0.29] }, seed, 26, 80, 300))
  return [
    ...crowds("tree", alive, trees.filter((_, i) => i % 7), { reach: { radius: 6, bin: 32 }, leafy: true }, spot =>
      stand(spot, spot.luck() * 6.28, 0.75 + 0.6 * spot.luck(), 0.1)
    ),
    ...crowds("dead tree", dead, trees.filter((_, i) => i % 7 === 0), { reach: { radius: 5, bin: 32 } }, spot =>
      stand(spot, spot.luck() * 6.28, 0.6 + 0.4 * spot.luck(), 0.1)
    ),
    ...crowds("scrub", bushes, brush, { reach: { radius: 1.6, bin: 16 }, leafy: true }, spot =>
      stand(spot, spot.luck() * 6.28, 0.5 + 0.85 * spot.luck() ** 2, 0.05)
    ),
    ...crowds("bunch", [1, 2].map(bunches), grass, { reach: { radius: 0.9, bin: 12 } }, spot =>
      stand(spot, spot.luck() * 6.28, 0.6 + 0.7 * spot.luck())
    ),
    ...crowds("rubble", small, rubble, { reach: { radius: 0.5, bin: 12 } }, spot => stone(spot, 0.06 + 0.2 * spot.luck() ** 2)),
    ...crowds("block", broken, blocks, { reach: { radius: 1.9, bin: 16 } }, spot => stone(spot, 0.26 + 1.1 * spot.luck() ** 4))
  ]
}
