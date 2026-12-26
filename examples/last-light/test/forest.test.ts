import { expect, it } from "@effect/vitest"
import { planOf } from "../src/ride/plans.ts"
import { laneOf } from "../src/ride/traffic.ts"
import { forest } from "../src/road/forest.ts"
import { ground } from "../src/road/ground.ts"
import { halfWidth, place } from "../src/road/road.ts"
import { stride, type Mesh } from "../src/world/mesh.ts"
import { themes } from "../src/world/themes.ts"
import { verge } from "../src/world/verge.ts"

/** The widest a mesh gets between two heights. */
function girth({ vertices }: Mesh, low: number, high: number) {
  const read = new DataView(vertices.buffer, vertices.byteOffset, vertices.byteLength)
  let wide = 0
  for (let at = 0; at < vertices.byteLength; at += stride) {
    const [x, y, z] = [0, 4, 8].map(offset => read.getFloat32(at + offset, true)) as [number, number, number]
    if (y >= low && y <= high) wide = Math.max(wide, Math.hypot(x, z))
  }
  return wide
}

const land = ground(forest)
const site = { course: forest, ground: land, verge: verge(forest, themes.forest.roadside) }
const trunks = themes.forest.plants(site).flatMap(({ label, detail, copies }) => {
  if (!label.startsWith("tree trunk")) return []
  const wide = girth(detail[0]!.mesh, 0.7, 2.1)
  return copies.map(({ at, y }) => ({ x: at[0], z: at[2], wide: wide * y[1] }))
})

it("the old trees stand close to the road, but never on it", () => {
  const gaps = trunks.map(({ x, z, wide }) => Math.abs(land.near(x, z).u) - halfWidth - wide)
  expect(Math.min(...gaps)).toBeGreaterThan(1.2)
  expect(gaps.filter(gap => gap < 5).length).toBeGreaterThan(120)
})

it("no trunk hides a car, a rock or a barrier from a rider who comes near", () => {
  const { road } = forest
  const plan = planOf(forest)
  const speed = 23
  const ways = [
    ...plan.first,
    ...plan.spots.flatMap(({ at, ways }) => ways.map(way => ({ at, way, cruise: way === "up" ? 14 : 12 })))
  ]
  for (const seconds of [0.5, 1, 1.5, 2]) {
    const sights = [
      ...ways.map(({ at, way, cruise }) => {
        const direction = way === "up" ? -1 : 1
        return { at, there: place(road, at - direction * cruise * seconds, laneOf(direction)) }
      }),
      ...[...plan.rocks, ...plan.works].map(at => ({ at, there: place(road, at, 1) }))
    ]
    for (const { at, there } of sights) {
      const here = place(road, at - speed * seconds, 1.4)
      const [dx, dz] = [there[0] - here[0], there[2] - here[2]]
      const long = Math.hypot(dx, dz)
      const inTheWay = trunks.filter(({ x, z, wide }) => {
        const along = ((x - here[0]) * dx + (z - here[2]) * dz) / long
        const aside = Math.abs((x - here[0]) * dz - (z - here[2]) * dx) / long
        return along > 0 && along < long && aside < wide + 0.3
      })
      expect([at, seconds, inTheWay.length]).toEqual([at, seconds, 0])
    }
  }
})
