import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Fiber from "effect/Fiber"
import * as Scope from "effect/Scope"
import {
  type Composition, type Snapshot, Superseded, TransitionFailed, type TransitionTicket
} from "../Composition.js"
import type * as Scene from "../Scene.js"
import type { Options } from "../Game.js"
import { Closed } from "./errors.js"
import { create, layer, members, plan, type Slot, type Stack } from "./layers.js"

type Failure<P> = Closed | Superseded | TransitionFailed<P>

interface Loading<S extends Scene.Any, P> {
  readonly key: number
  readonly scope: Scope.Closeable
  readonly fiber: Fiber.Fiber<Stack<S>, P>
  readonly ready: Deferred.Deferred<void, Failure<P>>
  readonly committed: Deferred.Deferred<void, Failure<P>>
}

function reject<S extends Scene.Any, P>(candidate: Loading<S, P>, reason: Failure<P>) {
  Deferred.doneUnsafe(candidate.ready, Effect.fail(reason))
  Deferred.doneUnsafe(candidate.committed, Effect.fail(reason))
}

/** Loading happens off the simulation path. Only commit() can install a new scene tree. */
export function transitions<S extends Scene.Any, I extends S, E, R, P>(
  game: Composition<S, I, E, R, P>, props: Scene.Props<I["spec"]>,
  options: Options, inputLimit: number, owner: Scope.Closeable
) {
  return Effect.gen(function*() {
    const context = yield* Effect.context<R>()
    const { initial, scenes } = game.definition
    let nextId = 0
    let nextKey = 0
    let pending: Loading<S, P> | undefined
    let last: Snapshot<S, P>["lastTransition"]

    function prepare(slot: Slot<S>) {
      return Effect.gen(function*() {
        for (const hook of game.preparations) {
          if (hook.scene === slot.scene) yield* hook.run(slot.state as never)
        }
      }).pipe(Scope.provide(slot.scope), Effect.provideContext(context))
    }

    const first = create<S>(initial, props, yield* Scope.fork(owner), ++nextId, inputLimit, options)
    yield* prepare(first)
    let stack: Stack<S> = [layer(first)]

    // Retiring a scene must not hold up a frame on a slow finalizer. The match still joins it on stop.
    function retire(scope: Scope.Closeable, exit: Exit.Exit<unknown, unknown>, wait?: Fiber.Fiber<unknown, unknown>) {
      const release = Scope.close(scope, exit)
      return Effect.forkIn(wait ? Effect.andThen(Fiber.await(wait), release) : release, owner, {
        startImmediately: true, uninterruptible: true
      })
    }

    function request(move: Scene.Transition<S>): Effect.Effect<TransitionTicket<P>> {
      return Effect.gen(function*() {
        if (pending) {
          const old = pending
          pending = undefined
          const reason = new Superseded({ key: old.key })
          reject(old, reason)
          old.fiber.interruptUnsafe()
          yield* retire(old.scope, Exit.fail(reason), old.fiber)
        }

        const key = ++nextKey
        const scope = yield* Scope.fork(owner)
        const ready = Deferred.makeUnsafe<void, Failure<P>>()
        const committed = Deferred.makeUnsafe<void, Failure<P>>()
        const load = Effect.gen(function*() {
          if (move._tag !== "Pop" && !scenes.includes(move.scene as S)) {
            throw new TypeError("Transition target is not registered in this game")
          }
          let candidate: Slot<S> | undefined
          const next = plan(stack, move, (scene, props) => {
            candidate = create(scene, props, scope, ++nextId, inputLimit, options)
            return candidate
          })
          if (candidate) yield* prepare(candidate)
          return next
        }).pipe(Effect.onError(cause => Scope.close(scope, Exit.failCause(cause))))

        const fiber = yield* Effect.forkIn(load, owner, { startImmediately: true })
        pending = { key, scope, fiber, ready, committed }
        fiber.addObserver(result => {
          if (Exit.isSuccess(result)) Deferred.doneUnsafe(ready, Effect.void)
          else Deferred.doneUnsafe(ready, Effect.fail(new TransitionFailed({ key, cause: result.cause })))
        })
        return { key, awaitReady: Deferred.await(ready), awaitCommitted: Deferred.await(committed) }
      })
    }

    // Update membership synchronously. The caller publishes the matching snapshot
    // before executing the returned effect, which resolves the ticket and retires owners.
    function commit(): Effect.Effect<void> {
      const candidate = pending
      const result = candidate?.fiber.pollUnsafe()
      if (!candidate || !result) return Effect.void
      pending = undefined
      if (Exit.isFailure(result)) {
        const failure = new TransitionFailed({ key: candidate.key, cause: result.cause })
        last = failure
        return Effect.sync(() => reject(candidate, failure))
      }
      const previous = stack
      stack = result.value
      const retained = new Set(members(stack).map(m => m.slot.scope))
      last = Object.freeze({ _tag: "Applied", key: candidate.key })
      return Effect.gen(function*() {
        Deferred.doneUnsafe(candidate.committed, Effect.void)
        if (!retained.has(candidate.scope)) yield* retire(candidate.scope, Exit.void)
        for (const { slot } of members(previous).reverse()) {
          if (!retained.has(slot.scope)) {
            slot.input.close()
            yield* retire(slot.scope, Exit.void)
          }
        }
      })
    }

    return {
      get stack() { return stack },
      get pending() { return pending?.key },
      get last() { return last },
      request,
      commit,
      close() {
        if (pending) reject(pending, new Closed())
        pending = undefined
        for (const { slot } of members(stack)) slot.input.close()
      }
    }
  })
}
