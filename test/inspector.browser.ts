/** The pages of `test/inspector.e2e.mjs`: a rink whose display clock the test turns by hand, and a bare session. */
import { Effect, Exit, Scope } from "effect"
import { Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Inspector } from "arcadekit/inspector"
import { Replay } from "arcadekit/replay"
import { Couriers, CouriersLogic, Dispatch } from "../examples/couriers/couriers.ts"
import { Pad, RinkLogic, RinkView } from "../examples/rink/rink.ts"
import { services } from "./surfaces.ts"

/** The page's animation frames, turned by hand. The overlay still receives real DOM input and interval callbacks. */
function display() {
  const frames = new Map<number, FrameRequestCallback>()
  let id = 0
  window.requestAnimationFrame = callback => {
    frames.set(++id, callback)
    return id
  }
  window.cancelAnimationFrame = handle => { frames.delete(handle) }
  const settle = () => new Promise(resolve => setTimeout(resolve, 5))
  return {
    settle,
    async advance(time: number) {
      const due = [...frames.values()]
      frames.clear()
      for (const callback of due) callback(time)
      await settle()
    }
  }
}

function controls(scope: Scope.Closeable, inspector: Inspector.Handle) {
  return {
    checkpoint: () => Effect.runPromise(inspector.checkpoint),
    recording: () => Effect.runPromise(Effect.map(inspector.recording, Replay.encode)),
    profile: () => Effect.runPromise(inspector.profile),
    stop: () => Effect.runPromise(inspector.stop),
    dispose: () => Effect.runPromise(Scope.close(scope, Exit.void))
  }
}

export async function rink() {
  const clock = display()
  const scope = Scope.makeUnsafe()
  const element = document.body.appendChild(document.createElement("div"))
  const inside = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) => Effect.runPromise(Scope.provide(effect, scope))
  const game = await inside(
    Browser.attach(Browser.game(RinkView), element, { actions: [Pad], record: true }).pipe(Effect.provide(services)))
  const tool = await inside(Inspector.mount(game, { maxTicks: 6 }))
  await inside(Effect.forkScoped(Browser.drive(game, element)))
  await clock.settle()
  let replacement: Inspector.Handle
  return {
    ...clock, ...controls(scope, tool),
    state: () => {
      const { state } = [...game.shell.sessions.values()][0]!
      return [game.shell.state.tick, (state.nodes[0]!.model as { readonly x: number }).x]
    },
    pixel: (x: number) => element.querySelector("canvas")!.getContext("2d")!.getImageData(x, 90, 1, 1).data[3],
    /** Whether the recording the panel handed out reaches the commit the game is at. */
    verify: () => inside(Effect.gen(function*() {
      const end = yield* Replay.verify(RinkLogic, yield* tool.recording)
      return end.checkpoint === [...game.shell.sessions.values()][0]!.checkpoint()
    })),
    remount: async () => { replacement = await inside(Inspector.mount(game)) },
    replacement: () => Effect.runPromise(replacement.profile)
  }
}

export async function couriers() {
  const scope = Scope.makeUnsafe()
  const session = await Effect.runPromise(Session.run(Session.local(CouriersLogic, { props: { distance: 12 } })))
  const tool = await Effect.runPromise(
    Scope.provide(Inspector.mount(session, { open: true, tab: "world", maxTicks: 3 }), scope))
  const step = Effect.asVoid(session.tick())
  await Effect.runPromise(Effect.gen(function*() {
    session.send("0", Couriers, new Dispatch({ parcel: "<img src=x onerror=alert(1)>", speed: 1 }))
    session.send("0", Couriers, new Dispatch({ parcel: "books", speed: 2 }))
    yield* step
  }))
  return { ...controls(scope, tool), step: () => Effect.runPromise(step) }
}

/** What a tool refuses, and what a stopped one answers. */
export function refusals() {
  return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const session = yield* Session.run(Session.local(CouriersLogic, { props: { distance: 12 } }))
    const window_ = yield* Effect.flip(Inspector.mount(session, { maxTicks: 0 }))
    const inspector = yield* Inspector.mount(session, { maxTicks: 1 })
    const second = yield* Effect.flip(Inspector.mount(session))
    const unrecorded = yield* Effect.flip(inspector.recording)
    yield* session.tick()
    yield* inspector.open
    yield* inspector.close
    yield* inspector.stop
    yield* inspector.stop
    const closed = yield* Effect.flip(inspector.checkpoint)
    // The session is free again and goes on without a tool.
    yield* session.tick()
    yield* inspector.open
    return {
      window: window_._tag, second: second._tag, unrecorded: unrecorded._tag, closed: closed._tag,
      tick: session.state.tick
    }
  })))
}
