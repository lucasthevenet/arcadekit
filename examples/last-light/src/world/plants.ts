import type { Course } from "../road/courses.ts"
import type { Ground } from "../road/ground.ts"
import { grass } from "./grass.ts"
import { boulder, cypress, foliage, oak, shrub, type Foliage, type Frame } from "./growth.ts"
import type { Base, Layer } from "./layer.ts"
import {
  leafPipelines,
  standing,
  type Copy,
  type Detail,
  type Reach,
  type SolidPipelines,
  type StillPipelines
} from "./solid.ts"
import { stack } from "./stack.ts"
import { wild, type Spot } from "./wild.ts"

/** The wind comes in from the sea. Trees lean with it. */
const downwind = Math.atan2(0.6, 0.8)

const needles: Foliage = {
  cards: 4600,
  card: [0.3, 0.2],
  slender: 0.7,
  deep: [0.021, 0.03, 0.012],
  rim: [0.085, 0.1, 0.034],
  lie: 0.3
}
const broad: Foliage = {
  cards: 3800,
  card: [0.32, 0.27],
  slender: 0.1,
  deep: [0.031, 0.038, 0.012],
  rim: [0.135, 0.145, 0.042],
  lie: 0.2
}
const laurel: Foliage = { ...broad, cards: 560, card: [0.2, 0.17] }
const thicket: Foliage = {
  ...broad,
  cards: 760,
  card: [0.24, 0.2],
  deep: [0.03, 0.042, 0.016],
  rim: [0.11, 0.13, 0.042]
}
const sage: Foliage = {
  cards: 460,
  card: [0.24, 0.12],
  slender: 0.8,
  deep: [0.035, 0.036, 0.021],
  rim: [0.125, 0.125, 0.078],
  lie: 0
}
const withered: Foliage = {
  cards: 240,
  card: [0.34, 0.16],
  slender: 1,
  deep: [0.05, 0.032, 0.018],
  rim: [0.16, 0.112, 0.064],
  lie: 0
}

/** Everything that grows: grass that moves in the wind, brush and trees, and the stones between them. */
export async function plants(base: Base, course: Course, ground: Ground, solid: SolidPipelines): Promise<Layer> {
  const leafy = await leafPipelines(base)
  const { trees, brush, stones, slabs } = wild(course, ground)
  const stand = ({ at, luck }: Spot, heading: number, size: number, sink = 0): Copy => {
    const [c, s] = [Math.cos(heading) * size, Math.sin(heading) * size]
    const shade = 0.85 + 0.3 * luck()
    return {
      at: [at[0], at[1] - sink, at[2]],
      x: [c, 0, s],
      y: [0, size * (0.92 + 0.16 * luck()), 0],
      z: [-s, 0, c],
      tint: [shade, shade * (0.97 + 0.06 * luck()), shade]
    }
  }
  /** Share the spots out among a few different meshes of one kind. */
  const kinds = (
    label: string,
    pipelines: StillPipelines,
    details: readonly Detail[],
    spots: readonly Spot[],
    options: Reach,
    copy: (spot: Spot) => Copy
  ) =>
    details.map((detail, i) =>
      standing(base, pipelines, `${label} ${i}`, detail, spots.filter((_, k) => k % details.length === i).map(copy), options)
    )

  const levels = (frame: Frame, leaves: Foliage, seed: number, near: number, far: number): Detail => [
    { mesh: foliage(frame, leaves, seed, 1), until: near },
    { mesh: foliage(frame, leaves, seed, 0.36), until: far },
    { mesh: foliage(frame, leaves, seed, 0.13), until: 420 }
  ]
  const crowns = [
    ...[3, 8, 14].map(seed => levels(cypress(seed), needles, seed, 30, 90)),
    ...[5, 21].map(seed => levels(oak(seed), broad, seed, 30, 90))
  ]
  const bushes = [
    levels(shrub(2, 0.95, 0.85), laurel, 2, 14, 50),
    levels(shrub(6, 0.65, 0.75), sage, 6, 14, 50),
    levels(shrub(9, 1.2, 1.15), thicket, 9, 14, 50),
    levels(shrub(12, 0.6, 0.6), withered, 12, 14, 50)
  ]
  const rock = (seed: number, near: number): Detail => [
    { mesh: boulder(seed, 4), until: near },
    { mesh: boulder(seed, 3), until: near * 3 },
    { mesh: boulder(seed, 2), until: near * 16 }
  ]

  return stack([
    ...kinds("tree", leafy, crowns, trees, { radius: 7 }, spot =>
      stand(spot, downwind + (spot.luck() - 0.5) * 0.7, 0.75 + 0.5 * spot.luck(), 0.05)
    ),
    ...kinds("brush", leafy, bushes, brush, { radius: 1.8, bin: 16 }, spot =>
      stand(spot, spot.luck() * 6.28, 0.6 + 0.8 * spot.luck(), 0.05)
    ),
    ...kinds("stone", solid, [1, 2, 3, 4].map(seed => rock(seed, 10)), stones, { radius: 1.6 }, spot => {
      const size = Math.min(1.5, (0.12 + 0.75 * spot.luck() ** 4) * (1 + 0.09 * Math.max(0, Math.abs(spot.u) - 5)))
      return stand(spot, spot.luck() * 6.28, size, size * 0.22)
    }),
    ...kinds("slab", solid, [5, 6, 7].map(seed => rock(seed, 26)), slabs, { radius: 3 }, spot => {
      const size = 0.8 + 1.5 * spot.luck() ** 2
      return stand(spot, spot.luck() * 6.28, size, size * 0.3)
    }),
    await grass(base, course, ground)
  ])
}
