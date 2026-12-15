import type { Profiler } from "arcadekit/inspector"

// Budgets apply to the fixed workload on this page. A 30 Hz display can still run the 60 Hz simulation.
export const budgets = {
  tickHz: 60, minTicksPerSecond: 57, maxDroppedFraction: .01,
  p95StepMs: 1000 / 60, p95DrawMs: 1000 / 60, p95IntervalMs: 40, maxIntervalMs: 1000
} as const

export interface Measurement {
  readonly elapsedMs: number
  readonly frames: number
  readonly ticks: number
  readonly dropped: number
  readonly fps: number
  readonly p95IntervalMs: number
  readonly maxIntervalMs: number
  readonly p95StepMs: number
  readonly p95DrawMs: number
  readonly peakEntities: number
  readonly peakWorldBytes: number
  readonly heapUsed: number | null
}

function percentile(samples: number[]) {
  if (samples.length === 0) return 0
  samples.sort((a, b) => a - b)
  return samples[Math.ceil(samples.length * .95) - 1]!
}

function accumulator() {
  const steps: number[] = [], draws: number[] = [], intervals: number[] = []
  let dropped = 0, peakEntities = 0, peakWorldBytes = 0, heapUsed: number | null = null
  return {
    step(sample: Profiler.Tick) {
      if (sample.ms === null) throw new Error("Unmeasured local tick")
      steps.push(sample.ms)
      const memory = sample.memory
      peakEntities = Math.max(peakEntities, memory.entities)
      peakWorldBytes = Math.max(peakWorldBytes, memory.columnBytes + memory.physicsBytes)
      heapUsed = memory.heapUsed ?? null
    },
    draw(sample: Profiler.Frame) {
      draws.push(sample.drawMs)
      if (sample.intervalMs !== null) intervals.push(sample.intervalMs)
      dropped += sample.dropped
    },
    summarize(elapsedMs: number): Measurement {
      return {
        elapsedMs, frames: draws.length, ticks: steps.length, dropped, fps: draws.length * 1000 / elapsedMs,
        p95IntervalMs: percentile(intervals), maxIntervalMs: intervals.at(-1) ?? 0,
        p95StepMs: percentile(steps), p95DrawMs: percentile(draws), peakEntities, peakWorldBytes, heapUsed
      }
    }
  }
}

/** Read overlapping profiler snapshots. Keep only numeric costs for the fixed-duration trial. */
export function sampler(startTick: number) {
  const total = accumulator()
  const windows: Measurement[] = []
  let previous: Profiler.Frame | undefined
  let lastTick = startTick, lastElapsed = 0, presented = 0
  return {
    capture(report: Profiler.Report, elapsedMs: number) {
      if (report.summary.sampleErrors) throw new Error("Profiler sampling failed")
      if (elapsedMs <= lastElapsed) throw new Error("The measurement clock did not advance")
      const sample = accumulator()
      const index = previous ? report.frames.lastIndexOf(previous) : -1
      if (previous && index < 0) throw new Error("Display samples fell out of the profiler window")
      for (const frame of report.frames.slice(index + 1)) {
        total.draw(frame)
        sample.draw(frame)
        presented += frame.steps
        previous = frame
      }
      for (const tick of report.ticks) {
        if (tick.tick <= lastTick) continue
        if (tick.tick !== lastTick + 1) throw new Error("Missing simulation samples")
        total.step(tick)
        sample.step(tick)
        lastTick = tick.tick
      }
      const period = sample.summarize(elapsedMs - lastElapsed)
      windows.push(period)
      lastElapsed = elapsedMs
      return period
    },
    finish(endTick: number) {
      if (!lastElapsed || endTick !== lastTick || presented !== endTick - startTick) {
        throw new Error("Host, display and profiler tick counts disagree")
      }
      return { windows, total: total.summarize(lastElapsed) }
    }
  }
}

export function validMeasurement(data: Measurement) {
  const { elapsedMs, frames, ticks, dropped, fps, p95IntervalMs, maxIntervalMs, p95StepMs, p95DrawMs,
    peakEntities, peakWorldBytes, heapUsed } = data
  return elapsedMs > 0 && p95IntervalMs <= maxIntervalMs &&
    [frames, ticks, dropped, peakEntities, peakWorldBytes].every(n => Number.isSafeInteger(n) && n >= 0) &&
    [elapsedMs, fps, p95IntervalMs, maxIntervalMs, p95StepMs, p95DrawMs].every(n => Number.isFinite(n) && n >= 0) &&
    (heapUsed === null || (Number.isFinite(heapUsed) && heapUsed >= 0))
}

export function violations(data: Measurement, seconds: number): string[] {
  const errors: string[] = []
  const limits = budgets
  if (!validMeasurement(data)) errors.push("Invalid measurements")
  if (data.elapsedMs < seconds * 1000 || data.frames < 2 || data.ticks < 1) errors.push("Incomplete run")
  if (data.ticks * 1000 < data.elapsedMs * limits.minTicksPerSecond) errors.push("Simulation below 57 ticks/s")
  if (data.dropped > (data.ticks + data.dropped) * limits.maxDroppedFraction) errors.push("Over 1% dropped steps")
  if (data.p95StepMs > limits.p95StepMs) errors.push("Simulation p95 over budget")
  if (data.p95DrawMs > limits.p95DrawMs) errors.push("Draw p95 over budget")
  if (data.p95IntervalMs > limits.p95IntervalMs) errors.push("Frame interval p95 above 40 ms")
  if (data.maxIntervalMs > limits.maxIntervalMs) errors.push("Display stalled for over one second")
  return errors
}
