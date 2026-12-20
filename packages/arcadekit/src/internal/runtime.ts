import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Fiber from "effect/Fiber"
import * as Queue from "effect/Queue"
import { freeze } from "./data.js"
import { Closed, InputFull, TickFailed } from "./errors.js"

export function capacity(n: number) {
  if (!Number.isSafeInteger(n) || n < 1) throw new RangeError("Capacity must be a positive integer")
  return n
}

/** Each instance owns its own input queue, even across a replacement by the same scene. */
export function inbox<A, O>(limit: number) {
  const messages: A[] = []
  const tickets: Deferred.Deferred<O, Closed>[] = []
  return {
    messages,
    deliver(message: A) {
      if (messages.length >= limit) throw new InputFull()
      messages.push(freeze(message))
      tickets.push(Deferred.makeUnsafe<O, Closed>())
    },
    enqueue(message: A) {
      if (messages.length >= limit) return Effect.fail(new InputFull())
      const ticket = Deferred.makeUnsafe<O, Closed>()
      messages.push(freeze(message))
      tickets.push(ticket)
      return Effect.succeed({ awaitConfirmed: Deferred.await(ticket) })
    },
    commit(receipts: readonly O[]) {
      if (!tickets.length) return
      messages.length = 0
      const batch = tickets.splice(0)
      receipts.forEach((receipt, i) => Deferred.doneUnsafe(batch[i]!, Effect.succeed(receipt)))
    },
    close() {
      for (const ticket of tickets) Deferred.doneUnsafe(ticket, Effect.fail(new Closed()))
      messages.length = tickets.length = 0
    }
  }
}

/** One ordered, bounded policy worker per match, independent of individual scene lifetimes. */
export function runtime<E, R>(limit: number, close: () => void, release: Effect.Effect<void> = Effect.void) {
  return Effect.gen(function*() {
    const queue = yield* Queue.dropping<Effect.Effect<void, E, R>>(capacity(limit))
    const exit = yield* Deferred.make<void, E | TickFailed>()
    let closed = false

    function beginClose() {
      closed = true
      close()
      Queue.shutdownUnsafe(queue)
    }

    const consume = Effect.flatten(Queue.take(queue))
    const worker = yield* Effect.forkScoped(
      Effect.scoped(Effect.forever(consume)).pipe(Effect.onExit(result => Effect.suspend(() => {
        if (closed || Exit.isSuccess(result)) return Effect.void
        beginClose()
        return release.pipe(Effect.ensuring(Effect.asVoid(Deferred.failCause(exit, result.cause))))
      })))
    )

    const shutdown = (result: Effect.Effect<void, TickFailed>) => Effect.uninterruptible(Effect.gen(function*() {
      if (closed) return yield* Effect.ignoreCause(Deferred.await(exit))
      beginClose()
      yield* Effect.andThen(Fiber.interrupt(worker), release).pipe(
        Effect.ensuring(Effect.sync(() => { Deferred.doneUnsafe(exit, result) }))
      )
    }))
    const stop = shutdown(Effect.void)
    yield* Effect.addFinalizer(() => stop)

    return {
      get closed() { return closed },
      get busy() { return Queue.isFullUnsafe(queue) },
      offer: (job: Effect.Effect<void, E, R>) => Queue.offerUnsafe(queue, job),
      fail(tick: number, cause: unknown) {
        const error = new TickFailed({ tick, cause })
        return Effect.andThen(shutdown(Effect.fail(error)), Effect.fail(error))
      },
      awaitExit: Deferred.await(exit),
      stop
    }
  })
}
