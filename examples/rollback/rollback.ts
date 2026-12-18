import { Effect } from "effect"
import { Tick } from "arcadekit"
import { Inspector, Profiler } from "arcadekit/inspector"
import { Multiplayer } from "arcadekit/multiplayer"
import { Dash, Race, Track } from "../multiplayer/multiplayer.ts"
import { draw } from "./rollback-track.ts"

const nextFrame = Effect.callback<number>(resume => {
  const id = requestAnimationFrame(now => resume(Effect.succeed(now)))
  return Effect.sync(() => cancelAnimationFrame(id))
})

/** A loopback link with adjustable one-way input delay. All three sessions use their own state. */
export const play = Effect.scoped(Effect.gen(function*() {
  const options = { maxPrediction: 24 }
  const host = yield* Multiplayer.host(Race, {}, { ...options, match: "demo", seed: 17 })
  const start = yield* host.snapshot("coral")
  const coral = yield* Multiplayer.client(Race, "coral", start, options)
  const mint = yield* Multiplayer.client(Race, "mint", yield* host.snapshot("mint"), options)
  const clock = Tick.driver(Track.spec.clock)
  const queue: Array<{ coral: string; mint: string; sentAt: number }> = []
  const traffic = Profiler.traffic()
  let rttMs: number | undefined
  yield* Inspector.mount(coral, {
    maxTicks: 300,
    profile: { network: () => ({ ...traffic.read(), queued: queue.length, ...(rttMs !== undefined && { rttMs }) }) }
  })
  const el = (id: string) => document.getElementById(id)!
  const delay = document.querySelector<HTMLInputElement>("#delay")!
  const step = document.querySelector<HTMLButtonElement>("#step")!
  const canvas = document.querySelector("canvas")!
  const ctx = canvas.getContext("2d")!
  let paused = false
  let steps = 0
  let dash = false
  let tick = 0
  const held = new Set<string>()
  const listeners = new AbortController()
  const signal = listeners.signal
  yield* Effect.addFinalizer(() => Effect.sync(() => listeners.abort()))

  function reset() {
    held.clear()
    dash = false
    clock.reset()
  }
  function toggle() {
    paused = !paused
    steps = 0
    step.disabled = !paused
    el("pause").textContent = paused ? "Resume" : "Pause"
    reset()
  }
  function labelDelay() {
    el("latency").textContent = Math.round(delay.valueAsNumber * 1000 / Track.spec.clock.hz) + " ms"
  }
  labelDelay()
  delay.addEventListener("input", labelDelay, { signal })
  el("pause").addEventListener("click", toggle, { signal })
  step.addEventListener("click", () => { steps++ }, { signal })
  window.addEventListener("blur", reset, { signal })
  document.addEventListener("visibilitychange", reset, { signal })
  window.addEventListener("keydown", event => {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    if (event.code === "Space" && !(event.target instanceof HTMLButtonElement)) {
      event.preventDefault()
      if (!event.repeat) dash = true
    } else if (event.code === "KeyD" || event.code === "KeyA") {
      held.add(event.code)
    }
  }, { signal })
  window.addEventListener("keyup", event => { held.delete(event.code) }, { signal })
  for (const key of ["KeyA", "KeyD"]) {
    const button = el(key)
    button.addEventListener("pointerdown", event => {
      button.setPointerCapture(event.pointerId)
      held.add(key)
    }, { signal })
    button.addEventListener("lostpointercapture", () => { held.delete(key) }, { signal })
  }
  el("dash").addEventListener("click", () => { dash = true }, { signal })

  const advance = Effect.gen(function*() {
    tick++
    const speed = held.has("KeyA") ? 0.125 : held.has("KeyD") ? 1 : 0.625
    if (dash) yield* coral.player.send(new Dash())
    dash = false
    if (tick % 145 === 45) yield* mint.player.send(new Dash())
    const a = yield* coral.step({ move: speed })
    const b = yield* mint.step({ move: tick % 120 < 60 ? 0.5 : 1 })
    traffic.packet("sent", a.packet)
    queue.push({ coral: a.packet, mint: b.packet, sentAt: performance.now() })
    yield* host.step()
    while (queue.length > delay.valueAsNumber) {
      const input = queue.shift()!
      yield* host.receive("coral", input.coral)
      yield* host.receive("mint", input.mint)
      const frame = yield* host.confirm()
      traffic.packet("received", frame)
      rttMs = performance.now() - input.sentAt
      yield* coral.receive(frame)
      yield* mint.receive(frame)
    }
  })

  yield* Effect.forever(Effect.gen(function*() {
    const now = yield* nextFrame
    const count = paused ? Math.min(1, steps) : clock.advance(now).steps
    if (paused) steps -= count
    for (let i = 0; i < count; i++) yield* advance
    const { predicted, confirmed, rollbacks, lastRollback } = yield* coral.read(s => s)
    draw(ctx, predicted, confirmed)
    el("predicted").textContent = String(predicted.tick)
    el("confirmed").textContent = String(confirmed.tick)
    el("count").textContent = String(rollbacks)
    el("last").textContent = lastRollback ? lastRollback.from + "–" + lastRollback.through : "—"
    for (const id of ["KeyA", "KeyD"]) el(id).classList.toggle("down", held.has(id))
  }))
}))
