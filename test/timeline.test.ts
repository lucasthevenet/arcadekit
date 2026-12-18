import { strict as assert } from "node:assert"
import { test } from "vitest"
import { Schema } from "effect"
import { Timeline, Tween } from "arcadekit/timeline"
import { Crossing } from "../examples/timeline/timeline.ts"

const { parallel, sequence, wait, cue } = Timeline
const { to } = Tween
const t = Timeline.define({
  name: "Gate", initial: { x: 0, y: 2 },
  timeline: sequence(cue("Start"), parallel(
    sequence(to("x", 10, 5), cue("Half"), wait(2), to("x", 20, 5)),
    sequence(wait(5), cue("Sound"), to("y", 0, 2))
  ), cue("Open", { onSkip: true }))
})

test("parallel branches join at the longest duration with stable cue ordering", () => {
  assert.equal(t.duration, 12)
  assert.deepEqual(t.at(0), { x: 0, y: 2 })
  assert.deepEqual(t.at(6), { x: 10, y: 1 })
  assert.deepEqual(t.at(7.5), { x: 11, y: 0 })
  assert.deepEqual(t.at(12), { x: 20, y: 0 })
  const half = t.advance(t.initial(), 5)
  assert.deepEqual(half.cues, ["Start", "Half", "Sound"])
  const end = t.advance(half.state, 99)
  assert.deepEqual(end.cues, ["Open"])
  assert.ok(end.completed)
  assert.deepEqual(t.advance(end.state), { state: end.state, cues: [], completed: false })
})

test("pause, resume, seek, skip and cancel keep cutscene cues explicit", () => {
  const paused = t.pause(t.initial())
  assert.equal(t.advance(paused).state, paused)
  assert.deepEqual(t.sample(paused, .75), t.at(0))
  const seek = t.seek(paused, 5)
  assert.equal(seek.status, "Paused")
  assert.deepEqual(t.sample(t.resume(seek), .5), t.at(5.5))
  assert.deepEqual(t.advance(t.resume(seek)).cues, [])
  const skipped = t.skip(paused)
  assert.deepEqual(skipped.cues, ["Open"])
  assert.deepEqual(t.skip(skipped.state).cues, [])
  const cancelled = t.cancel(seek)
  assert.equal(t.skip(cancelled).state, cancelled)
  assert.equal(t.advance(t.resume(cancelled)).state, cancelled)
  assert.throws(() => t.seek(seek, -1))
  assert.throws(() => t.sample({ ...paused, status: "Finished" }))
})

test("all easing functions preserve endpoints and invert cubic Bézier time", () => {
  for (const name of Object.keys(Tween.curves) as Array<keyof typeof Tween.curves>) {
    assert.equal(Tween.sample(1, 10, -.5, name), 1)
    assert.equal(Tween.sample(1, 10, 2, name), 10)
  }
  assert.ok(Math.abs(Tween.sample(0, 1, .25, [0, 0, .5, .5]) - .25) < 1e-8)
  assert.throws(() => to("x", 1, 0))
  assert.throws(() => Tween.sample(0, 1, .5, [1.1, 0, .5, .5]))
  assert.throws(() => Timeline.define({
    name: "Bad", initial: { x: 0 }, timeline: parallel(to("x", 5, 8), sequence(wait(4), to("x", 0, 4)))
  }), /Overlapping/)
})

test("one large advance and an interrupted, restored crossing agree", () => {
  const full = Crossing.advance(Crossing.initial(), Crossing.duration)
  let s = Crossing.initial()
  const all = []
  for (let i = 0; i < Crossing.duration; i++) {
    if (i === 166) s = Schema.decodeUnknownSync(Crossing.schema)(JSON.parse(JSON.stringify(s)))
    const result = Crossing.advance(s)
    all.push(...result.cues)
    s = result.state
  }
  assert.deepEqual(s, full.state)
  assert.deepEqual(all, ["At the dock", "Lanterns on", "Setting sail", "Harbor reached"])
  assert.deepEqual(full.cues, all)
  assert.deepEqual(Crossing.sample(s), Crossing.sample(Crossing.skip(Crossing.initial()).state))
})
