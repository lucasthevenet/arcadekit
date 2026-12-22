import { type Cause, Data, Effect, Queue, Stream } from "effect"

/** The lobby ended before this subscriber asked for a view. */
export class Closed extends Data.TaggedError("LobbyClosed") {}

/** Each lobby subscriber needs only the newest view while it is busy. */
export function views<A>(read: () => A) {
  const subscribers = new Set<Queue.Queue<A, Cause.Done>>()
  let closed = false
  const changes = Stream.unwrap(Effect.gen(function*() {
    const mailbox = yield* Queue.sliding<A, Cause.Done>(1)
    const current = yield* Effect.acquireRelease(Effect.suspend(() => {
      if (closed) return Effect.fail(new Closed())
      subscribers.add(mailbox)
      return Effect.succeed(read())
    }), () => Effect.sync(() => {
      subscribers.delete(mailbox)
      Queue.shutdownUnsafe(mailbox)
    }))
    return Stream.concat(Stream.succeed(current), Stream.fromQueue(mailbox))
  }))
  return {
    changes,
    publish(view: A) {
      for (const queue of subscribers) Queue.offerUnsafe(queue, view)
    },
    close() {
      closed = true
      for (const queue of subscribers) Queue.endUnsafe(queue)
      subscribers.clear()
    }
  }
}
