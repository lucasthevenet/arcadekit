import { describe, expect, it } from "@effect/vitest"
import { courses } from "../src/road/courses.ts"
import { sub } from "../src/world/mesh.ts"
import { boneIndex, type Bone } from "../src/world/rider/bones.ts"
import { mover, styles, type Style } from "../src/world/rider/motion.ts"
import type { Skeleton } from "../src/world/rider/pose.ts"
import type { RiderState } from "../src/world/scene.ts"
import { fidgeted, offDeck, offFoot, overlaps, ridden } from "./figure.ts"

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
