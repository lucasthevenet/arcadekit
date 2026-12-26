import { Effect } from "effect"
import { Node } from "arcadekit"
import { Sail } from "./controls.ts"

/** While it exists no control of `Sail` reaches a boat. */
export class Countdown extends Node.Service<Countdown>()("Countdown", {
  make: Effect.fnUntraced(function*() {
    yield* Node.capture([Sail])
    const go = yield* Node.signal()
    const clock = yield* Node.after("3 seconds", Effect.andThen(go.emit(), Node.free))
    return { go, left: clock.left }
  })
}) {}
