/** The pages of `packages/devtools/test/inspector.e2e.mjs`: a rink whose display clock the test turns by hand, a bare session, and both. */
import { Context, Effect, Exit, Layer, Scope } from "effect"
import { Input, Session } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { DevTools } from "@arcadekit/devtools"
import { Replay } from "arcadekit/replay"
import { CouriersGame, Dispatch } from "../../arcadekit/test/fixtures/couriers/couriers.ts"
import { TrackGame } from "../../arcadekit/test/fixtures/multiplayer/multiplayer.ts"
import { PadKeys, RinkGame, RinkView } from "../../arcadekit/test/fixtures/rink/rink.ts"
import { services } from "../../arcadekit/test/surfaces.ts"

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

/** A panel in a scope inside another one, so a test can take it away from a game that goes on. */
async function inspect(scope: Scope.Closeable, options?: DevTools.Options) {
  const own = Scope.forkUnsafe(scope)
  const context = await Effect.runPromise(Layer.buildWithScope(DevTools.layer(options), own))
  return { context, inspector: Context.get(context, DevTools.DevTools), stop: () => Effect.runPromise(Scope.close(own, Exit.void)) }
}

function controls(scope: Scope.Closeable, { inspector, stop }: Awaited<ReturnType<typeof inspect>>) {
  return {
    checkpoint: () => Effect.runPromise(inspector.checkpoint),
    recording: () => Effect.runPromise(Effect.map(inspector.recording, Replay.encode)),
    profile: () => Effect.runPromise(inspector.profile),
    stop,
    dispose: () => Effect.runPromise(Scope.close(scope, Exit.void))
  }
}

export async function rink() {
  const clock = display()
  const scope = Scope.makeUnsafe()
  const element = document.body.appendChild(document.createElement("div"))
  const inside = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) => Effect.runPromise(Scope.provide(effect, scope))
  const tool = await inspect(scope, { maxTicks: 6 })
  const game = await inside(
    Browser.attach(RinkView, element, { record: true }).pipe(
      Effect.provide([services, Canvas.layer, Input.layer(PadKeys)]), Effect.provide(tool.context)))
  const match = () => [...game.page.sessions.values()][0]!.running!
  await inside(Effect.forkScoped(Browser.drive(game, element)))
  await clock.settle()
  let replacement: DevTools.Service
  return {
    ...clock, ...controls(scope, tool),
    state: () => [game.page.tick, match().state.game.read(rink => (rink as { readonly x: Effect.Effect<number> }).x)],
    pixel: (x: number) => element.querySelector("canvas")!.getContext("2d")!.getImageData(x, 90, 1, 1).data[3],
    /** Whether the recording the panel handed out reaches the commit the game is at. */
    verify: () => inside(Effect.gen(function*() {
      const end = yield* Replay.verify(RinkGame, yield* tool.inspector.recording)
      return end.checkpoint === match().checkpoint()
    })),
    remount: async () => {
      replacement = (await inspect(scope, { position: "TopLeft" })).inspector
      await inside(replacement.watch(game))
    },
    replacement: () => Effect.runPromise(replacement.profile)
  }
}

export async function couriers() {
  const scope = Scope.makeUnsafe()
  const session = await Effect.runPromise(Session.run(CouriersGame, { props: { distance: 12 } }))
  const tool = await inspect(scope, { open: true, tab: "world", maxTicks: 3 })
  await Effect.runPromise(Scope.provide(tool.inspector.watch(session), scope))
  const step = Effect.asVoid(session.tick())
  await Effect.runPromise(Effect.gen(function*() {
    session.tell("0", new Dispatch({ parcel: "<img src=x onerror=alert(1)>", speed: 1 }))
    session.tell("0", new Dispatch({ parcel: "books", speed: 2 }))
    yield* step
  }))
  return { ...controls(scope, tool), step: () => Effect.runPromise(step) }
}

/** Two rinks and a bare session under one panel. The display drives both rinks. */
export async function several() {
  const clock = display(), scope = Scope.makeUnsafe()
  const inside = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) => Effect.runPromise(Scope.provide(effect, scope))
  const tool = await inspect(scope, { open: true })
  const open = async () => {
    const own = Scope.forkUnsafe(scope), element = document.body.appendChild(document.createElement("div"))
    const game = await Effect.runPromise(Scope.provide(Effect.gen(function*() {
      const game = yield* Browser.attach(RinkView, element)
      yield* Effect.forkScoped(Browser.drive(game, element))
      return game
    }).pipe(Effect.provide([services, Canvas.layer, Input.layer(PadKeys)]), Effect.provide(tool.context)), own))
    return { tick: () => game.page.tick, close: () => Effect.runPromise(Scope.close(own, Exit.void)) }
  }
  const rinks = [await open(), await open()]
  const session = await inside(Session.run(CouriersGame, { props: { distance: 12 } }))
  await inside(tool.inspector.watch(session))
  await clock.settle()
  return {
    ...clock, ...controls(scope, tool), ticks: () => rinks.map(({ tick }) => tick()),
    close: (index: number) => rinks[index]!.close(), step: () => Effect.runPromise(Effect.asVoid(session.tick()))
  }
}

/** A game with a branch for each of its two players. */
export async function track() {
  const scope = Scope.makeUnsafe()
  const session = await Effect.runPromise(Session.run(TrackGame, { people: 2 }))
  const tool = await inspect(scope, { open: true, maxTicks: 3 })
  await Effect.runPromise(Scope.provide(tool.inspector.watch(session), scope))
  await Effect.runPromise(session.tick())
  return controls(scope, tool)
}

/** What the panel refuses, what two panels on one session show, and what one that is gone answers. */
export async function refusals() {
  const scope = Scope.makeUnsafe()
  const tag = <A>(effect: Effect.Effect<A, { readonly _tag: string }>) => Effect.runPromise(Effect.map(Effect.flip(effect), it => it._tag))
  const session = await Effect.runPromise(Session.run(CouriersGame, { props: { distance: 12 } }))
  const window = await tag(Effect.scoped(Layer.build(DevTools.layer({ maxTicks: 0 }))))
  const { inspector, stop } = await inspect(scope, { maxTicks: 1 }), other = await inspect(scope)
  const early = await tag(inspector.checkpoint)
  for (const tool of [inspector, other.inspector]) await Effect.runPromise(Scope.provide(tool.watch(session), scope))
  const unrecorded = await tag(inspector.recording)
  await Effect.runPromise(session.tick())
  const ticks = (tool: DevTools.Service) =>
    Effect.runPromise(Effect.map(tool.profile, report => report.ticks.map(({ tick }) => tick)))
  const both = [await ticks(inspector), await ticks(other.inspector)]
  await stop()
  const closed = await tag(inspector.checkpoint)
  await Effect.runPromise(session.tick())
  const rest = await ticks(other.inspector)
  await other.stop()
  // The session goes on without a tool.
  await Effect.runPromise(session.tick())
  await Effect.runPromise(inspector.open)
  await Effect.runPromise(Scope.close(scope, Exit.void))
  return { window, early, unrecorded, both, closed, rest, tick: session.state.tick }
}
