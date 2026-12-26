import { expect, it } from "@effect/vitest"
import { Player } from "arcadekit"
import { Story } from "arcadekit/testing"
import { Effect } from "effect"
import { Ride } from "../src/ride/contract.ts"
import { sceneOf } from "../src/ride/moment.ts"
import { RideLogic } from "../src/ride/ride.ts"
import { courseIds, courses, type Course } from "../src/road/courses.ts"
import { ground } from "../src/road/ground.ts"
import { place } from "../src/road/road.ts"
import { chase } from "../src/world/camera.ts"
import type { Lens } from "../src/world/math.ts"
import { add, dot, scale, sub, unit, type Vec } from "../src/world/mesh.ts"
import { nearest, type Solid } from "../src/world/rider/solids.ts"
import type { CarState, SceneState } from "../src/world/scene.ts"

const dt = 1 / 60
const wide = 16 / 9

/** Where a point is in the picture, from the upper left corner at 0, 0 to the lower right one at 1, 1. */
function seen({ eye, forward, right, up, spread }: Lens, point: Vec) {
  const way = sub(point, eye)
  const far = dot(way, forward)
  return { far, x: 0.5 + dot(way, right) / far / spread[0] / 2, y: 0.5 - dot(way, up) / far / spread[1] / 2 }
}

/** Metres from the camera to the side or the end of a car, negative inside it. */
function gap({ road }: Course, eye: Vec, { s, u }: CarState) {
  const { heading } = road.at(s)
  const [x, , z] = sub(eye, place(road, s, u))
  const along = Math.abs(x * Math.sin(heading) - z * Math.cos(heading)) - 2.4
  const across = Math.abs(x * Math.cos(heading) + z * Math.sin(heading)) - 0.92
  return Math.max(along, across)
}

it.effect.each(courseIds)("the camera shows the whole rider on the %s and passes beside the cars", id =>
  Effect.gen(function* () {
    const course = courses[id]
    const land = ground(course)
    const props = { course: id, number: 2, goal: 52, demo: true, beginner: false } as const
    const story = yield* Story.simulate(RideLogic, { roster: [Player.Id.make("0")], props })
    const camera = chase({ height: land.height, near: () => [] })
    const found = { land: Infinity, car: Infinity, left: 1, right: 0, top: 1, bottom: 0, quick: 0 }
    let last: number | undefined
    for (let i = 0; i < 6000; i++) {
      story.tick()
      const now = story.model(Ride)!
      if (now.player.fallen || now.player.finished !== null) break
      const state = sceneOf(pick => pick(now), now, course, "one")
      const lens = camera.follow(course, state, null, dt, i === 0, wide)
      const { s, u, tuck, slide } = state.player
      const [x, y, z] = lens.eye
      found.land = Math.min(found.land, y - land.height(x, z))
      for (const car of state.cars) found.car = Math.min(found.car, gap(course, lens.eye, car))
      const board = seen(lens, place(course.road, s - 0.4 * (1 - slide), u))
      // The middle of the helmet. A rider who stands upright is the tallest there is.
      const head = seen(lens, place(course.road, s, u, 1.55 - 0.7 * Math.max(tuck, slide)))
      found.left = Math.min(found.left, board.x, head.x)
      found.right = Math.max(found.right, board.x, head.x)
      found.top = Math.min(found.top, head.y)
      found.bottom = Math.max(found.bottom, board.y)
      const across = land.near(x, z).u
      if (last !== undefined) found.quick = Math.max(found.quick, Math.abs(across - last) / dt)
      last = across
    }
    expect(found.land).toBeGreaterThan(0.5)
    expect(found.car).toBeGreaterThan(0.2)
    expect(found.left).toBeGreaterThan(0.15)
    expect(found.right).toBeLessThan(0.85)
    expect(found.top).toBeGreaterThan(0.05)
    expect(found.bottom).toBeLessThan(0.96)
    expect(found.quick).toBeLessThan(6)
  }),
  30_000
)

it.each(courseIds)("the camera at a fall on the %s stays out of the ground, the trunks and the cars", id => {
  const course = courses[id]
  const { road } = course
  const land = ground(course)
  for (let start = 80; start < road.length - 120; start += 160) {
    for (const side of [-1, 1]) {
      const rider = {
        s: start, u: side * 3.6, v: 18, vu: side * 2, steer: 0, tuck: 0, slide: 0, side, carve: 0, strain: 0, sway: 0,
        fallen: null, cause: null, finished: null
      } as const
      const base = { course, ride: "one", player: rider, rival: null, cars: [], props: [], works: null, pace: 1 } satisfies SceneState
      const car: CarState = { id: 1, s: start + 13, u: side * 1.88, v: 0, direction: side, paint: 0, brake: 5 }
      // The body comes to rest behind a trunk, seen from where it left the road.
      const [tx, ty, tz] = place(road, start + 11, side * 7)
      const trunk: Solid = { kind: "capsule", id: -1, grip: 0.4, from: [tx, ty - 9, tz], to: [tx, ty + 9, tz], radius: 0.8 }
      const camera = chase({ height: land.height, near: () => [trunk] })
      for (let i = 0; i < 30; i++) camera.follow(course, base, null, dt, i === 0, wide)
      const from = place(road, start, rider.u, 0.9)
      const goal = place(road, start + 14, side * 8)
      const way = unit(sub(goal, from))
      const state: SceneState = { ...base, player: { ...rider, fallen: 0, cause: "edge" }, cars: [car] }
      for (let i = 0; i < 240; i++) {
        const [x, , z] = add(from, scale(sub(goal, from), 1 - Math.exp((-i * dt) / 0.6)))
        const at: Vec = [x, land.height(x, z) + 0.2, z]
        const lens = camera.follow(course, state, { at, way }, dt, false, wide)
        const [ex, ey, ez] = lens.eye
        expect(ey - land.height(ex, ez)).toBeGreaterThan(0.3)
        expect(Math.hypot(ex - tx, ez - tz)).toBeGreaterThan(trunk.radius + 0.1)
        expect(gap(course, lens.eye, car)).toBeGreaterThan(0.1)
        const body = seen(lens, at)
        expect(body.far).toBeGreaterThan(0.5)
        expect(Math.abs(body.x - 0.5)).toBeLessThan(0.45)
        expect(Math.abs(body.y - 0.5)).toBeLessThan(0.45)
      }
    }
  }
})

/** A camera at somebody who lies on the road of the canyon, with these things around him. */
function lying(near: () => readonly Solid[] = () => []) {
  const course = courses.canyon
  const land = ground(course)
  const [x, , z] = place(course.road, 300, 1)
  const fallen = { at: [x, land.height(x, z) + 0.2, z] as Vec, way: unit(sub(place(course.road, 301, 1), [x, 0, z])) }
  const player = {
    s: 300, u: 1, v: 0, vu: 0, steer: 0, tuck: 0, slide: 0, side: 1, carve: 0, strain: 0, sway: 0, fallen: 0, cause: "edge",
    finished: null
  } as const
  const state: SceneState = { course, ride: "one", player, rival: null, cars: [], props: [], works: null, pace: 1 }
  const camera = chase({ height: land.height, near })
  const look = (seconds: number, ride = "one", late = false) => {
    let lens = camera.follow(course, { ...state, ride }, fallen, late ? 0.1 : 0, late, wide)
    for (let t = 0; t < seconds; t += dt) lens = camera.follow(course, { ...state, ride }, fallen, dt, false, wide)
    return lens.eye
  }
  return { fallen, look }
}

it("the camera at a fall stays where it is when a picture comes late, and starts again with a new ride", () => {
  const { look } = lying()
  const far = (a: Vec, b: Vec) => Math.hypot(...sub(a, b))
  const first = look(0)
  const eye = look(3)
  expect(far(look(0, "one", true), eye)).toBeLessThan(0.05)
  const again = look(0, "two", true)
  expect(far(again, first)).toBeLessThan(0.5 * far(again, eye))
})

it("the camera at a fall does not stay behind the trunks of a tree that hold it back", () => {
  let trunks: readonly Solid[] = []
  const { fallen, look } = lying(() => trunks)
  const [ex, ey, ez] = look(3)
  // They stand around it on the side of the body, too close together to get through.
  const front = Math.atan2(fallen.at[2] - ez, fallen.at[0] - ex)
  trunks = [-1.6, -0.8, 0, 0.8, 1.6].map((turn, i): Solid => {
    const [px, pz] = [ex + 0.75 * Math.cos(front + turn), ez + 0.75 * Math.sin(front + turn)]
    return { kind: "capsule", id: -1 - i, grip: 0.4, from: [px, ey - 4, pz], to: [px, ey + 4, pz], radius: 0.2 }
  })
  const eye = look(2)
  const out = new Float64Array(3)
  for (let t = 0; t < 1; t += 0.02) {
    const [px, py, pz] = add(eye, scale(sub(fallen.at, eye), t))
    for (const trunk of trunks) expect(nearest(trunk, px, py, pz, out, 0)).toBeGreaterThan(0)
  }
})
