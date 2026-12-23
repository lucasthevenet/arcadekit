import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Player } from "arcadekit"
import { Animation } from "arcadekit/animation"
import { Story } from "arcadekit/testing"
import { end, flight, Jump, Post, PostLogic } from "../examples/animation/animation.ts"

const sheet = Animation.sheet({ width: 32, height: 16, columns: 3, rows: 2, margin: 1, spacing: 2 })
const pet = Animation.define({
  name: "Pet", initial: "Idle", sheet, clips: {
    Idle: { frames: [0, { frame: 1, ticks: 1 }], ticks: 3, on: { Run: { to: "Run", blend: 4 } },
      markers: [{ name: "Blink", tick: 3 }, { name: "End", tick: 4 }] },
    Run: { frames: [2, 3], ticks: 4, on: { Sit: { to: "Sit", blend: 2 } }, next: "Idle" },
    Sit: { frames: [4, 5], loop: false, markers: [{ name: "Rest", tick: 2 }, { name: "End", tick: 2 }] }
  }
})

it("atlas geometry includes margins and spaces and rejects cells outside the grid", () => {
  assert.deepEqual(sheet.frame(0), [1, 1, 32, 16])
  assert.deepEqual(sheet.frame(5), [69, 19, 32, 16])
  assert.deepEqual([sheet.width, sheet.height], [102, 36])
  for (const n of [-1, 6, 1.5]) assert.throws(() => sheet.frame(n))
})

it("variable-duration frames and markers follow tick boundaries regardless of sampling", () => {
  let s = pet.initial()
  const fired: string[] = [], frames: number[] = []
  for (let i = 0; i < 8; i++) {
    for (const a of [0, .4, .8, 1]) pet.sample(s, a)
    frames.push(pet.sample(s)[0]!.frame)
    const result = pet.step(s)
    fired.push(...result.markers)
    s = result.state
  }
  assert.deepEqual(frames, [0, 0, 0, 1, 0, 0, 0, 1])
  assert.deepEqual(fired, ["Blink", "End", "Blink", "End"])
  assert.equal(s.cycle, 2)
  assert.equal(pet.duration("Idle"), 4)
})

it("a mid-fade interruption preserves visible weights and resumes exactly from a save", () => {
  const run = pet.send(pet.initial(), "Run")
  assert.deepEqual(pet.sample(run), pet.sample(pet.initial()))
  const half = pet.step(pet.step(run).state).state
  assert.deepEqual(pet.sample(half).map(l => l.weight), [.5, .5])
  const sit = pet.send(half, "Sit")
  assert.deepEqual(pet.sample(sit), pet.sample(half))
  const mid = pet.step(sit).state
  assert.deepEqual(pet.sample(mid).map(l => l.weight), [.25, .25, .5])
  const saved = Schema.decodeUnknownSync(pet.schema)(JSON.parse(JSON.stringify(mid)))
  const result = pet.step(saved)
  assert.deepEqual(result, pet.step(mid))
  assert.deepEqual(result.markers, ["Rest", "End"])
  assert.equal(result.completed, "Sit")
  assert.equal(pet.finished(result.state), true)
  assert.deepEqual(pet.step(result.state), { state: result.state, markers: [], completed: null })
  assert.deepEqual(pet.sample(result.state), [{ clip: "Sit", frame: 5, weight: 1 }])
  assert.equal(pet.play(result.state, "Sit"), result.state)
  assert.equal(pet.play(result.state, "Sit", { restart: true }).tick, 0)
})

it("unhandled signals do nothing, a completed clip follows its target, repeated interruption stays bounded", () => {
  let s = pet.initial()
  assert.equal(pet.send(s, "Sit"), s)
  s = pet.send(s, "Run")
  for (let i = 0; i < 8; i++) s = pet.step(s).state
  assert.deepEqual(s, pet.initial())
  for (let i = 0; i < 200; i++) {
    s = pet.step(pet.play(s, i % 2 ? "Idle" : "Run", { blend: 5 })).state
    assert.ok(pet.sample(s).length <= 2)
  }
  assert.ok(Schema.is(pet.schema)(s))
})

it("invalid transitions, clips, blend weights and cursors are rejected", () => {
  for (const clip of [{ frames: [] }, { frames: [6] }, { frames: [0], loop: true, next: "A" },
    { frames: [0], ticks: 0 }, { frames: [0], markers: [{ tick: 2, name: "Late" }] }]) {
    assert.throws(() => Animation.define({ name: "Invalid", sheet, initial: "A", clips: { A: clip as Animation.Clip<"A"> } }))
  }
  const start = pet.initial()
  assert.throws(() => pet.sample({ ...start, tick: 4 }))
  assert.throws(() => pet.sample(start, 1.01))
  assert.throws(() => pet.step({ ...start, blend: { elapsed: 1, ticks: 2, from: [{ clip: "Idle", frame: 0, weight: .1 }] } }))
})

it.effect("the catch marker awards each on-time letter once and rejects a second jump", () => Effect.gen(function*() {
  const story = yield* Story.simulate(PostLogic)
  const keeper = Player.Id.make("0")
  const ticks: number[] = []
  let seen = 0
  for (let i = 0; i < end; i++) {
    const jumping = i % flight === 26
    if (jumping) for (const message of [new Jump(), new Jump()]) story.submit(keeper, Post, message)
    story.tick()
    const facts = story.events.slice(seen)
    seen = story.events.length
    // The second jump of a tick lands mid-leap, so it is refused.
    if (jumping) assert.equal(facts[1]?.tag, "Busy")
    if (facts.some(fact => fact.tag === "Delivered")) ticks.push(story.state.tick)
  }
  assert.equal(story.model(Post)?.score, 5)
  assert.deepEqual(ticks, [36, 108, 180, 252, 324])
}))
