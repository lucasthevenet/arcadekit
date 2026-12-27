import { Cause, Effect, Exit, Option } from "effect"
import { Input, Session } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { Profiler } from "arcadekit/inspector"
import { Replay } from "arcadekit/replay"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { PegDropGame } from "../../packages/arcadekit/test/fixtures/profiling/profiling.ts"
import { services } from "../../packages/arcadekit/test/surfaces.ts"
import { Board, PadKeys } from "./board.ts"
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

/** A page that stopped leaves its element as it found it. */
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
    const replay = yield* Replay.verify(PegDropGame, yield* Replay.decode(recording))
    const start = replay.state.tick
    const open = (resume: string) => Browser.attach(Board, element, { props: { resume } }).pipe(Effect.provide(Input.layer(PadKeys)))

    // A damaged save is refused by its own session. The page around it keeps running, and says why.
    const { latest, prior } = yield* recoverSave(replay.checkpoint)
    const rejected = yield* Effect.scoped(Effect.map(open(latest.value), game => game.read(({ match }) => match.link)))
    if (rejected.status !== "refused") throw new Error("Expected the damaged checkpoint to fail")
    clean(element)
    // The page opens the board and runs its next tick in one go, so that tick is what a restore is held to.
    const expected = yield* Session.run(PegDropGame, { resume: replay.checkpoint })
    yield* expected.tick()
    for (let i = 0; i < 3; i++) {
      yield* Effect.scoped(Effect.gen(function*() {
        const restored = (yield* open(prior.value)).read(({ match }) => match.checkpoint)
        if (Option.getOrThrow(restored) !== expected.checkpoint()) {
          throw new Error("Restore changed the checkpoint")
        }
      }))
      clean(element)
    }
    const graphics = yield* recoverGraphics

    const game = yield* open(prior.value)
    const { page } = game
    const profile = yield* Profiler.attach(game, { maxTicks: 1024 })
    const first = page.tick
    const samples = sampler(first)
    yield* Effect.forkScoped(Browser.drive(game, element))
    const drops = () => game.read(({ inputs, bursts }) => Effect.all({ inputs, bursts }))
    const score = () => Option.getOrThrow(game.read(({ match }) => match.read(board => board.score)))
    const before = score()

    const clock = yield* Effect.acquireRelease(Effect.sync(() => foreground(element.ownerDocument)),
      clock => Effect.sync(clock.close))
    let captured = 0, lastTick = first
    progress.running = true
    while (true) {
      const { tick } = page
      progress.inputs = drops().inputs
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
      save: { rejected: rejected.detail?.split(":")[0], revision: prior.revision },
      graphics, seconds, budgets, total, windows, score: score() - before, ...drops(), resumes: clock.resumes
    }
  })).pipe(Effect.provide([services, Rapier2D.layer, Canvas.configure({ pixelRatio: 2 }).layer]))
}
