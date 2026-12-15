import assert from "node:assert/strict"
import type { run } from "./load.browser.ts"
import { budgets, validMeasurement, violations } from "./metrics.ts"

export type Result = NonNullable<Awaited<ReturnType<typeof run>>>

/** Keep the budget and input assertions on the runner so a failing browser still returns its samples. */
export function checkReport(result: Result, seconds: number, hash: string, touch: boolean) {
  assert.equal(result.seconds, seconds)
  assert.deepEqual(result.budgets, budgets)
  assert.deepEqual(result.assets, { requests: 3, rejected: "integrity", leases: 0 })
  assert.deepEqual(result.save, { rejected: "InvalidCheckpoint", revision: 1 })
  assert.deepEqual(result.replay, { tick: 96, hash })
  assert.ok(["Restored", "WebGL 2 unavailable", "Loss extension unavailable"].includes(result.graphics))
  assert.ok(result.score > 0 && result.bursts >= 2, "Missing physics workload")
  assert.ok(result.inputs >= 2, "Missing input after a remount")
  assert.ok(result.pointers.includes(touch ? "touch" : "mouse"), "Missing pointer input")
  if (touch) assert.ok(result.rotations >= 2 && result.resizes >= 2, "Missing landscape or portrait resize")

  const { windows, total } = result
  const errors = violations(total, seconds)
  assert.equal(errors.length, 0, errors.join(", "))
  assert.ok(windows.length && windows.every(validMeasurement), "Missing or invalid measurement windows")
  for (const key of ["ticks", "frames", "dropped"] as const) {
    assert.equal(windows.reduce((n, item) => n + item[key], 0), total[key], "Inconsistent " + key)
  }
  const elapsed = windows.reduce((n, item) => n + item.elapsedMs, 0)
  assert.ok(Math.abs(elapsed - total.elapsedMs) < .01, "Inconsistent duration")
  assert.equal(Math.max(...windows.map(item => item.maxIntervalMs)), total.maxIntervalMs, "Inconsistent longest frame")
  assert.equal(total.fps, total.frames * 1000 / total.elapsedMs)
}
