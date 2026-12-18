import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Cause, Effect, Exit } from "effect"
import { Story } from "arcadekit/testing"
import { Boost, Boosted, CoolingDown, Empty, Finished, Race, RaceOver } from "../examples/race/race.ts"

it.effect("a boost is legal on the exact cooldown boundary", () =>
  Effect.gen(function*() {
    const s = yield* Story.make(Race, { runId: "r7" }, { seed: 9 })
    s.send(new Boost()).step()
      .emitted(new Boosted({ readyAt: 31 }))
      .expect({ distance: 13, charges: 1 })
    s.send(new Boost()).step()
      .rejected(new CoolingDown({ remaining: 29 }))
      .expect({ distance: 14, charges: 1 })
    s.step(28).at(30).send(new Boost()).step()
      .emitted(new Boosted({ readyAt: 61 }))
      .expect({ distance: 55, charges: 0 })
    s.send(new Boost()).step().rejected(new Empty())
    s.step(44).at(76).emitted(new Finished({ ticks: 76 }))
      .expect({ distance: 100, finished: true })
    s.send(new Boost()).step().rejected(new RaceOver()).expectNoEvents()
  }))

it("two intents in a tick see each other's changes and get separate receipts", () => {
  const initial = Race.initial({ runId: "same-tick" })
  const first = new Boost()
  const second = new Boost()
  const { receipts, state } = Race.step(initial, { actions: [first, second] })
  assert.deepEqual(receipts, [
    { _tag: "Accepted", tick: 1, action: first, events: [new Boosted({ readyAt: 31 })] },
    { _tag: "Rejected", tick: 1, action: second, reason: new CoolingDown({ remaining: 30 }) }
  ])
  assert.equal(state.model.charges, 1)
  assert.equal(initial.model.charges, 2)
})

it("an overshoot emits both facts in order and clamps before checking invariants", () => {
  Story.start(Race, { runId: "late" }).step(97).send(new Boost()).step()
    .emitted(new Boosted({ readyAt: 128 }))
    .emitted(new Finished({ ticks: 98 }))
    .expect({ distance: 100 }).done()
})

it.effect("a successful story scope cannot leave work unobserved", () => Effect.gen(function*() {
  for (const [count, pattern] of [[0, /unprocessed actions/], [1, /unexpected events/]] as const) {
    const program = Effect.gen(function*() {
      const s = yield* Story.make(Race, { runId: "strict" })
      s.send(new Boost()).step(count)
    })
    const exit = yield* Effect.exit(Effect.scoped(program))
    assert.ok(Exit.isFailure(exit))
    assert.match(Cause.pretty(exit.cause), pattern)
  }
  const s = Story.start(Race, { runId: "refusal" })
  s.send(new Boost()).send(new Boost()).step().emitted(new Boosted({ readyAt: 31 }))
  assert.throws(() => s.done(), /unacknowledged rejections/)
}))

it("all 5,565 two-boost schedules agree with an arithmetic oracle across a checkpoint", () => {
  const boost = new Boost()
  const start = Race.initial({ runId: "grid" })
  for (let a = 1; a <= 105; a++) {
    for (let b = a; b <= 105; b++) {
      // A boost saves twelve ticks unless it crosses the line immediately.
      const first = a <= 100
      const afterFirst = first ? Math.max(88, a) : 100
      const second = first && b >= a + 30 && b <= afterFirst
      const finish = second ? Math.max(76, b) : afterFirst
      const saveAt = 1 + (27 * a + 13 * b) % 104
      let state = start
      const finishes = []
      for (let t = 1; t <= 105; t++) {
        const actions = t === a && t === b ? [boost, boost] : t === a || t === b ? [boost] : []
        const frame = Race.step(state, { actions })
        state = frame.state
        for (const event of frame.events) if (event._tag === "Finished") finishes.push(event.ticks)
        if (t === saveAt) state = Effect.runSync(Race.restore(Race.checkpoint(state)))
        const n = Number(first && t >= a) + Number(second && t >= b)
        assert.equal(state.tick, t)
        assert.equal(state.model.charges, 2 - n)
        assert.equal(state.model.readyAt, n === 2 ? b + 30 : n === 1 ? a + 30 : 0)
        assert.equal(state.model.distance, Math.min(100, t + 12 * n))
        assert.equal(state.model.finished, t >= finish)
      }
      assert.deepEqual(finishes, [finish])
    }
  }
})
