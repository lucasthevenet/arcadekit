import { Cause, Effect, Exit, Stream } from "effect"
import { Simulation } from "arcadekit"
import { BrowserHost } from "arcadekit/browser"
import { Profiler } from "arcadekit/inspector"
import { Replay } from "arcadekit/replay"
import { Drop, pegDrop } from "../../examples/profiling.ts"
import { backdrop, board } from "./board.ts"
import { budgets, sampler } from "./metrics.ts"
import { recoverAssets, recoverGraphics, recoverSave } from "./recovery.ts"

export const progress = { running: false, inputs: 0 }
let active: AbortController | undefined

export function cancel() {
  active?.abort()
}

/** Playwright drives real canvas input concurrently with this scoped game. */
export async function run(recording: string, seconds: number) {
  if (active) throw new Error("A trial is already running")
  const canvas = document.querySelector("canvas")!
  const controller = active = new AbortController()
  const { signal } = controller
  const pointers = new Set<string>()
  let rotations = 0, resizes = 0
  progress.inputs = 0
  canvas.addEventListener("pointerdown", event => {
    if (event.isTrusted && progress.running) pointers.add(event.pointerType)
  }, { signal })
  window.addEventListener("resize", () => resizes++, { signal })
  matchMedia("(orientation: landscape)").addEventListener("change", () => rotations++, { signal })
  try {
    const exit = await Effect.runPromiseExit(validate(canvas, recording, seconds), { signal })
    if (Exit.isFailure(exit)) {
      if (signal.aborted && Cause.hasInterruptsOnly(exit.cause)) return null
      throw new Error(Cause.pretty(exit.cause))
    }
    return { ...exit.value, pointers: [...pointers], rotations, resizes }
  } finally {
    controller.abort()
    progress.running = false
    active = undefined
    if (canvas.hasAttribute("tabindex") || canvas.style.touchAction) throw new Error("Input leaked after shutdown")
  }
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

function validate(canvas: HTMLCanvasElement, recording: string, seconds: number) {
  return Effect.scoped(Effect.gen(function*() {
    const assets = yield* recoverAssets
    const scene = yield* pegDrop
    const tape = yield* Replay.decode(recording)
    const replay = yield* Replay.verify(Simulation.fromScene(scene), tape)
    const screen = board(scene, backdrop())

    const { latest, prior } = yield* recoverSave(replay.checkpoint)
    const rejected = yield* Effect.flip(BrowserHost.restore(screen, latest.value, canvas))
    if (rejected._tag !== "InvalidCheckpoint") throw new Error("Expected the damaged checkpoint to fail")
    for (let i = 0; i < 3; i++) {
      const handle = yield* BrowserHost.restore(screen, prior.value, canvas)
      if ((yield* handle.checkpoint) !== replay.checkpoint) throw new Error("Restore changed the checkpoint")
      yield* handle.stop
      if (canvas.hasAttribute("tabindex") || canvas.style.touchAction) throw new Error("Host did not release input")
    }
    const graphics = yield* recoverGraphics

    const game = yield* BrowserHost.restore(screen, prior.value, canvas)
    canvas.focus({ preventScroll: true })
    const profile = yield* Profiler.attach(game, { maxTicks: 1024 })
    const samples = sampler(replay.tick)
    let bursts = 0
    const events = yield* Effect.forkScoped(Stream.runForEach(game.events, ({ event }) => Effect.sync(() => {
      if (event._tag === "Released") {
        if (event.burst) bursts++
        else progress.inputs++
      }
    })), { startImmediately: true })

    const clock = yield* Effect.acquireRelease(Effect.sync(() => foreground(canvas.ownerDocument)),
      clock => Effect.sync(clock.close))
    const burst = new Drop({ x: 5.6, burst: true })
    let nextBurst = replay.tick, captured = 0, lastTick = replay.tick
    progress.running = true
    while (true) {
      const tick = yield* game.read(state => state.tick)
      if (tick >= nextBurst) {
        yield* game.send(burst)
        nextBurst = tick + 90
      }
      const elapsed = clock.elapsed()
      if (elapsed - captured >= 1000 || elapsed >= seconds * 1000) {
        samples.capture(yield* profile.snapshot, elapsed)
        captured = elapsed
        if (elapsed >= seconds * 1000) {
          lastTick = tick
          break
        }
      }
      yield* Effect.sleep(100)
    }
    const { total, windows } = samples.finish(lastTick)
    const score = yield* game.read(s => s.model.score - replay.state.model.score)
    if (events.pollUnsafe() !== undefined) throw new Error("The score observer exited early")
    yield* game.stop
    return {
      assets, replay: { tick: replay.tick, hash: replay.hash }, save: { rejected: rejected._tag, revision: prior.revision },
      graphics, seconds, budgets, total, windows, score, inputs: progress.inputs, bursts, resumes: clock.resumes
    }
  }))
}
