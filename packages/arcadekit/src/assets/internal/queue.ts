import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"

interface Ticket {
  readonly ready: Deferred.Deferred<void>
  readonly priority: () => number
}

/** Acquire a slot only after dependencies are ready. Equal priorities keep FIFO order. */
export function queue(limit: number) {
  const waiting = new Set<Ticket>()
  let running = 0
  function dispatch() {
    while (running < limit && waiting.size) {
      let next: Ticket | undefined
      for (const item of waiting) if (!next || item.priority() > next.priority()) next = item
      waiting.delete(next!)
      running++
      Deferred.doneUnsafe(next!.ready, Effect.void)
    }
  }
  return <A, E, R>(priority: () => number, task: Effect.Effect<A, E, R>) =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        const ticket = { priority, ready: Deferred.makeUnsafe<void>() }
        waiting.add(ticket)
        dispatch()
        return ticket
      }),
      ticket => Effect.andThen(Deferred.await(ticket.ready), task),
      ticket => Effect.sync(() => {
        if (!waiting.delete(ticket)) running--
        dispatch()
      })
    )
}
