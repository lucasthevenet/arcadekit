import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect } from "effect"
import { Player } from "arcadekit"
import { Story } from "arcadekit/testing"
import { Boosted, CoolingDown, Empty, Finished, Pad, RaceGame, RaceOver } from "./fixtures/race/race.ts"

const you = Player.Id.make("0")
const rival = Player.Id.make("1")

const start = (runId: string) => Effect.gen(function*() {
  const story = yield* Story.simulate(RaceGame, { props: { runId }, roster: [you, rival], seed: 9 })
  return {
    story,
    get now() { return story.read(race => race.now) },
    /** Run some ticks with these players boosting in the first one, and hand back what the race announced. */
    run(ticks = 1, ...boosting: readonly Player.Id[]) {
      const before = story.emitted.length
      for (const player of boosting) story.raise(player, Pad.Boost)
      for (let i = 0; i < ticks; i++) {
        story.tick()
        const { charges, distance, finished } = this.now
        assert.ok(charges >= 0 && charges <= 2 && distance >= 0 && distance <= 100)
        assert.equal(finished, distance === 100)
      }
      return story.emitted.slice(before).map(fact => fact.message)
    }
  }
})

it.effect("a boost is legal on the exact cooldown boundary", () => Effect.gen(function*() {
  const race = yield* start("r7")
  assert.deepEqual(race.run(1, you), [new Boosted({ readyAt: 31 })])
  assert.deepEqual([race.now.distance, race.now.charges], [13, 1])
  assert.deepEqual(race.run(1, you), [new CoolingDown({ remaining: 29 })])
  assert.deepEqual([race.now.distance, race.now.charges], [14, 1])
  assert.deepEqual(race.run(28), [])
  assert.deepEqual(race.run(1, you), [new Boosted({ readyAt: 61 })])
  assert.deepEqual([race.now.distance, race.now.charges], [55, 0])
  assert.deepEqual(race.run(1, you), [new Empty()])
  assert.deepEqual(race.run(44), [new Finished({ runId: "r7", ticks: 76 })])
  assert.deepEqual([race.now.distance, race.now.finished], [100, true])
  assert.deepEqual(race.run(1, you), [new RaceOver()])
  assert.equal(race.now.ticks, 76)
}))

it.effect("a tick takes one boost, however many players press it", () => Effect.gen(function*() {
  const race = yield* start("same-tick")
  const before = race.now
  assert.deepEqual(race.run(1, rival, you), [new Boosted({ readyAt: 31 })])
  assert.equal(race.now.charges, 1)
  assert.equal(before.charges, 2)
}))

it.effect("an overshoot announces both facts in order and stops at the line", () => Effect.gen(function*() {
  const race = yield* start("late")
  assert.deepEqual(race.run(97), [])
  assert.deepEqual(race.run(1, you), [new Boosted({ readyAt: 128 }), new Finished({ runId: "late", ticks: 98 })])
  assert.equal(race.now.distance, 100)
}))

// 5,565 schedules in all. The slices are of about equal size, so a slow machine stays inside the limit of one test.
it.effect.each([[1, 14], [15, 30], [31, 50], [51, 105]] as const)(
  "every two-boost schedule from tick %i to %i agrees with an arithmetic oracle across a checkpoint", ([from, to]) => Effect.gen(function*() {
  for (let a = from; a <= to; a++) {
    // A story keeps every frame it ran, so one for the whole grid would hold over half a million.
    const { story } = yield* start("grid")
    const beginning = story.checkpoint()
    for (let b = a; b <= 105; b++) {
      // A boost saves twelve ticks unless it crosses the line immediately.
      const first = a <= 100
      const afterFirst = first ? Math.max(88, a) : 100
      const second = first && b >= a + 30 && b <= afterFirst
      const finish = second ? Math.max(76, b) : afterFirst
      const saveAt = 1 + (27 * a + 13 * b) % 104
      story.restore(beginning)
      const before = story.emitted.length
      for (let t = 1; t <= 105; t++) {
        if (t === a || t === b) story.raise(you, Pad.Boost)
        story.tick()
        if (t === saveAt) story.restore(story.checkpoint())
        const now = story.read(race => race.now)
        const n = Number(first && t >= a) + Number(second && t >= b)
        assert.equal(story.state.tick, t)
        assert.equal(now.charges, 2 - n)
        assert.equal(now.readyAt, n === 2 ? b + 30 : n === 1 ? a + 30 : 0)
        assert.equal(now.distance, Math.min(100, t + 12 * n))
        assert.equal(now.finished, t >= finish)
      }
      const finishes = story.emitted.slice(before).filter(fact => fact.tag === "Finished")
      assert.deepEqual(finishes.map(fact => (fact.message as Finished).ticks), [finish])
    }
  }
}))
