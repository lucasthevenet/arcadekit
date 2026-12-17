import { Scene, Simulation } from "arcadekit"
import { Effect } from "effect"
import { BrowserHost } from "arcadekit/browser"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { Replay } from "arcadekit/replay"
import { landing, settings } from "../examples/landing.ts"
import { Pause } from "../examples/relay.ts"
import { Screen } from "../examples/rink.ts"

export const drop = Effect.map(landing, ({ scene }) =>
  Simulation.fromScene(Scene.define({ name: "Fall" }).logic({
    initial: Scene.child(scene, { props: {} }), children: [Pause]
  })))

export function verify(json: string) {
  return Effect.runPromise(Effect.gen(function*() {
    const game = yield* drop
    const tape = yield* Replay.decode(json)
    const end = yield* Replay.verify(game, tape)
    return { hash: end.hash, model: end.state.current.state.model }
  }).pipe(Effect.provide(Rapier2D.layer(settings))))
}

export function record() {
  return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const canvas = document.createElement("canvas")
    document.body.append(canvas)
    const handle = yield* BrowserHost.mountEffect(Screen, {}, canvas)
    const recorder = yield* Replay.record(handle, { checkpointInterval: 4 })
    canvas.focus()
    canvas.dispatchEvent(new KeyboardEvent("keydown", { code: "ArrowRight" }))
    while ((yield* handle.read(s => s.tick)) < 10) {
      yield* Effect.promise(() => new Promise<number>(resolve => requestAnimationFrame(resolve)))
    }
    const tape = yield* recorder.stop
    const checkpoint = yield* handle.checkpoint
    yield* handle.stop
    return { json: Replay.encode(tape), checkpoint }
  })).pipe(Effect.timeout("5 seconds")))
}
