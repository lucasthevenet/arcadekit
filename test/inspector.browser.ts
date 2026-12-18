import { Deferred, Effect, Exit, Schema, Scope } from "effect"
import { Simulation, Session, Scene, Tick } from "arcadekit"
import { BrowserHost } from "arcadekit/browser"
import { Inspector, Profiler } from "arcadekit/inspector"
import { Replay } from "arcadekit/replay"
import { Couriers, Dispatch } from "../examples/couriers.ts"
import { RelayScreen } from "../examples/relay-canvas.ts"
import { Continue, Pause, PauseRun, Relay, WindRelay } from "../examples/relay.ts"
import { Screen } from "../examples/rink.ts"

// Only BrowserHost uses this clock. The overlay still receives real DOM input and interval callbacks.
function surface() {
  const canvas = document.createElement("canvas")
  document.body.append(canvas)
  let frame: FrameRequestCallback | undefined
  let id = 0
  window.requestAnimationFrame = callback => {
    if (frame) throw new Error("Unexpected second frame driver")
    frame = callback
    return ++id
  }
  window.cancelAnimationFrame = handle => { if (id === handle) frame = undefined }
  return {
    canvas,
    async advance(time: number) {
      const next = frame!
      frame = undefined
      next(time)
      for (let i = 0; i < 100 && !frame; i++) await new Promise(resolve => setTimeout(resolve, 1))
      if (!frame) throw new Error("Browser host stopped unexpectedly")
    },
    key(code: string) {
      canvas.dispatchEvent(new KeyboardEvent("keydown", { code }))
      canvas.dispatchEvent(new KeyboardEvent("keyup", { code }))
    }
  }
}

function controls(scope: Scope.Closeable, inspector: Inspector.Handle) {
  return {
    checkpoint: () => Effect.runPromise(inspector.checkpoint),
    recording: () => Effect.runPromise(inspector.recording),
    profile: () => Effect.runPromise(inspector.profile),
    stop: () => Effect.runPromise(inspector.stop),
    dispose: () => Effect.runPromise(Scope.close(scope, Exit.void))
  }
}

export async function rink() {
  const clock = surface()
  const scope = Scope.makeUnsafe()
  const game = await Effect.runPromise(BrowserHost.mountEffect(Screen, {}, clock.canvas).pipe(Scope.provide(scope)))
  const tool = await Effect.runPromise(Inspector.mount(game, { maxTicks: 6, build: "rink-v1" }).pipe(Scope.provide(scope)))
  const duplicate = await Effect.runPromise(Effect.flip(Inspector.mount(game)).pipe(Scope.provide(scope)))
  let replacement: Inspector.Handle
  return {
    ...clock, ...controls(scope, tool), duplicate: duplicate._tag,
    state: () => Effect.runSync(game.read(s => [s.tick, s.model.x])),
    pixel: (x: number) => clock.canvas.getContext("2d")!.getImageData(x, 90, 1, 1).data[3],
    remount: async () => { replacement = await Effect.runPromise(Inspector.mount(game).pipe(Scope.provide(scope))) },
    replacement: () => Effect.runPromise(replacement.profile)
  }
}

export async function relay() {
  const clock = surface()
  const scope = Scope.makeUnsafe()
  const game = await Effect.runPromise(BrowserHost.mountEffect(RelayScreen, {}, clock.canvas).pipe(Scope.provide(scope)))
  const tool = await Effect.runPromise(Inspector.mount(game, { open: true }).pipe(Scope.provide(scope)))
  const eager = await Effect.runPromise(Replay.record(game).pipe(Scope.provide(scope)))
  return {
    ...clock, ...controls(scope, tool),
    verify: () => Effect.runPromise(Effect.gen(function*() {
      const tape = yield* tool.recording
      const end = yield* Replay.verify(Relay, tape)
      return [end.checkpoint === (yield* game.checkpoint), Replay.diff(yield* eager.snapshot, tape) === undefined]
    }))
  }
}

export async function couriers() {
  const scope = Scope.makeUnsafe()
  const game = Simulation.fromScene(Couriers)
  const session = await Effect.runPromise(Session.open(game, {}).pipe(Scope.provide(scope)))
  const tool = await Effect.runPromise(Inspector.mount(session, { open: true, maxTicks: 3 }).pipe(Scope.provide(scope)))
  await Effect.runPromise(Effect.gen(function*() {
    yield* session.send(new Dispatch({ parcel: "<img src=x onerror=alert(1)>", speed: 1 }))
    yield* session.send(new Dispatch({ parcel: "books", speed: 2 }))
    yield* session.step()
  }))
  return {
    ...controls(scope, tool),
    step: () => Effect.runPromise(Effect.asVoid(session.step())),
    verify: () => Effect.runPromise(Effect.gen(function*() {
      const end = yield* Replay.verify(game, yield* tool.recording)
      return end.checkpoint === (yield* session.checkpoint)
    }))
  }
}

export function lifecycle() {
  return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const gate = yield* Deferred.make<void>()
    const game = Relay.pipe(Simulation.withPreparation(Scene.resources(Pause, () => Deferred.await(gate))))
    const match = yield* Session.open(game, {})
    const inspector = yield* Inspector.mount(match, { maxTicks: 2 })
    yield* match.send(WindRelay, new PauseRun())
    yield* match.step()
    yield* Deferred.succeed(gate, undefined)
    yield* Effect.yieldNow
    yield* match.step()
    yield* match.send(WindRelay, new Continue())
    yield* match.step()
    const tape = yield* inspector.recording
    const verified = yield* Replay.verify(game, tape)
    const point = yield* Replay.seek(game, tape, 2)
    const branch = yield* Replay.branch(game, tape, 3)
    const checkpoint = yield* inspector.checkpoint
    yield* inspector.open
    yield* inspector.close
    yield* inspector.stop
    yield* inspector.stop
    const closed = yield* Effect.flip(inspector.recording)
    return {
      start: tape.initial.tick, pending: tape.initial.pending,
      sleeping: point.state.scenes.find(s => s.name === "Lobby")?.status, end: verified.checkpoint === checkpoint,
      branch: (yield* branch.checkpoint) === checkpoint, closed: closed._tag
    }
  })))
}

export function broken() {
  return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const scene = Scene.define({ name: "Broken", clock: Tick.fixed(60), model: Schema.Number }).logic({
      init: () => 0, step: ({ tick }) => tick === 1 ? Infinity : tick
    })
    const game = Simulation.fromScene(scene)
    const session = yield* Session.open(game, {})
    const invalid = yield* Effect.flip(Inspector.mount(session, { maxTicks: 0 }))
    const inspector = yield* Inspector.mount(session, { maxTicks: 1 })
    yield* session.step()
    const error = yield* Effect.flip(inspector.recording)
    yield* session.step()
    yield* session.step()
    const replay = yield* Replay.verify(game, yield* inspector.recording)
    return { invalid: invalid._tag, failure: error._tag, tick: error.tick, recovered: replay.tick }
  })))
}

export function exclusive() {
  return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const game = yield* Session.open(Simulation.fromScene(Couriers), {})
    const profiler = yield* Profiler.attach(game)
    const error = yield* Effect.flip(Inspector.mount(game))
    const panel = yield* Inspector.mount(game, { profile: false, tab: "profile", open: true })
    yield* game.step()
    return {
      error: error._tag, hidden: document.querySelector("iframe")!.contentDocument!.getElementById("profile")!.hidden,
      ticks: (yield* profiler.snapshot).ticks.length, disabled: (yield* panel.profile) === undefined
    }
  })))
}
