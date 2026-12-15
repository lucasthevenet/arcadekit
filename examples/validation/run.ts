import { Effect, Stream } from "effect"
import { Game } from "arcadekit"
import { BrowserHost } from "arcadekit/browser"
import { Profiler } from "arcadekit/inspector"
import { Replay } from "arcadekit/replay"
import { Drop, pegDrop } from "../profiling.ts"
import { board } from "./board.ts"
import { budgets, sampler, violations, type Measurement } from "./metrics.ts"
import { recoverAssets, recoverGraphics, recoverSave } from "./recovery.ts"

export const phases = ["assets", "replay", "save", "graphics", "performance"] as const
export type Phase = typeof phases[number]
export interface Feedback {
  readonly start: (phase: Phase) => void
  readonly pass: (phase: Phase, detail: string, skipped?: boolean) => void
  readonly sample: (period: Measurement, elapsed: number) => void
  readonly score: (score: number, inputs: number) => void
}

function foreground(doc: Document) {
  const start = performance.now()
  let paused = doc.hidden ? start : undefined
  let hiddenMs = 0, resumes = 0
  function changed() {
    if (doc.hidden) paused ??= performance.now()
    else if (paused !== undefined) {
      hiddenMs += performance.now() - paused
      paused = undefined
      resumes++
    }
  }
  doc.addEventListener("visibilitychange", changed)
  return {
    elapsed: () => (paused ?? performance.now()) - start - hiddenMs,
    close: () => doc.removeEventListener("visibilitychange", changed),
    get resumes() { return resumes }
  }
}

export function validate(
  canvas: HTMLCanvasElement, image: HTMLCanvasElement, recording: string, seconds: number, ui: Feedback
) {
  return Effect.scoped(Effect.gen(function*() {
    ui.start("assets")
    if (!window.isSecureContext) throw new Error("Open this page over HTTPS or on localhost for Web Crypto access.")
    const assets = yield* recoverAssets
    ui.pass("assets", "Retry, integrity and cache cleanup")

    ui.start("replay")
    const scene = yield* pegDrop
    const tape = yield* Replay.decode(recording)
    const replay = yield* Replay.verify(Game.fromScene(scene), tape)
    const screen = board(scene, image)
    ui.pass("replay", `${replay.tick} ticks matched Node`)

    ui.start("save")
    const { latest, prior } = yield* recoverSave(replay.checkpoint)
    const rejected = yield* Effect.flip(BrowserHost.restore(screen, latest.value, canvas))
    if (rejected._tag !== "InvalidCheckpoint") throw new Error("Expected the damaged checkpoint to fail")
    for (let i = 0; i < 3; i++) {
      const handle = yield* BrowserHost.restore(screen, prior.value, canvas)
      if ((yield* handle.checkpoint) !== replay.checkpoint) throw new Error("Restore changed the checkpoint")
      yield* handle.stop
      if (canvas.hasAttribute("tabindex") || canvas.style.touchAction) throw new Error("Host did not release input")
    }
    ui.pass("save", "Previous revision restored 3 times")

    ui.start("graphics")
    const graphics = yield* recoverGraphics
    ui.pass("graphics", graphics === "Restored" ? "Context, resize and pixels restored" : graphics, graphics !== "Restored")

    ui.start("performance")
    const game = yield* BrowserHost.restore(screen, prior.value, canvas)
    canvas.focus({ preventScroll: true })
    const profile = yield* Profiler.attach(game, { maxTicks: 1024 })
    const samples = sampler(replay.tick)
    let inputs = 0, bursts = 0
    const events = yield* Effect.forkScoped(Stream.runForEach(game.events, ({ event }) => Effect.sync(() => {
      if (event._tag === "Released") {
        if (event.burst) bursts++
        else inputs++
      }
    })), { startImmediately: true })

    const clock = yield* Effect.acquireRelease(Effect.sync(() => foreground(canvas.ownerDocument)),
      clock => Effect.sync(clock.close))
    const burst = new Drop({ x: 5.6, burst: true })
    let nextBurst = replay.tick, captured = 0, lastTick = replay.tick
    const startScore = replay.state.model.score
    while (true) {
      const { tick, model } = yield* game.read(state => state)
      if (tick >= nextBurst) {
        yield* game.send(burst)
        nextBurst = tick + 90
      }
      const elapsed = clock.elapsed()
      ui.score(model.score - startScore, inputs)
      if (elapsed - captured >= 1000 || elapsed >= seconds * 1000) {
        const period = samples.capture(yield* profile.snapshot, elapsed)
        ui.sample(period, elapsed)
        captured = elapsed
        if (elapsed >= seconds * 1000) {
          lastTick = tick
          break
        }
      }
      yield* Effect.sleep(100)
    }
    const { total, windows } = samples.finish(lastTick)
    const score = yield* game.read(s => s.model.score - startScore)
    if (events.pollUnsafe() !== undefined) throw new Error("The score observer exited early")
    yield* game.stop
    if (canvas.hasAttribute("tabindex") || canvas.style.touchAction) throw new Error("Input leaked after shutdown")
    const failures = violations(total, seconds)
    if (score <= 0 || bursts < 2) failures.push("Physics workload did not progress")
    return {
      assets, replay: { tick: replay.tick, hash: replay.hash }, save: { rejected: rejected._tag, revision: prior.revision },
      graphics, seconds, budgets, total, windows, score, inputs, bursts, resumes: clock.resumes, failures
    }
  }))
}
