import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Fiber from "effect/Fiber"
import * as Scope from "effect/Scope"
import {
  type Composition, type Snapshot, Superseded, TransitionFailed, type TransitionTicket
} from "../Composition.js"
import type * as Scene from "../Scene.js"
import { checkpoint, type Start } from "./checkpoint.js"
import { Closed } from "./errors.js"
import { initialize, layer, members, plan, type Slot, type Stack } from "./layers.js"
import { inbox } from "./runtime.js"
import { freeze } from "./data.js"
import { propCodec } from "./simulation.js"

type Failure<P> = Closed | Superseded | TransitionFailed<P>

interface Loading<S extends Scene.Any, P> {
  readonly key: number
  readonly move: Scene.Transition<S>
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
  game: Composition<S, I, E, R, P>, start: Start<S, I>, inputLimit: number, owner: Scope.Closeable
) {
  return Effect.gen(function*() {
    const context = yield* Effect.context<R>()
    const { initial, scenes } = game.definition
    const { seed } = start
    let lastId = "layers" in start ? start.lastId : 0
    let lastKey = "layers" in start ? start.lastKey : 0
    let pending: Loading<S, P> | undefined
    let applied: Scene.Transition<S> | undefined
    let last: Snapshot<S, P>["lastTransition"]

    function acquire(slot: Slot<S>) {
      return Effect.gen(function*() {
        for (const hook of game.preparations) {
          if (hook.scene === slot.scene && hook.phase === "resources") yield* hook.run(slot.state as never, slot.id)
        }
        return slot
      })
    }

    function enter(scene: S, rawProps: unknown, scope: Scope.Closeable) {
      return Effect.gen(function*() {
        const id = ++lastId
        let props = rawProps
        let prepared: unknown
        if (scene.spec.prepared) {
          const data = game.preparations.filter(hook => hook.scene === scene && hook.phase === "data")
          if (data.length !== 1) throw new TypeError(`Expected one preparation for ${scene.spec.name}`)
          props = freeze(propCodec(scene.spec).check(rawProps))
          prepared = yield* data[0]!.run({ props } as never, id)
        }
        return yield* acquire({ ...initialize(scene, props, id, { seed, prepared }), scope, input: inbox(inputLimit) })
      }).pipe(Scope.provide(scope), Effect.provideContext(context))
    }

    let stack: Stack<S>
    if ("layers" in start) {
      stack = yield* Effect.forEach(start.layers, group => Effect.gen(function*() {
        const members = yield* Effect.forEach(group.members, ({ status, scene, state, id }) => Effect.gen(function*() {
          const scope = yield* Scope.fork(owner)
          const slot = yield* acquire({ scene, state, id, scope, input: inbox(inputLimit) }).pipe(Scope.provide(scope))
          return { slot, status }
        }))
        return { below: group.below, members }
      }))
    } else {
      stack = [layer(yield* enter(initial, start.props, yield* Scope.fork(owner)))]
    }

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

        const key = ++lastKey
        const scope = yield* Scope.fork(owner)
        const ready = Deferred.makeUnsafe<void, Failure<P>>()
        const committed = Deferred.makeUnsafe<void, Failure<P>>()
        const load = Effect.gen(function*() {
          if (move._tag !== "Pop" && !scenes.includes(move.scene as S)) {
            throw new TypeError("Transition target is not registered in this game")
          }
          const next = plan<S, Slot<S>>(stack, move)
          if (!("install" in next)) return next
          return next.install(yield* enter(next.scene, next.props, scope))
        }).pipe(Effect.onError(cause => Scope.close(scope, Exit.failCause(cause))))

        const fiber = yield* Effect.forkIn(load, owner, { startImmediately: true })
        pending = { key, move, scope, fiber, ready, committed }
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
      applied = undefined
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
      applied = candidate.move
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
      get applied() { return applied },
      checkpoint: (tick: number) => checkpoint(game.definition, stack, { tick, seed, lastId, lastKey }),
      capture(tick: number) {
        // Do not retain mutable slots, scopes or inboxes in a historical snapshot.
        const counters = { tick, seed, lastId, lastKey }
        const saved = stack.map(group => ({
          below: group.below,
          members: group.members.map(({ slot: { id, scene, state }, status }) => ({ slot: { id, scene, state }, status }))
        }))
        return () => checkpoint(game.definition, saved, counters)
      },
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
