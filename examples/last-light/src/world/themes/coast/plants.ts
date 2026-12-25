import { halfWidth, smooth } from "../../../road/road.ts"
import { foliage, levels, rock, shrub, type Foliage } from "../../growth.ts"
import type { Vec } from "../../mesh.ts"
import { noise } from "../../noise.ts"
import type { Copy, Crowd, Detail } from "../../solid.ts"
import type { Site } from "../../themes.ts"
import { crowds, downwind, scatter, sow, stand, type Spot } from "../../wild.ts"
import { cypress } from "./cypress.ts"
import { deadwood } from "./deadwood.ts"
import { oak } from "./oak.ts"

const needles: Foliage = {
  cards: 4600,
  card: [0.32, 0.21],
  slender: 0.7,
  deep: [0.015, 0.018, 0.007],
  rim: [0.064, 0.067, 0.022],
  lie: 0.3
}
const broad: Foliage = {
  cards: 5200,
  card: [0.33, 0.27],
  slender: 0.1,
  deep: [0.02, 0.02, 0.007],
  rim: [0.092, 0.083, 0.026],
  lie: 0.2
}
const laurel: Foliage = { ...broad, cards: 620, card: [0.2, 0.17], rim: [0.086, 0.082, 0.027] }
const thicket: Foliage = {
  ...broad,
  cards: 1100,
  card: [0.26, 0.2],
  deep: [0.018, 0.021, 0.007],
  rim: [0.072, 0.072, 0.023]
}
const sage: Foliage = {
  cards: 520,
  card: [0.24, 0.12],
  slender: 0.8,
  deep: [0.032, 0.031, 0.02],
  rim: [0.12, 0.112, 0.074],
  lie: 0
}
const withered: Foliage = {
  cards: 240,
  card: [0.34, 0.16],
  slender: 1,
  deep: [0.046, 0.03, 0.018],
  rim: [0.155, 0.108, 0.064],
  lie: 0
}

/** Brush on the slopes, which nobody ever sees from near: few cards from the start, and fewer soon. */
const scrub = (seed: number, height: number, spread: number, leaves: Foliage): Detail => {
  const frame = shrub(seed, height, spread)
  return [
    { mesh: foliage(frame, leaves, seed, 0.36), until: 32 },
    { mesh: foliage(frame, leaves, seed, 0.1), until: 70 },
    { mesh: foliage(frame, leaves, seed, 0.04), until: 480 }
  ]
}

/** Metres from the asphalt. Whatever lies near it is small, or somebody would have rolled it away. */
const beside = ({ u }: Spot) => Math.abs(u) - halfWidth

/** Stones weathered to the grey brown of the slope they broke from. */
function weathered(copy: Copy): Copy {
  const [r, g, b] = copy.tint!
  return { ...copy, tint: [r * 0.78, g * 0.72, b * 0.64] }
}

/** Trees that lean with the wind from the sea, brush, and the stones between them. */
export function plants(site: Site): readonly Crowd[] {
  const { clear } = site.verge
  const { ground } = site
  // Groves grow thicker up the hill. Beside the road on the hill's side a tree stands alone now and then.
  const trees = scatter(site, 11, 900, [4.2, 46], 6, ({ s, u, at, steep, luck }) =>
    steep < 1.15 &&
    clear(s, u, 2.6) &&
    ((u > 0 && u < 12 && luck() < 0.3) ||
      noise(at[0] * 0.018 + 4, at[2] * 0.018) + 0.3 * smooth(12, 40, Math.abs(u)) > (u < 0 ? 0.19 : 0.05) + 0.5 * luck())
  )
  const brush = scatter(site, 23, 4400, [1.6, 50], 1.5, ({ s, u, at, steep, luck }) =>
    steep < 1.6 &&
    clear(s, u, 1.1) &&
    noise(at[0] * 0.07, at[2] * 0.07 + 12) > (u < 0 ? -0.06 : -0.12) + 0.5 * luck() - 0.18
  )
  /** Water stays in the hollows, and there brush closes to thickets. */
  const moist = ([x, , z]: Vec) => noise(x * 0.021 + 30, z * 0.021) + 0.6 * noise(x * 0.075, z * 0.075 + 12)
  const slopes = sow(site, 29, 3.1, [13, 125], ({ s, u, at, steep, luck }) =>
    steep < 1.5 && ground.shore(at[0], at[2]) > 14 && clear(s, u, 1.4) && moist(at) > 0.62 * luck() - 0.02
  )
  const groves = sow(site, 31, 11, [48, 170], ({ at, steep, luck }) =>
    steep < 1.1 && ground.shore(at[0], at[2]) > 25 && moist(at) > 0.2 + 0.6 * luck()
  )
  // Stones come down from steep faces, and lie in heaps.
  const stones = scatter(site, 37, 4200, [0.6, 30], 0.45, ({ at, u, steep, luck }) =>
    noise(at[0] * 0.13 + 50, at[2] * 0.13) + 0.45 * steep + (u > 0 ? 0.08 : -0.12) > 0.05 + 0.5 * luck()
  )
  // Bedrock looks out of the hill where it is steep, in ledges that run along the slope.
  const ledges = scatter(site, 53, 1300, [3.4, 60], 9, ({ s, at, u, steep, luck }) =>
    clear(s, u, 3.4) && noise(at[0] * 0.05 + 80, at[2] * 0.05) + 0.6 * steep > (u > 0 ? 0.16 : 0.5) + 0.5 * luck()
  )
  const slabs = ledges.flatMap((ledge): Spot[] => {
    const { heading } = site.course.road.at(ledge.s)
    const count = 3 + Math.floor(ledge.luck() * 5)
    return Array.from({ length: count }, (_, i) => {
      const along = (i - count / 2) * (0.8 + 0.7 * ledge.luck())
      const across = (ledge.luck() - 0.5) * 1.6
      const x = ledge.at[0] + Math.sin(heading) * along + Math.cos(heading) * across
      const z = ledge.at[2] - Math.cos(heading) * along + Math.sin(heading) * across
      return { ...ledge, at: [x, ground.height(x, z), z] }
    })
  })
  const fallen = scatter(site, 59, 420, [2.6, 34], 7, ({ s, u, steep, luck }) =>
    steep < 0.8 && clear(s, u, 2) && luck() < 0.6
  )

  const crowns = [
    ...[3, 8, 14].map(seed => levels(cypress(seed), needles, seed, 26, 80)),
    ...[5, 21, 34].map(seed => levels(oak(seed), broad, seed, 26, 80))
  ]
  const bushes = [
    levels(shrub(2, 0.95, 0.85), laurel, 2, 14, 45),
    levels(shrub(6, 0.65, 0.75), sage, 6, 14, 45),
    levels(shrub(9, 1.5, 1.35), thicket, 9, 14, 45),
    levels(shrub(12, 0.6, 0.6), withered, 12, 14, 45)
  ]
  const far = [
    scrub(41, 1.3, 1.25, thicket),
    scrub(42, 0.7, 0.8, sage),
    scrub(43, 1, 1.05, laurel),
    scrub(44, 0.6, 0.65, withered),
    scrub(45, 0.85, 0.95, thicket)
  ]
  const branches = [3, 5].map((seed): Detail => [{ mesh: deadwood(seed), until: 90 }])
  const lean = downwind(site.course)
  const tree = (spot: Spot) => stand(spot, lean + (spot.luck() - 0.5) * 0.7, 0.75 + 0.5 * spot.luck(), 0.05)
  const bush = (spot: Spot) => stand(spot, spot.luck() * 6.28, 0.6 + 0.8 * spot.luck(), 0.08)
  return [
    ...crowds("tree", crowns, [...trees, ...groves], { reach: { radius: 7 }, leafy: true }, tree),
    ...crowds("brush", bushes, brush, { reach: { radius: 2.4, bin: 16 }, leafy: true }, bush),
    ...crowds("scrub", far, slopes, { reach: { radius: 2.4, bin: 32 }, leafy: true }, bush),
    ...crowds("deadwood", branches, fallen, { reach: { radius: 2.6 } }, spot =>
      stand(spot, spot.luck() * 6.28, 0.6 + 0.7 * spot.luck(), 0.03)
    ),
    ...crowds("stone", [1, 2, 3, 4].map(seed => rock(seed, 10)), stones, { reach: { radius: 1.6 } }, spot => {
      const out = beside(spot)
      const grown = (0.12 + 0.75 * spot.luck() ** 4) * (1 + 0.09 * Math.max(0, out - 1.35))
      const size = Math.min(1.5, 0.1 + 0.28 * out, grown)
      return weathered(stand(spot, spot.luck() * 6.28, size, size * 0.22))
    }),
    ...crowds("slab", [5, 6, 7, 8].map(seed => rock(seed, 22)), slabs, { reach: { radius: 3 } }, spot => {
      const size = Math.min(0.28 * beside(spot), 0.5 + 1.5 * spot.luck() ** 2)
      return weathered(stand(spot, spot.luck() * 6.28, size, size * 0.38))
    })
  ]
}
