import assert from "node:assert/strict"
import { budgets, validMeasurement, violations, type Measurement } from "../../examples/validation/metrics.ts"

interface Evidence {
  readonly format: number
  readonly build: string
  readonly browser: string
  readonly webdriver: boolean
  readonly seconds: number
  readonly failures: string[]
  readonly skipped: number
  readonly pointers: string[]
  readonly rotations: number
  readonly resizes: number
  readonly result: {
    readonly seconds: number
    readonly failures: string[]
    readonly budgets: typeof budgets
    readonly total: Measurement
    readonly windows: Measurement[]
    readonly score: number
    readonly bursts: number
    readonly inputs: number
    readonly resumes: number
    readonly assets: { requests: number, rejected: string, leases: number }
    readonly save: { rejected: string, revision: number }
    readonly replay: { tick: number, hash: string }
    readonly graphics: string
  }
}

export function buildId(html: string) {
  const id = html.match(/<main data-build="([^"]+)">/)?.[1]
  assert.ok(id, "Missing validation build ID")
  return id
}

/** Recompute the budget checks from exported measurements, including on the device collection path. */
export function checkReport(data: Evidence, build: string, seconds: number) {
  assert.equal(data.format, 1, "Unknown report format")
  assert.equal(data.build, build, "Report came from a different validation build")
  assert.equal(data.seconds, seconds)
  assert.deepEqual(data.failures, [])
  const { result } = data
  assert.deepEqual(result.failures, [])
  assert.deepEqual(result.budgets, budgets)
  assert.equal(result.seconds, seconds)
  assert.deepEqual(result.assets, { requests: 3, rejected: "integrity", leases: 0 })
  assert.deepEqual(result.save, { rejected: "InvalidCheckpoint", revision: 1 })
  assert.equal(result.replay.tick, 96)
  assert.match(result.replay.hash, /^[a-f0-9]{16}$/)
  assert.ok(["Restored", "WebGL 2 unavailable", "Loss extension unavailable"].includes(result.graphics))
  assert.equal(data.skipped, result.graphics === "Restored" ? 0 : 1)
  assert.ok(result.score > 0 && result.bursts >= 2, "Missing physics workload")
  const { windows, total } = result
  assert.deepEqual(violations(total, seconds), [])
  assert.ok(Array.isArray(windows) && windows.length && windows.every(validMeasurement), "Missing or invalid measurement windows")
  for (const key of ["ticks", "frames", "dropped"] as const) {
    assert.equal(windows.reduce((n, item) => n + item[key], 0), total[key], "Inconsistent " + key)
  }
  const elapsed = windows.reduce((n, item) => n + item.elapsedMs, 0)
  assert.ok(Math.abs(elapsed - total.elapsedMs) < .01, "Inconsistent duration")
  assert.equal(Math.max(...windows.map(item => item.maxIntervalMs)), total.maxIntervalMs, "Inconsistent longest frame")
  assert.equal(total.fps, total.frames * 1000 / total.elapsedMs)
  return result
}

export type Platform = "desktop" | "android" | "ios"

// A reviewer supplies the physical device category. The report can disprove a claim, never prove it.
export function checkDevice(data: Evidence, build: string, platform: Platform) {
  assert.equal(data.webdriver, false, "Automation cannot count as a manual run")
  assert.doesNotMatch(data.browser, /Headless/i)
  assert.ok(data.seconds === 60 || data.seconds === 300, "Run at least a minute")
  const result = checkReport(data, build, data.seconds)
  assert.equal(data.skipped, 0, "Incomplete recovery coverage")
  assert.equal(result.graphics, "Restored")
  assert.ok(Number.isSafeInteger(result.inputs) && result.inputs > 0 && Array.isArray(data.pointers), "Missing game input")
  if (platform === "desktop") {
    assert.doesNotMatch(data.browser, /Android|iPhone|iPod|iPad|Mobile/i)
    assert.ok(data.pointers.includes("mouse"), "Click the board during the run")
  } else {
    if (platform === "android") assert.match(data.browser, /Android.+Chrome\//)
    else assert.match(data.browser, /(?:iPhone|iPad|Macintosh).+Version\/.+Mobile\/.+Safari\//)
    assert.ok(data.pointers.includes("touch"), "Tap the board during the run")
    assert.ok(data.resizes > 0 && data.rotations > 0, "Rotate the phone during the run")
    assert.ok(result.resumes > 0, "Switch apps and resume the game during the run")
  }
  return result
}
