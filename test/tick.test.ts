/** The fixed-step clock every host drives its tree with. */
import { strict as assert } from "node:assert"
import { test } from "vitest"
import { Tick } from "arcadekit"

test("absolute time produces exactly 60 ticks at common refresh rates", () => {
  for (const fps of [30, 60, 90, 120, 144]) {
    const clock = Tick.driver(Tick.fixed(60))
    let ticks = 0
    for (let index = 0; index <= fps; index++) ticks += clock.advance(index * 1000 / fps).steps
    assert.equal(ticks, 60)
    clock.reset()
    ticks = 0
    const online = Tick.driver(Tick.fixed(60), { backlog: "retain" })
    let local = 0
    let dropped = 0
    for (let index = 0; index <= fps * 2; index++) {
      const time = index * 1000 / fps
      if (time > 300 && time < 600) continue
      const result = clock.advance(time)
      local += result.steps
      dropped += result.dropped
      ticks += online.advance(time).steps
    }
    assert.equal(ticks, 120)
    assert.equal(local + dropped, 120)
    assert.ok(dropped > 0)
  }
})

test("clock limits, reset and interpolation have explicit semantics", () => {
  assert.throws(() => Tick.fixed(0), RangeError)
  assert.throws(() => Tick.driver(Tick.fixed(60), { maxSteps: 1.5 }), RangeError)
  const clock = Tick.driver(Tick.fixed(60), { backlog: "retain", maxSteps: 2 })
  assert.equal(clock.advance(500).steps, 0)
  assert.deepEqual(clock.advance(575), { steps: 2, backlog: 2, dropped: 0, alpha: 1 })
  assert.deepEqual(clock.advance(575), { steps: 2, backlog: 0, dropped: 0, alpha: 0.5 })
  assert.throws(() => clock.advance(560), RangeError)
  clock.reset()
  assert.deepEqual(clock.advance(2), { steps: 0, backlog: 0, dropped: 0, alpha: 0 })
})
