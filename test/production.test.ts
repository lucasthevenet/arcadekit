import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { it } from "@effect/vitest"
import { Effect } from "effect"
import type { Profiler } from "@arcadekit/devtools"
import { budgets, sampler, violations, type Measurement } from "./production/metrics.ts"
import { recoverAssets } from "./production/recovery.ts"
import { checkReport, type Result } from "./production/evidence.ts"
import { summarize } from "./production/summary.ts"
import { targets } from "./production/targets.ts"

function tick(tick: number, ms = 2): Profiler.Tick {
  return {
    tick, ms, nodes: [], network: undefined,
    memory: { nodes: 1, entities: 4, slots: 12, columnBytes: 80, physicsBytes: 24, bodies: 2, contacts: 0 }
  }
}

function frame(tick: number, steps: number, intervalMs: number | null, dropped = 0): Profiler.Frame {
  return { tick, steps, intervalMs, dropped, drawMs: .5, backlog: 0 }
}

function report(ticks: Profiler.Tick[], frames: Profiler.Frame[], sampleErrors = 0): Profiler.Report {
  return {
    format: 3, ticks, frames, network: undefined,
    summary: { budgetMs: 16, meanMs: 0, p95Ms: 0, peakMs: 0, overBudget: 0, dropped: 0, sampleErrors }
  }
}

it("load sampler counts overlapping histories, redraws and catch-up frames exactly once", () => {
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

it("full-run percentiles use every sample, including tails from short periods", () => {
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

it("missing ticks, history rollover, sampling errors and display mismatches invalidate a run", () => {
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

it("performance limits reject incomplete and invalid data and bound active work independently", () => {
  assert.deepEqual(violations(period, 1), [])
  for (const invalid of [
    { ticks: 56 }, { dropped: 1 }, { frames: 0 }, { elapsedMs: 999 }, { fps: Infinity }, { dropped: -1 },
    { p95StepMs: 17 }, { p95DrawMs: 17 }, { p95IntervalMs: 41, maxIntervalMs: 48 }, { maxIntervalMs: 1001 }
  ]) assert.ok(violations({ ...period, ...invalid }, 1).length > 0)
  assert.deepEqual(violations({ ...period, frames: 30, fps: 30, p95IntervalMs: 34, maxIntervalMs: 38 }, 1), [])
})

it.live("asset recovery evicts failed entries and releases every lease", () => Effect.gen(function*() {
  assert.deepEqual(yield* recoverAssets, { requests: 3, rejected: "integrity", leases: 0 })
}))

const hash = "644e27fd307bcaa2"
const result: Result = {
  seconds: 60, budgets, score: 40, bursts: 40, inputs: 2, resumes: 0,
  pointers: ["touch"], resizes: 2, rotations: 2,
  windows: Array.from({ length: 60 }, () => ({ ...period })),
  total: { ...period, frames: 3600, ticks: 3600, elapsedMs: 60_000 },
  assets: { requests: 3, rejected: "integrity", leases: 0 },
  replay: { tick: 96, hash },
  save: { rejected: "InvalidCheckpoint", revision: 1 }, graphics: "Restored"
}

it("browser evidence must match the Node recording, duration and expected input path", () => {
  checkReport(result, 60, hash, true)
  checkReport({ ...result, pointers: ["mouse"], rotations: 0, resizes: 0 }, 60, hash, false)
  assert.throws(() => checkReport(result, 60, hash, false))
  assert.throws(() => checkReport(result, 60, "wrong", true))
  assert.throws(() => checkReport(result, 300, hash, true))
  for (const invalid of [{ rotations: 1 }, { resizes: 0 }, { inputs: 1 }, { pointers: [] }]) {
    assert.throws(() => checkReport({ ...result, ...invalid }, 60, hash, true))
  }
})

it("incomplete data, failed recovery and budget violations fail the runner", () => {
  for (const invalid of [
    { windows: result.windows.slice(1) }, { total: { ...result.total, ticks: 3599 } },
    { total: { ...result.total, p95StepMs: 30 } }, { save: { ...result.save, revision: 2 } },
    { assets: { ...result.assets, leases: 1 } }
  ]) assert.throws(() => checkReport({ ...result, ...invalid }, 60, hash, true))
})

const rows = targets.map(({ id }) => ({ target: id, passed: true, version: "123", results: result }))

it("Actions reports both emulation profiles and measured values for each engine", () => {
  const { passed, markdown } = summarize(rows, rows, 60)
  assert.ok(passed)
  assert.match(markdown, /Pixel 5 emulation/)
  assert.match(markdown, /iPhone 13 emulation/)
  assert.equal(markdown.match(/3600 \| 0 \| 60\.0/g)?.length, targets.length)
  assert.doesNotMatch(markdown, /Missing/)
})

it("Actions keeps failing measurements and distinguishes missing, rejected and partial runs", () => {
  const load = rows.slice(0, -1)
  const failed = { ...load[0]!, passed: false, error: "bad <frame> | stalled" }
  const report = summarize(rows.slice(1), [failed, ...load.slice(1)], 60)
  assert.equal(report.passed, false)
  assert.match(report.markdown, /Missing \| Failed \| 3600/)
  assert.match(report.markdown, /bad &lt;frame&gt; &#124; stalled/)
  assert.match(report.markdown, /ios-emulated \/ load\nMissing result/)
  assert.equal(summarize(rows, rows, 300).passed, false)
  assert.equal(summarize(rows, rows.map(({ target }) => ({ target, passed: true })), 60).passed, false)
  assert.equal(summarize([], [], 60).passed, false)
})

it("CI runs every target", () => {
  const workflow = readFileSync(".github/workflows/production-validation.yml", "utf8")
  assert.deepEqual([...workflow.matchAll(/\{ target: ([\w-]+),/g)].map(match => match[1]), targets.map(({ id }) => id))
})

it("a run of one target reports that target and asks for no other", () => {
  const webkit = rows.filter(row => row.target === "webkit")
  const { passed, markdown } = summarize(webkit, webkit, 60, "webkit")
  assert.ok(passed)
  assert.equal(markdown.match(/3600 \| 0 \| 60\.0/g)?.length, 1)
  assert.equal(summarize([], webkit, 60, "webkit").passed, false)
})
