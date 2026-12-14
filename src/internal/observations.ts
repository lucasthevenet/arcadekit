import * as Cause from "effect/Cause"
import * as Effect from "effect/Effect"
import * as Queue from "effect/Queue"
import * as Stream from "effect/Stream"
import type * as Scene from "../Scene.js"
import { Closed, Lagged } from "./errors.js"

export interface Confirmed<D extends Scene.Spec> {
  readonly tick: number
  readonly index: number
  readonly event: Scene.Fact<D>
}

/** One bounded mailbox per subscription. Observers never run their selectors in the tick. */
export function observations<D extends Scene.Spec>(read: () => Scene.State<D>, capacity: number) {
  const states = new Set<Queue.Queue<Scene.State<D>, Cause.Done>>()
  const facts = new Set<Queue.Queue<Confirmed<D>, Cause.Done | Lagged>>()
  let closed = false

  function subscribe<A, E>(subscribers: Set<Queue.Queue<A, E>>, queue: Queue.Queue<A, E>) {
    return Effect.acquireRelease(
      Effect.suspend(() => {
        if (closed) return Effect.fail(new Closed())
        subscribers.add(queue)
        return Effect.succeed(read())
      }),
      () => Effect.sync(() => {
        subscribers.delete(queue)
        Queue.shutdownUnsafe(queue)
      })
    )
  }

  const snapshots = Stream.unwrap(Effect.gen(function*() {
    const queue = yield* Queue.sliding<Scene.State<D>, Cause.Done>(1)
    const current = yield* subscribe(states, queue)
    return Stream.concat(Stream.succeed(current), Stream.fromQueue(queue))
  }))

  const events = Stream.unwrap(Effect.gen(function*() {
    const queue = yield* Queue.dropping<Confirmed<D>, Cause.Done | Lagged>(capacity)
    yield* subscribe(facts, queue)
    return Stream.fromQueue(queue)
  }))

  return {
    events,
    changes: <A>(select: (state: Scene.State<D>) => A) => snapshots.pipe(Stream.map(select), Stream.changes),
    publish(frame: Scene.Frame<D>) {
      for (const queue of states) Queue.offerUnsafe(queue, frame.state)
      if (facts.size === 0) return
      const { tick } = frame.state
      frame.events.forEach((event, index) => {
        const item = Object.freeze({ tick, index, event })
        for (const queue of facts) {
          if (!Queue.offerUnsafe(queue, item)) {
            facts.delete(queue)
            Queue.failCauseUnsafe(queue, Cause.fail(new Lagged({ tick, index })))
          }
        }
      })
    },
    close() {
      closed = true
      for (const queue of states) Queue.endUnsafe(queue)
      for (const queue of facts) Queue.endUnsafe(queue)
      states.clear()
      facts.clear()
    }
  }
}
