/** The browser half of `test/replay.e2e.mjs`: verify a recording made in Node, and make one here for Node to verify. */
import { Effect } from "effect"
import { Browser } from "arcadekit/browser"
import { Replay } from "arcadekit/replay"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { landing, settings } from "../examples/landing/landing.ts"
import { Pad, RinkView } from "../examples/rink/rink.ts"
import { services, stage } from "./surfaces.ts"

export function verify(json: string) {
  return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const { LandingLogic } = landing(yield* Rapier2D.make(settings))
    const end = yield* Replay.verify(LandingLogic, yield* Replay.decode(json))
    return { hash: end.hash, model: end.state.nodes[0]!.model }
  })))
}

export function record() {
  return Effect.runPromise(Effect.gen(function*() {
    const element = yield* stage
    const handle = yield* Browser.attach(Browser.game(RinkView), element, { actions: [Pad], record: true })
    yield* Effect.forkScoped(Browser.drive(handle, element))
    element.dispatchEvent(new KeyboardEvent("keydown", { code: "ArrowRight", bubbles: true }))
    while (handle.shell.state.tick < 12) {
      yield* Effect.promise(() => new Promise<number>(resolve => requestAnimationFrame(resolve)))
    }
    const session = [...handle.shell.sessions.values()][0]!
    return { json: Replay.encode(session.recording()!), checkpoint: session.checkpoint() }
  }).pipe(Effect.scoped, Effect.provide(services), Effect.timeout("5 seconds")))
}
