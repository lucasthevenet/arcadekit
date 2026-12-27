/** The browser half of `packages/arcadekit/test/replay.e2e.mjs`: verify a recording made in Node, and make one here for Node to verify. */
import { Effect } from "effect"
import { Input } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { Replay } from "arcadekit/replay"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { LandingGame } from "./fixtures/landing/landing.ts"
import { PadKeys, RinkView } from "./fixtures/rink/rink.ts"
import { services, stage } from "./surfaces.ts"

export function verify(json: string) {
  return Effect.runPromise(Effect.gen(function*() {
    const end = yield* Replay.verify(LandingGame, yield* Replay.decode(json))
    return { hash: end.hash, model: end.state.model }
  }).pipe(Effect.provide(Rapier2D.layer)))
}

export function record() {
  return Effect.runPromise(Effect.gen(function*() {
    const element = yield* stage
    const handle = yield* Browser.attach(RinkView, element, { record: true }).pipe(Effect.provide(Input.layer(PadKeys)))
    yield* Effect.forkScoped(Browser.drive(handle, element))
    element.dispatchEvent(new KeyboardEvent("keydown", { code: "ArrowRight", bubbles: true }))
    const session = [...handle.page.sessions.values()][0]!.running!
    while (session.confirmed.tick < 12) {
      yield* Effect.promise(() => new Promise<number>(resolve => requestAnimationFrame(resolve)))
    }
    return { json: Replay.encode(session.recording()!), checkpoint: session.checkpoint() }
  }).pipe(Effect.scoped, Effect.provide([services, Canvas.layer]), Effect.timeout("5 seconds")))
}
