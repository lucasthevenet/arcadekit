import { Cause, Effect, Exit } from "effect"
import { Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Profiler } from "arcadekit/inspector"
import { Replay } from "arcadekit/replay"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { pegDrop, settings } from "../../examples/profiling/profiling.ts"
import { services } from "../surfaces.ts"
import { backdrop, board, Burst, Pad } from "./board.ts"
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
  const element = document.querySelector<HTMLElement>("#game")!
  const controller = active = new AbortController()
  const { signal } = controller
  const pointers = new Set<string>()
  let rotations = 0, resizes = 0
  progress.inputs = 0
  element.addEventListener("pointerdown", event => {
    if (event.isTrusted && progress.running) pointers.add(event.pointerType)
  }, { signal })
  window.addEventListener("resize", () => resizes++, { signal })
  matchMedia("(orientation: landscape)").addEventListener("change", () => rotations++, { signal })
  try {
    const exit = await Effect.runPromiseExit(validate(element, recording, seconds), { signal })
    if (Exit.isFailure(exit)) {
      if (signal.aborted && Cause.hasInterruptsOnly(exit.cause)) return null
      throw new Error(Cause.pretty(exit.cause))
    }
    return { ...exit.value, pointers: [...pointers], rotations, resizes }
  } finally {
    controller.abort()
    progress.running = false
    active = undefined
    clean(element)
  }
}

/** A tree that stopped leaves its element as it found it. */
function clean(element: HTMLElement) {
  if (element.childNodes.length || element.getAttributeNames().join() !== "id") {
    throw new Error("The game leaked into its page: " + element.outerHTML.slice(0, 200))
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

function validate(element: HTMLElement, recording: string, seconds: number) {
  return Effect.scoped(Effect.gen(function*() {
    const assets = yield* recoverAssets
    const scenes = pegDrop(yield* Rapier2D.make(settings))
    const replay = yield* Replay.verify(scenes.PegDropLogic, yield* Replay.decode(recording))
    const start = replay.state.tick
    const image = backdrop()
    const open = (checkpoint: string) => Browser.attach(board(scenes, image, checkpoint), element, { actions: [Pad] })

    // A damaged save is refused by its own session. The page around it keeps running, and says why.
    const { latest, prior } = yield* recoverSave(replay.checkpoint)
    const rejected = yield* Effect.scoped(Effect.map(open(latest.value), ({ shell }) => [...shell.links.values()][0]!))
    if (rejected.status !== "rejected") throw new Error("Expected the damaged checkpoint to fail")
    clean(element)
    // The page opens the board and runs its next tick in one go, so that tick is what a restore is held to.
    const expected = Session.run(Session.local(scenes.PegDropLogic, { resume: replay.checkpoint }))
    yield* expected.tick()
    for (let i = 0; i < 3; i++) {
      yield* Effect.scoped(Effect.gen(function*() {
        const { shell } = yield* open(prior.value)
        if ([...shell.sessions.values()][0]!.checkpoint() !== expected.checkpoint()) {
          throw new Error("Restore changed the checkpoint")
        }
      }))
      clean(element)
    }
    const graphics = yield* recoverGraphics

    const game = yield* open(prior.value)
    const { shell } = game
    const session = [...shell.sessions.values()][0]!
    const profile = yield* Profiler.attach(game, { maxTicks: 1024 })
    const first = shell.state.tick
    const samples = sampler(first)
    yield* Effect.forkScoped(Browser.drive(game, element))
    const trial = () => shell.state.nodes.find(node => node.path === "Host/Trial")!.model as { readonly inputs: number; readonly bursts: number }
    const score = () => (session.confirmed.nodes[0]!.model as { readonly score: number }).score
    const before = score()

    const clock = yield* Effect.acquireRelease(Effect.sync(() => foreground(element.ownerDocument)),
      clock => Effect.sync(clock.close))
    let nextBurst = first, captured = 0, lastTick = first
    progress.running = true
    while (true) {
      const { tick } = shell.state
      progress.inputs = trial().inputs
      if (tick >= nextBurst) {
        shell.raise({ path: "Host/Trial", message: new Burst() })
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
    return {
      assets, replay: { tick: start, hash: replay.hash },
      save: { rejected: rejected.reason?.split(":")[0], revision: prior.revision },
      graphics, seconds, budgets, total, windows, score: score() - before, ...trial(), resumes: clock.resumes
    }
  })).pipe(Effect.provide(services))
}
