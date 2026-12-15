import assert from "node:assert/strict"
import { test } from "node:test"
import { Effect } from "effect"
import type { Profiler } from "arcadekit/inspector"
import { budgets, sampler, violations, type Measurement } from "../examples/validation/metrics.ts"
import { recoverAssets } from "../examples/validation/recovery.ts"
import { buildId, checkDevice, checkReport } from "./production/evidence.ts"

function tick(tick: number, ms = 2): Profiler.Tick {
  return {
    tick, ms, scenes: [], network: undefined,
    memory: { entities: 4, slots: 12, columnBytes: 80, physicsBytes: 24, bodies: 2, contacts: 0 }
  }
}

function frame(tick: number, steps: number, intervalMs: number | null, dropped = 0): Profiler.Frame {
  return { tick, steps, intervalMs, dropped, drawMs: .5, backlog: 0 }
}

function report(ticks: Profiler.Tick[], frames: Profiler.Frame[], sampleErrors = 0): Profiler.Report {
  return {
    format: 1, ticks, frames, network: undefined,
    summary: { budgetMs: 16, meanMs: 0, p95Ms: 0, peakMs: 0, overBudget: 0, dropped: 0, sampleErrors }
  }
}

test("load sampler counts overlapping histories, redraws and catch-up frames exactly once", () => {
  const stream = sampler(96)
  const first = frame(96, 0, null)
  const catchUp = frame(98, 2, 33, 1)
  const redraw = frame(98, 0, 9)
  stream.capture(report([tick(97), tick(98)], [first, catchUp, redraw]), 50)
  const period = stream.capture(report([tick(98), tick(99)], [catchUp, redraw, frame(99, 1, 11)]), 65)
  assert.equal(period.frames, 1)
  assert.equal(period.ticks, 1)
  assert.equal(period.elapsedMs, 15)
  assert.deepEqual(stream.finish(99).total, {
    elapsedMs: 65, frames: 4, ticks: 3, dropped: 1, fps: 4000 / 65, p95IntervalMs: 33,
    maxIntervalMs: 33, p95StepMs: 2, p95DrawMs: .5, peakEntities: 4, peakWorldBytes: 104, heapUsed: null
  })
})

test("full-run percentiles use every sample, including tails from short periods", () => {
  const stream = sampler(0)
  const first = frame(1, 1, 1100)
  stream.capture(report([tick(1, 90)], [first]), 1100)
  const ticks = Array.from({ length: 19 }, (_, i) => tick(i + 2))
  stream.capture(report(ticks, [first, ...ticks.map(t => frame(t.tick, 1, 16))]), 1410)
  const { windows, total } = stream.finish(20)
  assert.deepEqual(windows.map(w => w.p95StepMs), [90, 2])
  assert.equal(total.p95StepMs, 2)
  assert.equal(total.p95IntervalMs, 16)
  assert.equal(total.maxIntervalMs, 1100)
  assert.ok(violations(total, 1).includes("Display stalled for over one second"))
})

test("missing ticks, history rollover, sampling errors and display mismatches invalidate a run", () => {
  const stream = sampler(0)
  const start = frame(1, 1, null)
  stream.capture(report([tick(1)], [start]), 16)
  assert.throws(() => stream.capture(report([], [frame(1, 0, 1)]), 17), /fell out/)
  assert.throws(() => stream.capture(report([tick(3)], [start]), 17), /Missing simulation/)
  assert.throws(() => stream.capture(report([], [start], 1), 17), /sampling failed/)
  assert.throws(() => stream.capture(report([], [start]), 16), /did not advance/)
  assert.throws(() => stream.finish(2), /disagree/)
  stream.capture(report([tick(2)], [start]), 32)
  assert.throws(() => stream.finish(2), /disagree/)
})

const period: Measurement = {
  elapsedMs: 1000, frames: 60, ticks: 60, dropped: 0, fps: 60, p95IntervalMs: 17, maxIntervalMs: 24,
  p95StepMs: 2, p95DrawMs: 1, peakEntities: 105, peakWorldBytes: 72_000, heapUsed: null
}

test("performance limits reject incomplete and invalid data and bound active work independently", () => {
  assert.deepEqual(violations(period, 1), [])
  for (const invalid of [
    { ticks: 56 }, { dropped: 1 }, { frames: 0 }, { elapsedMs: 999 }, { fps: Infinity }, { dropped: -1 },
    { p95StepMs: 17 }, { p95DrawMs: 17 }, { p95IntervalMs: 41, maxIntervalMs: 48 }, { maxIntervalMs: 1001 }
  ]) assert.ok(violations({ ...period, ...invalid }, 1).length > 0)
  assert.deepEqual(violations({ ...period, frames: 30, fps: 30, p95IntervalMs: 34, maxIntervalMs: 38 }, 1), [])
})

test("asset recovery evicts failed entries and releases every lease", async () => {
  assert.deepEqual(await Effect.runPromise(recoverAssets), { requests: 3, rejected: "integrity", leases: 0 })
})

function device() {
  const build = buildId('<main data-build="fixture">')
  return {
    build, format: 1, webdriver: false, seconds: 60, failures: [], skipped: 0,
    browser: "Android 15 Chrome/146.0", pointers: ["touch"], resizes: 2, rotations: 2,
    result: {
      seconds: 60, failures: [], budgets, score: 40, bursts: 40, inputs: 2, resumes: 1,
      windows: Array.from({ length: 60 }, () => ({ ...period })),
      total: { ...period, frames: 3600, ticks: 3600, elapsedMs: 60_000 },
      assets: { requests: 3, rejected: "integrity", leases: 0 },
      replay: { tick: 96, hash: "644e27fd307bcaa2" },
      save: { rejected: "InvalidCheckpoint", revision: 1 }, graphics: "Restored"
    }
  }
}

test("device evidence requires the same build, a manual run and matching input and lifecycle events", () => {
  const data = device()
  checkDevice(data, data.build, "android")
  checkDevice({ ...data, browser: "iPhone Version/18.0 Mobile/15E148 Safari/604.1" }, data.build, "ios")
  checkDevice({ ...data, browser: "Firefox/145.0", pointers: ["mouse"] }, data.build, "desktop")
  assert.throws(() => checkDevice(data, data.build, "desktop"))
  assert.throws(() => checkDevice(data, data.build, "ios"))
  assert.throws(() => checkDevice(data, "old", "android"), /build/)
  for (const invalid of [
    { webdriver: true }, { rotations: 0 }, { skipped: 1 }, { seconds: 8 }, { pointers: [] },
    { result: { ...data.result, resumes: 0 } }, { result: { ...data.result, inputs: 0 } }
  ]) assert.throws(() => checkDevice({ ...data, ...invalid }, data.build, "android"))
})

test("a green status cannot hide incomplete data, a failed recovery or a budget violation", () => {
  const data = device()
  const { result } = data
  for (const invalid of [
    { windows: result.windows.slice(1) }, { total: { ...result.total, ticks: 3599 } },
    { graphics: "WebGL 2 unavailable" }, { graphics: "Failed" },
    { total: { ...result.total, p95StepMs: 30 } }, { save: { ...result.save, revision: 2 } },
    { assets: { ...result.assets, leases: 1 } }
  ]) assert.throws(() => checkReport({ ...data, result: { ...result, ...invalid } }, data.build, 60))
})
