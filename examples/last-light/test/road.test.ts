import { expect, it } from "@effect/vitest"
import { Player } from "arcadekit"
import { Story } from "arcadekit/testing"
import { Effect } from "effect"
import { goal, paces } from "../src/game/rival.ts"
import { Ride } from "../src/ride/contract.ts"
import { planOf } from "../src/ride/plans.ts"
import { RideLogic } from "../src/ride/ride.ts"
import { study } from "../src/ride/rival.ts"
import { laneOf } from "../src/ride/traffic.ts"
import { courseIds, courses, type Course } from "../src/road/courses.ts"
import { ground, type Ground } from "../src/road/ground.ts"
import { crown, halfWidth, place } from "../src/road/road.ts"
import { themes } from "../src/world/themes.ts"
import { verge } from "../src/world/verge.ts"

const me = Player.Id.make("0")
const all = courseIds.map(id => courses[id])
const lands = new Map<Course, Ground>()
const landOf = (course: Course) => {
  const land = lands.get(course) ?? ground(course)
  lands.set(course, land)
  return land
}
const range = (from: number, to: number, step: number) =>
  Array.from({ length: Math.ceil((to - from) / step) }, (_, i) => from + i * step)

it.each(all)("$title is as long as a ride should be, and falls all the way", ({ road, start, finish, stop }) => {
  expect(road.length).toBeGreaterThan(1150)
  expect(road.length).toBeLessThan(1400)
  expect(start).toBeGreaterThan(40)
  expect(finish - start).toBeGreaterThan(950)
  expect(stop - finish).toBeGreaterThan(80)
  expect(stop).toBeLessThan(road.length - 50)
  expect(Math.min(...range(0, stop, 2).map(road.grade))).toBeGreaterThan(0.03)
})

it.each(all)("$title never comes near itself", ({ road }) => {
  const points = range(0, road.length, 4).map(s => ({ s, ...road.at(s) }))
  for (const a of points) {
    for (const b of points) {
      // Walls and trees reach 25 metres out on both sides, and no more than half a bend may lie between two stretches.
      if (b.s - a.s > 130) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(75)
    }
  }
})

it.each(all)("$title has no jump in its height, its fall or its bends", ({ road }) => {
  for (const s of range(1, road.length - 2, 0.5)) {
    const [a, b] = [road.at(s), road.at(s + 0.5)]
    expect(Math.abs(a.y - b.y - 0.25 * (a.grade + b.grade))).toBeLessThan(0.002)
    expect(Math.abs(a.grade - b.grade)).toBeLessThan(0.006)
    expect(Math.abs(a.curvature - b.curvature)).toBeLessThan(0.0015)
    expect(Math.abs(a.curvature)).toBeLessThan(1 / 28)
  }
})

it.each(all)("the land of $title follows the profile beside the road", course => {
  const { road, profile } = course
  const { height, near, shore } = landOf(course)
  for (const s of range(15, road.length - 15, 7)) {
    for (const u of [-10.5, -8, -6, -4.4, -2, 0, 3, 4.4, 6, 8, 10.5]) {
      const [x, y, z] = place(road, s, u)
      expect(near(x, z).u).toBeCloseTo(u, 1)
      const own = y + (Math.abs(u) < halfWidth ? crown(u) : profile(s, u))
      // A steep wall may be read a few centimetres beside the place that was asked for.
      const steep = Math.abs(profile(s, u + 0.1) - profile(s, u - 0.1)) / 0.2
      expect(Math.abs(height(x, z) - own)).toBeLessThan(0.02 + 0.05 * steep)
      expect(shore(x, z)).toBeGreaterThan(20)
    }
    for (const u of [-halfWidth - 0.05, halfWidth + 0.05]) expect(Math.abs(profile(s, u))).toBeLessThan(0.1)
  }
})

it.each(all)("the plan of $title fits the road", course => {
  const plan = planOf(course)
  const { road, start, finish, profile } = course
  for (const { at } of [...plan.first, ...plan.spots]) {
    expect(at).toBeGreaterThan(start + 60)
    expect(at).toBeLessThan(finish)
  }
  expect(plan.spots.filter(({ ways }) => ways.length > 1).length).toBeGreaterThan(2)
  for (const at of plan.rocks) {
    expect(profile(at, 10)).toBeGreaterThan(1.2)
    expect(Math.abs(road.curvature(at - 40))).toBeLessThan(0.004)
  }
  for (const at of plan.works) expect(at + 44).toBeLessThan(finish - 10)
})

it.each(all)("nothing on $title comes out of a blind bend", course => {
  const { road } = course
  const { height } = landOf(course)
  const plan = planOf(course)
  /** Whether the land leaves the line between two places on the road free. Both ends are `lift` metres above it. */
  const free = (from: readonly [number, number], to: readonly [number, number], lift: number) => {
    const [a, b] = [place(road, ...from, lift), place(road, ...to, lift)]
    const steps = Math.ceil(Math.hypot(a[0] - b[0], a[2] - b[2]))
    return range(1, steps, 1).every(i => {
      const [x, y, z] = a.map((n, axis) => n + ((b[axis]! - n) * i) / steps) as [number, number, number]
      return height(x, z) < y
    })
  }
  const speed = 23
  for (const seconds of [0.5, 1, 1.5, 2]) {
    for (const { at, way, cruise } of [
      ...plan.first,
      ...plan.spots.flatMap(({ at, ways }) => ways.map(way => ({ at, way, cruise: way === "up" ? 14 : 12 })))
    ]) {
      const direction = way === "up" ? -1 : 1
      const car = [at - direction * cruise * seconds, laneOf(direction)] as const
      expect([at, way, seconds, free([at - speed * seconds, 1.4], car, 1.1)]).toEqual([at, way, seconds, true])
    }
    for (const at of [...plan.rocks, ...plan.works]) {
      expect([at, seconds, free([at - speed * seconds, 1.4], [at, 1], 0.9)]).toEqual([at, seconds, true])
    }
  }
})

it.each(all)("Remy can ride $title as fast and as slowly as he may be asked to", course => {
  const { first, fastest, slowest } = paces[course.id]
  const { total } = study(course)
  const efforts = [0, 1, 2, 3, 4, 5, 6].map(total)
  expect(fastest).toBeGreaterThan(Math.min(...efforts))
  expect(slowest).toBeLessThan(efforts[0]!)
  expect(first).toBeGreaterThan(fastest + 4)
  expect(first).toBeLessThan(slowest - 2)
})

for (const course of all) {
  it.effect(`the autopilot and Remy bring twenty rides down ${course.title} home`, () =>
    Effect.gen(function* () {
      const { first, slowest } = paces[course.id]
      for (const number of range(1, 21, 1)) {
        const props = { course: course.id, number, goal: goal(course.id, null), demo: true, beginner: false }
        const story = yield* Story.simulate(RideLogic, { roster: [me], props })
        const now = () => story.model(Ride)!
        for (let i = 0; i < 6000 && (now().player.finished === null || now().rival.finished === null); i++) story.tick()
        const { player, rival } = now()
        expect([number, player.fallen, rival.fallen]).toEqual([number, null, null])
        expect(player.finished).toBeGreaterThan(paces[course.id].fastest)
        expect(player.finished).toBeLessThan(slowest + 5)
        expect(Math.abs(rival.finished! - first)).toBeLessThan(6)
      }
    }), 60_000
  )
}

it.each(all)("nothing stands on the asphalt of $title", course => {
  const theme = themes[course.id]
  const land = landOf(course)
  const site = { course, ground: land, verge: verge(course, theme.roadside) }
  for (const { copies, label } of theme.plants(site)) {
    for (const { at } of copies) {
      expect([label, Math.abs(land.near(at[0], at[2]).u) > halfWidth + 0.3]).toEqual([label, true])
    }
  }
}, 30_000)
