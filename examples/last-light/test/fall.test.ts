import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import type { Face, Rider } from "../src/ride/contract.ts"
import { watched } from "../src/ride/ride.ts"
import { laneOf } from "../src/ride/traffic.ts"
import { courses } from "../src/road/courses.ts"
import { ground, type Ground } from "../src/road/ground.ts"
import { place, smooth } from "../src/road/road.ts"
import { pickup } from "../src/world/car/pickup.ts"
import { van } from "../src/world/car/van.ts"
import { wagon } from "../src/world/car/wagon.ts"
import { boards } from "../src/world/loose/works.ts"
import { add, stride, sub, type Vec } from "../src/world/mesh.ts"
import { bars, limbs } from "../src/world/rider/bars.ts"
import { beside, laid, type Beside } from "../src/world/rider/beside.ts"
import { boneIndex, type Bone } from "../src/world/rider/bones.ts"
import { outlines, solidsOf, type Solid } from "../src/world/rider/solids.ts"
import type { CarState } from "../src/world/scene.ts"
import { themes } from "../src/world/themes.ts"
import { verge } from "../src/world/verge.ts"
import { balls, deepest, posture, style, sunk, watch, type Fall, type Report } from "./falls.ts"
import { drawn } from "./figure.ts"
import { at, here, met } from "./rides.ts"

const course = courses.coast
const land = ground(course)
const roadside = verge(course, themes.coast.roadside)
const near = beside({ course, ground: land, verge: roadside }, [], [])

/** The hardest a car brakes, in metres a second squared. */
const halt = 9
/** A car that brakes as hard as it can from the moment it has hit him. */
const braking = (car: Omit<CarState, "id" | "brake">) => (time: number, ...places: readonly Vec[]): readonly Solid[] => {
  const t = Math.min(time, car.v / halt)
  const brake = halt * (1 - Math.exp(-9 * t)) * Math.exp(-9 * (time - t))
  const s = car.s + car.direction * (car.v * t - (halt * t * t) / 2)
  return solidsOf(course.road, [{ ...car, id: 1, s, v: car.v - halt * t, brake }], near(...places))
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

  it("tells when his trunk comes down on the road", () => {
    for (const [name, fall] of Object.entries<Fall>(falls)) {
      let lands = Infinity
      const { landed } = watch(course, land, fall, 60, 3.2, (bones, time) => {
        const low = balls(bones).filter(({ bone }) => /pelvis|waist|ribs|chest/.test(bone))
          .some(({ p, radius }) => sunk(land, p, radius) > -0.01)
        if (low) lands = Math.min(lands, time)
      })
      expect(Math.abs(landed - lands), `${name}: ${landed}, ${lands}`).toBeLessThan(0.08)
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

  it("drops an arm or a leg that is still up once he lies, and does not lower it as if in water", () => {
    const limbs = ["handL", "handR", "foreL", "foreR", "shinL", "shinR", "footL", "footR"] as const
    const ways: readonly Fall[] = [
      { cause: "edge", s: 629, u: -3.9, v: 15, vu: -2, tuck: 1 },
      { cause: "edge", s: 827, u: -3.9, v: 21, vu: -1, tuck: 0.5 },
      { cause: "rider", s: 486, u: 1.5, v: 14, vu: 3, tuck: 0.25 },
      { cause: "rider", s: 684, u: 1.5, v: 20, vu: 2, tuck: 1 },
      { cause: "rider", s: 519, u: -1.5, v: 20, vu: -2, tuck: 1 },
      { cause: "rock", s: 277, u: -1.5, v: 16, vu: -1, tuck: 0.5 }
    ]
    for (const fall of ways) {
      const pictures: { readonly at: Vec; readonly high: (bone: Bone) => number }[] = []
      watch(course, land, fall, 60, 3.6, ({ places }) => {
        const high = (bone: Bone) => {
          const [x, y, z] = places[boneIndex[bone]]!
          return y - land.height(x, z)
        }
        pictures.push({ at: places[0]!, high })
      })
      const last = pictures.at(-1)!
      const slow = limbs.map(limb => pictures.filter(({ at, high }, i) => {
        const [before, then] = [pictures[i - 1], pictures[i - 6]]
        if (!before || !then) return false
        const [x, y, z] = sub(at, before.at)
        const lies = high("pelvis") < 0.35 && high("chest") < 0.45 && Math.hypot(x, y, z) * 60 < 0.8
        const sinks = (then.high(limb) - high(limb)) / 0.1
        return lies && high(limb) > last.high(limb) + 0.08 && sinks > 0.02 && sinks < 0.4
      }).length / 60)
      expect(Math.max(...slow), `${fall.cause} at ${fall.s}`).toBeLessThan(0.3)
    }
  })

  it("lies still in the end, also with an arm over the edge of something", () => {
    const [x, , z] = place(course.road, 741, -0.17)
    const slab = (turn: number): Solid => ({
      kind: "box", id: 1, grip: 0.7, at: [x, land.height(x, z) + 0.075, z], half: [0.6, 0.075, 0.3],
      axes: [[Math.cos(turn), 0, Math.sin(turn)], [0, 1, 0], [-Math.sin(turn), 0, Math.cos(turn)]]
    })
    for (let i = 0; i < 24; i++) {
      const fall: Fall = { cause: "rock", s: 731, u: 1.5, v: 12, vu: -2, tuck: 1, solids: () => [slab(i * 0.13)] }
      const { rested, tremble } = watch(course, land, fall, 60)
      expect(rested, `${i}`).toBeLessThan(3.6)
      expect(tremble, `${i}`).toBeLessThan(0.01)
    }
  })

  it("is pushed along by what still moves, picture by picture", () => {
    const fall: Fall = { cause: "rider", s: here, v: 14 }
    const { end } = watch(course, land, fall, 60)
    const from = land.near(end[0], end[2])
    const { heading } = course.road.at(from.s)
    /** It comes up the road at half a metre a second, until he has been pushed a good way. */
    const plough = (time: number): readonly Solid[] => {
      const [x, y, z] = place(course.road, from.s + 2.5 - Math.min(3, Math.max(0, time - 4) * 0.5), from.u)
      return [{
        kind: "box", id: 1, grip: 0.3, at: [x, y + 0.3, z], half: [2, 0.4, 0.4],
        axes: [[Math.cos(heading), 0, Math.sin(heading)], [0, 1, 0], [-Math.sin(heading), 0, Math.cos(heading)]]
      }]
    }
    let [last, most]: [Vec | undefined, number] = [undefined, 0]
    const pushed = watch(course, land, { ...fall, solids: plough }, 60, 11, ({ places }, time) => {
      const now = places[boneIndex.pelvis]!
      if (last && time > 4) most = Math.max(most, Math.hypot(...sub(now, last)))
      last = now
    })
    expect(from.s - land.near(pushed.end[0], pushed.end[2]).s).toBeGreaterThan(0.6)
    expect(most).toBeLessThan(0.04)
    // An arm that lies under him takes a moment to come free.
    expect(pushed.pressed[0]).toBeLessThan(0.12)
  })

  it("stays on this side of a guard rail", () => {
    for (const [s, v, vu] of [[620, 23, -6], [640, 17, -3], [225, 24, -4.5], [845, 21, -5]] as const) {
      const fall = watch(course, land, { cause: "edge", s, u: -3.75, v, vu, tuck: 0.3, solids: (_, ...places) => near(...places) }, 60)
      expect(faults(fall), `at ${s}`).toEqual([])
      expect(land.near(fall.end[0], fall.end[2]).u, `at ${s}`).toBeGreaterThan(-4.75)
    }
  })

  it("stops at a pole", () => {
    const [first] = roadside.poles
    const found = near(place(course.road, first!.s, first!.u)).find(solid => solid.kind === "capsule")!
    const [s, u] = [823, 1.4]
    const foot = place(course.road, s, u, -1)
    const pole: Solid = { ...found, from: foot, to: add(foot, [0, 10, 0]) }
    const seen = watch(course, land, { cause: "rock", s: s - 3, u, v: 14, solids: () => [pole] }, 60)
    expect(faults(seen)).toEqual([])
    const free = watch(course, land, { cause: "rock", s: s - 3, u, v: 14 }, 60)
    expect(seen.way).toBeLessThan(0.6 * free.way)
  })

  /** The deepest a body gets into some solids while it falls, how high it flies, and the report. */
  const thrown = (fall: Fall, solids: readonly Solid[]) => {
    let [most, high]: [readonly [number, string], number] = [[-1, ""], 0]
    const report = watch(course, land, { ...fall, solids: () => solids }, 60, 4.6, (bones, time) => {
      const deep = deepest(bones, solids)
      if (deep[0] > most[0]) most = [deep[0], `${deep[1]}@${time.toFixed(2)}`]
      const [x, y, z] = bones.places[boneIndex.pelvis]!
      high = Math.max(high, y - land.height(x, z))
    })
    return { most, high, report }
  }

  it("goes over a stone on the road, and never through it", () => {
    let over = 0
    for (const size of [0.2, 0.3, 0.47]) for (const u of [-0.2, 0, 0.2]) for (const v of [12, 20, 27]) {
      const [s, id] = [820, 3]
      const stone = { id, kind: "stone", s: s + size + 0.35, u: 1.4 + u, y: 0.88 * size, spin: 0, size } as const
      const solids = laid(course, { props: [stone], works: null })
      const { most, high, report } = thrown({ cause: "rock", s, u: 1.4, v }, solids)
      const what = `size ${size}, ${u} aside, ${v} m/s`
      expect(most[0], `${what}, ${most[1]}`).toBeLessThan(0.08)
      // Whoever stumbles does not fly like a ball.
      expect(high, what).toBeLessThan(2.5)
      expect(faults(report), what).toEqual([])
      if (land.near(report.end[0], report.end[2]).s > stone.s) over++
    }
    expect(over).toBeGreaterThan(20)
    expect(laid(course, { props: [{ id: 1, kind: "stone", s: 0, u: 0, y: 0, spin: 0, size: 0.1 }], works: null })).toEqual([])
  })

  it("stops at the boards of roadworks", () => {
    const works = 640
    const solids = laid(course, { props: [], works })
    for (const { s, u } of [boards.sign, boards.barrier]) for (const v of [12, 22]) {
      const fall = { cause: "edge", s: works + s - 0.12 * v, u: u - 0.24, v, vu: 2, tuck: 0.3 } as const
      const { most, report } = thrown(fall, solids)
      expect(most[0], `${s} at ${v}, ${most[1]}`).toBeLessThan(0.08)
      expect(faults(report), `${s} at ${v}`).toEqual([])
      expect(land.near(report.end[0], report.end[2]).s, `${s} at ${v}`).toBeLessThan(works + s + 1.5)
    }
  })

  it("over somebody who lies there does not end in him", () => {
    const { last } = watch(course, land, { cause: "rock", s: 820, u: 1.4, v: 14 }, 60)
    const lying = new Float32Array(16 * 8)
    bars(last, lying, 0)
    const [x, , z] = last.places[boneIndex.pelvis]!
    const { s, u } = land.near(x, z)
    for (const aside of [-0.3, 0, 0.3]) for (const v of [10, 20]) {
      const { most, report } = thrown({ cause: "rider", s: s - 1.4, u: u + aside, v }, limbs(lying, 0))
      expect(most[0], `${aside} at ${v}, ${most[1]}`).toBeLessThan(0.15)
      expect(deepest(report.last, limbs(lying, 0))[0], `${aside} at ${v}`).toBeLessThan(0.03)
      expect(report.sound && report.tremble < 0.01, `${aside} at ${v}`).toBe(true)
    }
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
    // A hand on the bonnet slides up to the windscreen and not into it.
    const out = (p: readonly number[]) =>
      Math.min(...boxes.map(([from, to]) => Math.max(...p.map((x, axis) => Math.max(from[axis]! - x, x - to[axis]!)))))
    const cabin = points.filter(([x, y]) => Math.abs(x!) < 0.6 && y! > 0.7 && y! < 1.4)
    expect(Math.max(...cabin.map(out)), name).toBeLessThan(0.1)
  }
})

/** The rules and the picture as they run in the game: every tick a picture, and the fall begins in the one before. */
describe("a crash in the rules", () => {
  it.effect("over a stone leaves the body near the place where the rules have it", () =>
    Effect.gen(function* () {
      for (const size of [0.2, 0.3, 0.47]) {
        const u = laneOf(1)
        const story = yield* met({}, [], {}, [{ s: here + 10, u, size }])
        const things: Beside = (...places) =>
          [...near(...places), ...laid(course, { props: at(story).props, works: null })]
        let tick = 0
        for (const { lies } of drawn(story, course, land, style, things)) {
          if (tick++ < watched + 40) continue
          const { player } = at(story)
          expect(player.fallen?.cause).toBe("rock")
          expect(Math.abs(lies!.s - player.s), `size ${size}`).toBeLessThan(5)
          expect(Math.abs(lies!.u - player.u), `size ${size}`).toBeLessThan(2.5)
          break
        }
      }
    }))

  type Crash = readonly [face: Face, how: string, rider: Partial<Rider>, car: Parameters<typeof met>[1][number]]
  const crashes: readonly Crash[] = [
    ["front", "head-on", { u: -1.5 }, { s: here + 12, direction: -1, v: 14 }],
    ["back", "into one that drives", { u: 1.8, v: 26 }, { s: here + 12, v: 13, paint: 3 }],
    ["back", "into one that is parked", { u: 1.8 }, { s: here + 12, paint: 2 }],
    ["side", "into its side", { u: -0.2, vu: -3.2 }, { s: here + 9, direction: -1, v: 13, paint: 1 }]
  ]
  for (const [face, how, rider, car] of crashes) {
    it.effect(`into a car is one with the picture, ${how}`, () =>
      Effect.gen(function* () {
        const story = yield* met(rider, [car])
        let tick = 0
        for (const { bones, solids, lies } of drawn(story, course, land, style, near)) {
          const { player } = at(story)
          if ((player.fallen?.ticks ?? 0) > 30) expect(deepest(bones, solids)[0]).toBeLessThan(0.05)
          if (tick++ < watched + 40) continue
          expect(player.fallen?.met?.face).toBe(face)
          expect(Math.abs(lies!.s - player.s)).toBeLessThan(5)
          expect(Math.abs(lies!.u - player.u)).toBeLessThan(2.5)
          break
        }
      }))
  }
})
