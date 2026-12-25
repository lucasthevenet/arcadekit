import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import type { Face, Rider } from "../src/ride/contract.ts"
import { sceneOf } from "../src/ride/moment.ts"
import { watched } from "../src/ride/ride.ts"
import { courses } from "../src/road/courses.ts"
import { ground, type Ground } from "../src/road/ground.ts"
import { place, smooth } from "../src/road/road.ts"
import { pickup } from "../src/world/car/pickup.ts"
import { van } from "../src/world/car/van.ts"
import { wagon } from "../src/world/car/wagon.ts"
import { add, stride, type Vec } from "../src/world/mesh.ts"
import { mover, stand, type Frame } from "../src/world/rider/motion.ts"
import type { Skeleton } from "../src/world/rider/pose.ts"
import { outlines, solidsOf, standing, type Solid } from "../src/world/rider/solids.ts"
import { tumble, type Tumble } from "../src/world/rider/tumble.ts"
import type { CarState } from "../src/world/scene.ts"
import { themes } from "../src/world/themes.ts"
import { verge } from "../src/world/verge.ts"
import { deepest, posture, style, watch, type Fall, type Report } from "./falls.ts"
import { at, here, met } from "./rides.ts"

const course = courses.coast
const land = ground(course)
const roadside = verge(course, themes.coast.roadside)
const beside = standing({ course, verge: roadside })

/** The hardest a car brakes, in metres a second squared. */
const halt = 9
/** A car that brakes as hard as it can from the moment it has hit him. */
const braking = (car: Omit<CarState, "id" | "brake">) => (time: number): readonly Solid[] => {
  const t = Math.min(time, car.v / halt)
  const brake = halt * (1 - Math.exp(-9 * t)) * Math.exp(-9 * (time - t))
  const s = car.s + car.direction * (car.v * t - (halt * t * t) / 2)
  return solidsOf(course.road, [{ ...car, id: 1, s, v: car.v - halt * t, brake }], beside)
}
/** Metres from the middle of a car to a rider who has just touched its end, or its side. */
const [end, side] = [2.75, 1.15]

const falls = {
  "off the edge at speed": { cause: "edge", s: 640, u: 3.9, v: 24, vu: 2.4, tuck: 0.8 },
  "out of a bend, wide": { cause: "edge", s: 280, u: 3.9, v: 22, vu: 6, tuck: 0.2 },
  "off the edge to the sea, slowly": { cause: "edge", s: 300, u: -3.9, v: 11, vu: -1.6, tuck: 0 },
  "over a rock in a tuck": { cause: "rock", s: 820, u: 1.4, v: 25, tuck: 1 },
  "over a rock in a bend": { cause: "rock", s: 455, u: -0.6, v: 16, vu: -0.8, tuck: 0.2 },
  "off the other rider": { cause: "rider", s: 700, u: 1.6, v: 21, vu: 0.9, tuck: 0.7 },
  "off the other rider, slowly": { cause: "rider", s: 210, u: -1, v: 10, vu: -0.6, tuck: 0.1 },
  "into the front of a wagon": {
    cause: "car", s: 750, u: -1.6, v: 20,
    solids: braking({ s: 750 + end, u: -1.9, v: 13, direction: -1, paint: 0 })
  },
  "into the front of a van": {
    cause: "car", s: 520, u: -1.4, v: 14, tuck: 0.2,
    solids: braking({ s: 520 + end, u: -1.9, v: 11, direction: -1, paint: 2 })
  },
  "into the front of a pickup in a tuck": {
    cause: "car", s: 930, u: -2.3, v: 26, tuck: 1,
    solids: braking({ s: 930 + end, u: -1.9, v: 14, direction: -1, paint: 1 })
  },
  "into the back of a wagon": {
    cause: "car", s: 750, u: 1.8, v: 24,
    solids: braking({ s: 750 + end, u: 1.9, v: 13, direction: 1, paint: 3 })
  },
  "into the back of a van that stands": {
    cause: "car", s: 380, u: 2.1, v: 15, tuck: 0.3,
    solids: braking({ s: 380 + end, u: 1.9, v: 0, direction: 1, paint: 2 })
  },
  "into the side of a wagon": {
    cause: "car", s: 860, u: -0.8, v: 19, vu: -2.5,
    solids: braking({ s: 860.5, u: -0.8 - side, v: 13, direction: -1, paint: 0 })
  },
  "into the side of a pickup ahead": {
    cause: "car", s: 600, u: 0.7, v: 22, vu: 2.5, tuck: 0.9,
    solids: braking({ s: 600.5, u: 0.7 + side, v: 14, direction: 1, paint: 1 })
  }
} satisfies Record<string, Fall>

/** Whatever a player would call broken. */
function faults(fall: Report) {
  const wrong = (name: string, [value, where]: readonly [number, string?], most: number) =>
    value <= most ? [] : [`${name}: ${value.toFixed(3)} instead of ${most} ${where ?? ""}`]
  return [
    ...(fall.sound ? [] : ["a number is not a number"]),
    ...wrong("metres a joint gapes", [fall.gap], 0.005),
    ...wrong("degrees a second the trunk turns", fall.trunk, 700),
    ...wrong("degrees a second a limb turns", fall.limb, 1500),
    ...wrong("degrees past what a joint can do", fall.strained, 1),
    ...wrong("turns before he lies", [fall.turns], 2.2),
    ...wrong("metres in the ground", fall.sunk, 0.025),
    // Tin gives way a little when somebody lands on it.
    ...wrong("metres in a car", fall.pressed, 0.03),
    ...wrong("metres over the ground at rest", [fall.hover], 0.02),
    ...wrong("height of the body at rest", [fall.height], 0.5),
    ...wrong("seconds until he lies", [fall.rested], 3.5),
    ...wrong("trembling at rest", [fall.tremble], 0.01)
  ]
}

describe("a fall", () => {
  for (const [name, fall] of Object.entries<Fall>(falls)) {
    it(`looks like a person, ${name}`, () => {
      const seen = watch(course, land, fall, 60)
      expect(faults(seen)).toEqual([])
      expect(seen.way).toBeLessThan(26)
    })
  }

  it("goes on from the ride without a jump", () => {
    for (const [name, fall] of Object.entries<Fall>(falls)) {
      const [speed, degrees] = watch(course, land, fall, 240, 1 / 60).jump
      // Whoever runs into something hard has no speed left in the next picture.
      expect(speed, name).toBeLessThan("solids" in fall ? 48 : 1.2)
      expect(degrees, name).toBeLessThan(7)
    }
  })

  it("folds a body and leaves it lying loosely", () => {
    for (const [name, fall] of Object.entries<Fall>(falls)) {
      let headstand = 0
      const { last } = watch(course, land, fall, 60, 3.2, bones => {
        if (posture(bones).upright < -0.7) headstand += 1 / 60
      })
      expect(headstand, name).toBeLessThan(0.4)
      expect(posture(last).bent, name).toBeGreaterThan(25)
    }
  })

  it("stays on this side of a guard rail", () => {
    for (const [s, v, vu] of [[620, 23, -6], [640, 17, -3], [225, 24, -4.5], [845, 21, -5]] as const) {
      const fall = watch(course, land, { cause: "edge", s, u: -3.75, v, vu, tuck: 0.3, solids: () => beside }, 60)
      expect(faults(fall), `at ${s}`).toEqual([])
      expect(land.near(fall.end[0], fall.end[2]).u, `at ${s}`).toBeGreaterThan(-4.75)
    }
  })

  it("stops at a pole", () => {
    const poles = beside.filter(solid => solid.kind === "capsule")
    expect(poles).toHaveLength(roadside.poles.length)
    const [s, u] = [823, 1.4]
    const foot = place(course.road, s, u, -1)
    const pole: Solid = { ...poles[0]!, from: foot, to: add(foot, [0, 10, 0]) }
    const seen = watch(course, land, { cause: "rock", s: s - 3, u, v: 14, solids: () => [pole] }, 60)
    expect(faults(seen)).toEqual([])
    const free = watch(course, land, { cause: "rock", s: s - 3, u, v: 14 }, 60)
    expect(seen.way).toBeLessThan(0.6 * free.way)
  })

  describe("is the same on every screen", () => {
    const apart = (a: Vec, b: Vec) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
    const seen = (name: keyof typeof falls) => [240, 144, 60, 30].map(fps => watch(course, land, falls[name], fps, 3.6))
    for (const name of ["off the edge at speed", "over a rock in a tuck", "off the other rider"] as const) {
      it(`to the last finger, ${name}`, () => {
        const [first, ...others] = seen(name)
        for (const { last } of others) {
          expect(Math.max(...last.places.map((p, i) => apart(p, first!.last.places[i]!)))).toBeLessThan(0.01)
        }
      })
    }
    // A slow screen sees fewer places of a moving car, and a body that bounces off it makes more of that.
    for (const name of ["into the front of a wagon", "into the side of a wagon"] as const) {
      it(`but for a step, ${name}`, () => {
        const [first, ...others] = seen(name)
        for (const { end } of others) expect(apart(end, first!.end)).toBeLessThan(0.8)
      })
    }
  })

  it("ends at a wall of the land", () => {
    const { s, u } = { s: 820, u: 1.4 }
    const wall: Ground = {
      ...land,
      height: (x, z) => land.height(x, z) + 3 * smooth(s + 7, s + 7.6, land.near(x, z).s)
    }
    const seen = watch(course, wall, { cause: "rock", s, u, v: 20 }, 60)
    expect(seen.way).toBeLessThan(8)
    expect(seen.sunk[0]).toBeLessThan(0.05)
    expect(seen.trunk[0]).toBeLessThan(700)
    expect(seen.tremble).toBeLessThan(0.01)
  })
})

it("the solids of a car are as large as the car that is drawn", () => {
  for (const [name, { body }] of Object.entries({ wagon: wagon(), pickup: pickup(), van: van() })) {
    const boxes = outlines[name as keyof typeof outlines]
    const view = new DataView(body.vertices.buffer, body.vertices.byteOffset, body.vertices.byteLength)
    const points = Array.from({ length: body.vertices.byteLength / stride }, (_, i) =>
      [0, 4, 8].map(at => view.getFloat32(i * stride + at, true)))
    // Below the windows, where no mirror sticks out.
    const metal = points.filter(([, y]) => y! < 0.8)
    for (const axis of [0, 2] as const) {
      const [low, high] = [Math.min(...metal.map(p => p[axis]!)), Math.max(...metal.map(p => p[axis]!))]
      expect(Math.abs(low - Math.min(...boxes.map(([from]) => from[axis]))), name).toBeLessThan(0.06)
      expect(Math.abs(high - Math.max(...boxes.map(([, to]) => to[axis]))), name).toBeLessThan(0.06)
    }
  }
})

/** The rules and the picture as they run in the game: every tick a picture, and the fall begins in the one before. */
describe("a crash into a car in the rules", () => {
  type Crash = readonly [face: Face, how: string, rider: Partial<Rider>, car: Parameters<typeof met>[1][number]]
  const crashes: readonly Crash[] = [
    ["front", "head-on", { u: -1.5 }, { s: here + 12, direction: -1, v: 14 }],
    ["back", "into one that drives", { u: 1.8, v: 26 }, { s: here + 12, v: 13, paint: 3 }],
    ["back", "into one that is parked", { u: 1.8 }, { s: here + 12, paint: 2 }],
    ["side", "into its side", { u: -0.2, vu: -3.2 }, { s: here + 9, direction: -1, v: 13, paint: 1 }]
  ]
  for (const [face, how, rider, car] of crashes) {
    it.effect(`is one with the picture, ${how}`, () =>
      Effect.gen(function* () {
        const story = yield* met(rider, [car])
        const mind = mover(course.road, style)
        let bones: Skeleton | undefined
        let frame: Frame | undefined
        let body: Tumble | undefined
        let before: readonly CarState[] = []
        for (let i = 0; i < watched + 40; i++) {
          story.tick()
          const now = at(story)
          const { player, cars } = sceneOf(pick => pick(now), now, course, "1")
          const solids = solidsOf(course.road, cars, beside)
          if (player.fallen !== null) body ??= tumble(land, bones!, frame!, player, solidsOf(course.road, before, beside))
          const moment = body ? body.step(1 / 60, solids) : mind.step(player, 1 / 60, i === 0)
          before = cars
          bones = stand(moment)
          frame = moment.frame
          if (player.fallen !== null && player.fallen > 0.5) expect(deepest(bones, solids)[0]).toBeLessThan(0.05)
        }
        const [x, , z] = body!.middle()
        const lies = land.near(x, z)
        const { player } = at(story)
        expect(player.fallen?.met?.face).toBe(face)
        expect(Math.abs(lies.s - player.s)).toBeLessThan(5)
        expect(Math.abs(lies.u - player.u)).toBeLessThan(2.5)
      }))
  }
})
