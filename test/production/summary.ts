import { appendFileSync, readFileSync } from "node:fs"
import type { Result } from "./evidence.ts"
import { budgets, validMeasurement } from "./metrics.ts"
import { targets } from "./targets.ts"

interface Row {
  readonly target: string
  readonly version?: string
  readonly passed: boolean
  readonly error?: string
  readonly results?: Partial<Pick<Result, "total" | "graphics" | "seconds">>
}

const browsers = { chromium: "Chromium", firefox: "Firefox", webkit: "WebKit" }

function number(value: number | undefined, decimals = 0) {
  return typeof value === "number" && Number.isFinite(value) ? value.toFixed(decimals) : "—"
}

function escape(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("|", "&#124;")
}

export function summarize(compatibility: readonly Row[], performance: readonly Row[], seconds: number, only?: string) {
  const failures: string[] = []
  function status(row: Row | undefined, target: string, suite: string, incomplete = false) {
    if (row?.passed === true && !incomplete) return "Passed"
    const reason = row?.error || (row ? "Incomplete result" : "Missing result")
    failures.push(`${target} / ${suite}\n${escape(reason.slice(0, 1500))}`)
    return row ? "Failed" : "Missing"
  }
  const lines = [
    `### Production validation · ${seconds} seconds per target`,
    "",
    "| Browser | Compatibility | Load | Ticks | Dropped | FPS | Step p95 (ms) | Draw p95 (ms) | Frame p95 (ms) | WebGL |",
    "| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |"
  ]
  for (const { id, engine, device } of targets.filter(target => !only || target.id === only)) {
    const match = compatibility.find(row => row.target === id)
    const load = performance.find(row => row.target === id)
    const result = load?.results
    const total = result?.total
    const version = escape(String(load?.version ?? match?.version ?? ""))
    const label = [browsers[engine], version, device && `(${device} emulation)`].filter(Boolean).join(" ")
    const cells = [
      label, status(match, id, "compatibility"),
      status(load, id, "load", !total || !validMeasurement(total) || result?.seconds !== seconds || !result.graphics),
      number(total?.ticks), number(total?.dropped), number(total?.fps, 1),
      number(total?.p95StepMs, 2), number(total?.p95DrawMs, 2), number(total?.p95IntervalMs, 1),
      escape(String(result?.graphics ?? "—"))
    ]
    lines.push("| " + cells.join(" | ") + " |")
  }
  lines.push("",
    "Compatibility covers replay, IndexedDB and 3D physics. Load covers asset and save recovery, 2D physics, input and rendering.",
    "",
    `Limits are at least ${budgets.minTicksPerSecond} ticks/s, at most ${budgets.maxDroppedFraction * 100}% dropped steps, ` +
    `${budgets.p95StepMs.toFixed(2)} ms each for step and draw p95, ${budgets.p95IntervalMs} ms frame p95 and ${budgets.maxIntervalMs} ms maximum interval.`,
    "",
    "The mobile profiles use emulation. Physical devices are unverified. See the **production-validation** artifacts for per-second measurements."
  )
  if (failures.length) lines.push("", "#### Failed or missing checks", "", "<pre>" + failures.join("\n\n") + "</pre>")
  return { markdown: lines.join("\n") + "\n", passed: failures.length === 0 }
}

function readRows(name: string): Row[] {
  try {
    const data = JSON.parse(readFileSync(`dist/validation/${name}.json`, "utf8"))
    if (Array.isArray(data.rows)) return data.rows.filter((row: Row) => typeof row?.target === "string")
  } catch (error) {
    console.error(String(error))
  }
  return []
}

if (import.meta.main) {
  const seconds = Number(process.argv[2] ?? 60)
  const only = process.env.VALIDATION_TARGET, suffix = only ? "-" + only : ""
  const report = summarize(readRows("compatibility" + suffix), readRows(`performance-${seconds}${suffix}`), seconds, only)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report.markdown)
  else process.stdout.write(report.markdown)
  if (!report.passed) process.exitCode = 1
}
