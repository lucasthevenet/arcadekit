import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import type { Rider } from "../src/ride/contract.ts"
import { Skater } from "../src/ride/controls.ts"
import { sceneOf } from "../src/ride/moment.ts"
import { carBody, laneOf, riderBody } from "../src/ride/traffic.ts"
import { courses } from "../src/road/courses.ts"
import { ground } from "../src/road/ground.ts"
import { sub, type Vec } from "../src/world/mesh.ts"
import { random } from "../src/world/noise.ts"
import { bars, limbs as limbsOf } from "../src/world/rider/bars.ts"
import { boneIndex, type Bone } from "../src/world/rider/bones.ts"
import { mover, stand, styles, type Style } from "../src/world/rider/motion.ts"
import type { Skeleton } from "../src/world/rider/pose.ts"
import { sunk, type Wall } from "../src/world/rider/walls.ts"
import type { RiderState } from "../src/world/scene.ts"
import { deepest } from "./falls.ts"
import { drawn, fidgeted, offDeck, offFoot, overlaps, ridden } from "./figure.ts"
import { at, here, me, met } from "./rides.ts"

const course = courses.coast
const limbs = ["foreL", "foreR", "handL", "handR", "shinL", "shinR", "head"] as const satisfies readonly Bone[]

const placed = (s: Skeleton, bone: Bone) => s.places[boneIndex[bone]]!

/** The worst of a whole ride: metres, and what they were. */
function worst(style: Style, ride: Iterable<RiderState>) {
  const { step } = mover(course.road, style)
  const most = { sunk: 0, what: "", sole: 0, foot: 0, jerk: 0, looks: 0 }
  let [last, before]: (Skeleton | undefined)[] = []
  let tick = 0
  for (const state of ride) {
    const { skeleton } = step(state, tick === 0 ? 0 : 1 / 60, tick === 0)
    if (last && before) {
      for (const limb of limbs) {
        const [a, b, c] = [placed(before, limb), placed(last, limb), placed(skeleton, limb)]
        most.jerk = Math.max(most.jerk, Math.hypot(...sub(sub(c, b), sub(b, a))))
      }
    }
    if (tick++ % 6 === 0) {
      const [first] = overlaps(skeleton)
      if (first && first.deep > most.sunk) [most.sunk, most.what] = [first.deep, `${first.pair}, look ${tick}`]
      most.sole = Math.max(most.sole, offDeck(skeleton))
      most.foot = Math.max(most.foot, offFoot(skeleton))
      most.looks++
    }
    before = last
    last = skeleton
  }
  return most
}

describe("a skater on his board", () => {
  for (const [name, style] of Object.entries<Style>(styles)) {
    for (const [effort, lane] of [[0.3, 1.8], [1, 1.1]] as const) {
      it(`keeps his limbs to himself and his feet on the deck, the ${name} at effort ${effort}`, () => {
        const most = worst(style, ridden(course, effort, lane))
        expect(most.looks).toBeGreaterThan(400)
        expect(most.sunk, most.what).toBeLessThan(0.04)
        expect(most.sole).toBeLessThan(0.006)
        expect(most.foot).toBeLessThan(0.001)
        expect(most.jerk).toBeLessThan(0.1)
      })
    }

    for (const seed of [7, 21]) {
      it(`does so with somebody at the controls who changes his mind all the time, the ${name}, seed ${seed}`, () => {
        const most = worst(style, fidgeted(course, seed, 60))
        // An arm on its way through may brush a leg for two or three pictures.
        expect(most.sunk, most.what).toBeLessThan(0.08)
        expect(most.sole).toBeLessThan(0.006)
        expect(most.foot).toBeLessThan(0.001)
        expect(most.jerk).toBeLessThan(0.2)
      })
    }
  }

  it("moves like nobody else on the same line", () => {
    const [mine, his] = [mover(course.road, styles.player), mover(course.road, styles.rival)]
    let [apart, looks, tick] = [0, 0, 0]
    for (const state of ridden(course, 0.7, 1.5)) {
      const dt = tick === 0 ? 0 : 1 / 60
      const [a, b] = [mine.step(state, dt, tick === 0).skeleton, his.step(state, dt, tick === 0).skeleton]
      if (tick++ % 30 > 0) continue
      const between = (bone: Bone) => Math.hypot(...sub(placed(a, bone), placed(b, bone)))
      apart += Math.max(between("handL"), between("handR"))
      looks++
    }
    expect(apart / looks).toBeGreaterThan(0.12)
  })
})

it("a knock shakes a skater, and does not put him elsewhere from one picture to the next", () => {
  for (const [name, style] of Object.entries<Style>(styles)) for (const tuck of [0, 1]) {
    // Wherever he is in his swaying when it comes.
    for (let calm = 60; calm < 105; calm++) {
      const { step } = mover(course.road, style)
      let last: Skeleton | undefined
      let most = 0
      for (let tick = 0; tick < calm + 20; tick++) {
        const { skeleton } = step({
          s: here + tick / 3, u: 1, v: 20, vu: 0, steer: 0, tuck, slide: 0, side: 1, carve: 0, strain: 0,
          sway: tick < calm ? 0 : 0.9, fallen: null, cause: null, finished: null
        }, tick === 0 ? 0 : 1 / 60, tick === 0)
        if (tick >= calm) {
          for (const bone of [...limbs, "pelvis", "chest"] as const) {
            most = Math.max(most, Math.hypot(...sub(placed(skeleton, bone), placed(last!, bone))))
          }
        }
        last = skeleton
      }
      expect(most, `${name}, tucked ${tuck}, after ${calm}`).toBeLessThan(0.05)
    }
  }
})

it.effect("two riders side by side keep out of each other", () =>
  Effect.gen(function* () {
    let beside = 0
    for (const ahead of [-0.6, 0, 0.5]) for (const side of [-1, 1]) for (const slide of [0, 1]) {
      const rider = { u: side * 0.4, slide, held: slide * 12 }
      const story = yield* met(rider, [], { s: here + ahead, u: -side * 0.4 })
      story.hold(me, Skater.Steer, -side)
      story.hold(me, Skater.Slide, slide === 1)
      const [mine, his] = [mover(course.road, styles.player), mover(course.road, styles.rival)]
      for (let tick = 0; tick < 90; tick++) {
        const now = at(story)
        const { player, rival } = sceneOf(pick => pick(now), now, course, "1")
        if (player.fallen !== null || !rival || rival.fallen !== null) break
        const [a, b] = ([[mine, player, rival], [his, rival, player]] as const)
          .map(([mind, own, other]) => stand(mind.step(own, tick === 0 ? 0 : 1 / 60, tick === 0, [], other)))
        const theirs = new Float32Array(16 * 8)
        bars(b!, theirs, 0)
        expect(deepest(a!, limbsOf(theirs, 0))[0], `${ahead} ${side} ${slide}, tick ${tick}`).toBeLessThan(0.01)
        if (Math.abs(rival.s - player.s) < 0.7 && Math.abs(rival.u - player.u) < 0.8) beside++
        story.tick()
      }
    }
    expect(beside).toBeGreaterThan(300)
  }))

it("whoever has a car beside him keeps out of its side, and may lean over its bonnet", () => {
  const bonnet: Wall = { out: [-1, 0, 0], side: -0.3, up: [0, 1, 0], top: 0.9, back: [0, 0, 1], middle: 0, half: 2, slope: 1 }
  expect(sunk(bonnet, [0.5, 0.6, 0], 0.1)).toBeCloseTo(0.3)
  expect(sunk(bonnet, [0.1, 0.6, 0], 0.1)).toBe(0)
  expect(sunk(bonnet, [0.5, 1.1, 0], 0.1)).toBe(0)
})

describe("a skater who steers into the side of a car", () => {
  const land = ground(course)
  const cars = { "going his way": [1, 16], "coming towards him": [-1, 14], parked: [1, 0] } as const
  type Pose = (side: -1 | 1) => Partial<Rider>
  const poses: Readonly<Record<string, Pose>> = {
    upright: () => ({}),
    "in a tuck": () => ({ tuck: 1 }),
    "with his back to it": side => ({ slide: 1, held: 12, side }),
    "with his front to it": side => ({ slide: 1, held: 12, side: side < 0 ? 1 : -1 }),
    "after a knock": () => ({ sway: 1 })
  }
  /** Starts a third to two thirds of a metre beside a car somewhere on the road, and steers for it. */
  const staged = (pick: () => number, [direction, speed]: readonly [-1 | 1, number], pose: Pose) =>
    Effect.gen(function* () {
      const [s, side, v] = [150 + pick() * 800, pick() < 0.5 ? -1 : 1, 17 + pick() * 6] as const
      const ahead = speed === 0 ? 4 + pick() * 5 : direction < 0 ? 8 + pick() * 8 : 1.5 - pick() * 2
      const u = laneOf(direction) + side * (carBody.wide + riderBody.wide + 0.3 + pick() * 0.3)
      const rider = { s, u, v, ...pose(side) }
      const car = { s: s + ahead, direction, v: speed, paint: Math.floor(pick() * 6) }
      const story = yield* met(rider, [car], { s: s + 170 })
      story.hold(me, Skater.Steer, -side)
      story.hold(me, Skater.Tuck, rider.tuck === 1)
      story.hold(me, Skater.Slide, rider.slide === 1)
      return story
    })

  for (const [name, style] of Object.entries<Style>(styles)) for (const [way, car] of Object.entries(cars)) {
    it.effect(`stays outside of one ${way} with every part of him, the ${name}`, () =>
      Effect.gen(function* () {
        const pick = random(5)
        let touches = 0
        for (const [how, pose] of Object.entries(poses)) for (let start = 0; start < 4; start++) {
          const story = yield* staged(pick, car, pose)
          const touched = () => at(story).player.fallen !== null || story.emitted.some(({ tag }) => tag === "Bumped")
          let [tick, after] = [0, 0]
          for (const { bones, solids } of drawn(story, course, land, style)) {
            const [deep, bone] = deepest(bones, solids)
            expect(deep, `${bone} of one ${how}, start ${start}, tick ${tick}`).toBeLessThan(0.03)
            after += touched() ? 1 : 0
            // A few of them are watched until they lie.
            if (after > (start < 2 ? 200 : 30) || (after === 0 && tick > 80)) break
            tick++
          }
          touches += after > 0 ? 1 : 0
        }
        expect(touches).toBeGreaterThan(15)
      }))
  }

  it.effect("draws his arm in as he comes out from behind one", () =>
    Effect.gen(function* () {
      const pick = random(4)
      for (let start = 0; start < 40; start++) {
        const [s, v, side] = [150 + pick() * 800, 12 + pick() * 8, pick() < 0.7 ? -1 : 1]
        const car = { s: s + carBody.long + riderBody.long + 0.5 + pick() * 2, v: v - pick() * 1.5 }
        const story = yield* met({ s, v, u: laneOf(1) + (pick() - 0.5) * 0.6 }, [car], { s: s + 170 })
        story.hold(me, Skater.Steer, side * (0.5 + 0.5 * pick()))
        let last: readonly Vec[] | undefined
        let tick = 0
        for (const { moment } of drawn(story, course, land, styles.player)) {
          if (tick++ > 80 || at(story).player.fallen) break
          const hands = [placed(moment.skeleton, "handL"), placed(moment.skeleton, "handR")]
          const moved = Math.max(...hands.map((hand, i) => Math.hypot(...sub(hand, last?.[i] ?? hand))))
          expect(moved, `start ${start}, tick ${tick}`).toBeLessThan(0.3)
          last = hands
        }
      }
    }))

  it.effect("lies where the rules let him lie, when it throws him off", () =>
    Effect.gen(function* () {
      const pick = random(9)
      const apart: number[] = []
      // The front of a car that comes towards him may throw a body anywhere.
      for (const car of [cars["going his way"], cars.parked]) for (let start = 0; start < 14; start++) {
        let tick = 0
        const story = yield* staged(pick, car, poses.upright!)
        for (const { lies } of drawn(story, course, land, styles.player)) {
          const { player } = at(story)
          // He lies still after three seconds, and whoever is up after two rides on.
          if (tick++ < 120 || (player.fallen && player.fallen.ticks < 180)) continue
          if (lies && player.fallen?.met) apart.push(Math.abs(lies.s - player.s))
          break
        }
      }
      expect(apart.length).toBeGreaterThan(14)
      expect(apart.filter(metres => metres < 4).length).toBeGreaterThan(0.75 * apart.length)
    }))
})
