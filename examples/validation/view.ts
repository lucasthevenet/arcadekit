import { Cause, Effect, Exit } from "effect"
import { backdrop } from "./board.ts"
import { validate, phases, type Feedback, type Phase } from "./run.ts"
import { budgets, type Measurement } from "./metrics.ts"

declare const __RECORDING__: string

const el = (id: string) => document.getElementById(id)!
const text = (id: string, label: string) => { el(id).textContent = label }
const canvas = document.querySelector<HTMLCanvasElement>("#board")!
const chart = document.querySelector<HTMLCanvasElement>("#chart")!
const link = document.querySelector<HTMLAnchorElement>("#export")!
const controls = document.querySelector("fieldset")!
const start = document.querySelector("button")!
const backdropImage = backdrop()
const hints = phases.map(key => el(key).querySelector("p")!.textContent)
const agent = navigator.userAgent
const engine = agent.match(/(Firefox|Chrome|Edg|CriOS|FxiOS)\/(\d+)/)
text("engine", engine ? engine[1] + " " + engine[2] :
  agent.includes("Safari") ? "Safari " + (agent.match(/Version\/([\d.]+)/)?.[1] ?? "") : "Browser")

let active: AbortController | undefined
let url: string | undefined
let running: Phase = "assets"
let completed = 0
let durations: number[] = []

function phase(key: Phase, status: string, detail: string, index = phases.indexOf(key)) {
  const row = el(key)
  row.dataset.state = status
  row.querySelector("p")!.textContent = detail
  row.querySelector("small")!.textContent = status
  row.querySelector("i")!.textContent = status === "Pass" ? "✓" : status === "Fail" ? "!" : String(index + 1)
}

function reset() {
  if (url) URL.revokeObjectURL(url)
  url = undefined
  link.removeAttribute("href")
  link.setAttribute("aria-disabled", "true")
  el("problem").hidden = true
  completed = 0
  durations = []
  el("progress").style.width = "0%"
  text("elapsed", "0 of 5 passed")
  phases.forEach((key, index) => phase(key, "", hints[index]!, index))
  for (const id of ["fps", "tick", "interval", "dropped"]) text(id, "—")
  text("inputs", "0")
  text("score", "000000")
  text("hint", "Marbles drop automatically during the load test.")
  chart.getContext("2d")!.clearRect(0, 0, chart.width, chart.height)
  canvas.getContext("2d")!.drawImage(backdropImage, 0, 0, canvas.width, canvas.height)
}

function plot(ms: number) {
  durations.push(ms)
  const ctx = chart.getContext("2d")!
  const { width, height } = chart
  ctx.clearRect(0, 0, width, height)
  const stride = width / Math.max(durations.length, 30)
  for (const [i, value] of durations.entries()) {
    ctx.fillStyle = value > budgets.p95IntervalMs ? "#e97142" : "#1c9e87"
    ctx.fillRect(i * stride, height, Math.max(1, stride - 1), -Math.min(height, value))
  }
}

function metrics(sample: Measurement) {
  text("fps", sample.fps.toFixed(1))
  text("tick", sample.p95StepMs.toFixed(2))
  text("interval", sample.p95IntervalMs.toFixed(1))
  text("dropped", String(sample.dropped))
}

function status(state: string, label: string) {
  document.body.dataset.state = state
  text("status", label)
}

function problem(message: string) {
  text("problem", message)
  el("problem").hidden = false
  phase(running, "Fail", "See details below")
  status("failed", "Failed")
}

const size = () => ({ width: innerWidth, height: innerHeight, pixelRatio: devicePixelRatio })

async function run() {
  if (active) return active.abort()
  reset()
  const controller = active = new AbortController()
  const seconds = Number(document.querySelector<HTMLInputElement>("input:checked")!.value)
  const started = new Date().toISOString()
  const display = size()
  const pointers = new Set<string>()
  let resizes = 0, rotations = 0, skipped = 0
  const landscape = matchMedia("(orientation: landscape)")
  const { signal } = controller
  canvas.addEventListener("pointerdown", event => {
    if (event.isTrusted && running === "performance") pointers.add(event.pointerType)
  }, { signal })
  window.addEventListener("resize", () => resizes++, { signal })
  landscape.addEventListener("change", () => rotations++, { signal })
  controls.disabled = true
  start.querySelector("span")!.textContent = "Stop"
  status("running", "Running")
  const feedback: Feedback = {
    start(key) {
      running = key
      phase(key, "Running", hints[phases.indexOf(key)]!)
      if (key === "performance") {
        text("hint", "Tap the board or press Space to add a marble.")
      }
    },
    pass(key, detail, skip) {
      if (skip) skipped++
      phase(key, skip ? "Skipped" : "Pass", detail)
      completed++
      text("elapsed", skipped ? (completed - skipped) + " passed · " + skipped + " skipped" : completed + " of 5 passed")
      el("progress").style.width = completed * 20 + "%"
    },
    score(score, inputs) {
      text("score", String(score).padStart(6, "0"))
      text("inputs", String(inputs))
    },
    sample(period, elapsed) {
      metrics(period)
      plot(period.p95IntervalMs)
      const time = Math.min(seconds, Math.floor(elapsed / 1000))
      phase("performance", "Running", time + " / " + seconds + " seconds")
      el("progress").style.width = (80 + 20 * time / seconds) + "%"
    }
  }
  try {
    const exit = await Effect.runPromiseExit(validate(canvas, backdropImage, __RECORDING__, seconds, feedback), { signal })
    if (signal.aborted) {
      reset()
      status("idle", "Stopped")
      return
    }
    const result = Exit.isSuccess(exit) ? exit.value : undefined
    const failures = Exit.isFailure(exit) ? [Cause.pretty(exit.cause).slice(0, 350)] : exit.value.failures
    const evidence = {
      format: 1, build: document.querySelector("main")!.dataset.build, started, seconds,
      browser: agent, webdriver: navigator.webdriver, display, endDisplay: size(),
      pointers: [...pointers], resizes, rotations, skipped, failures, result
    }
    link.href = url = URL.createObjectURL(new Blob([JSON.stringify(evidence, null, 2)], { type: "application/json" }))
    link.setAttribute("aria-disabled", "false")
    text("hint", "Run again to try a different duration.")
    if (result) metrics(result.total)
    if (failures.length) problem(failures.join(" · "))
    else if (result) {
      feedback.pass("performance", `${result.total.ticks.toLocaleString()} ticks in ${seconds} seconds`)
      status("passed", skipped ? "Passed with skips" : "Passed")
    }
  } finally {
    controller.abort()
    controls.disabled = false
    start.querySelector("span")!.textContent = "Run checks"
    active = undefined
  }
}
start.onclick = () => { void run().catch(error => problem(String(error))) }
reset()
status("idle", "Ready")
