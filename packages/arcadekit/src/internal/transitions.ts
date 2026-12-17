import * as Stream from "effect/Stream"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Fiber from "effect/Fiber"
import * as Scope from "effect/Scope"
import {
  type Composition, type Snapshot, Superseded, TransitionFailed, type TransitionTicket
} from "../Composition.js"
import * as Scene from "../Scene.js"
import { checkpoint, handlerTags, type Start } from "./checkpoint.js"
import { Closed } from "./errors.js"
import { initialize, layer, walk, plan, type Slot, type Stack, type Participant, type Layers } from "./layers.js"
import { commands, Offline } from "./commands.js"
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
    const offline = yield* Offline
    const context = yield* Effect.context<R>()
    const { initial, scenes } = game.definition
    const { seed } = start
    let lastId = "layers" in start ? start.lastId : 0
    let lastKey = "layers" in start ? start.lastKey : 0
    const loads = new Map<Slot<S> | undefined, Loading<S, P>>()
    let applied: Scene.Transition<S> | undefined
    let last: Snapshot<S, P>["lastTransition"]

    function acquire(slot: Slot<S>) {
      return Effect.gen(function*() {
        for (const hook of game.preparations) {
          if (hook.scene === slot.scene && hook.phase === "resources") yield* hook.run(slot.state as never, slot.id)
        }
        const owner = yield* commands(slot.scene, slot.input.deliver)
        return Object.assign(slot, { commands: owner })
      })
    }

    function enter(scene: S, rawProps: unknown, scope: Scope.Closeable, parentId?: number, binding?: Scene.Mount): Effect.Effect<Slot<S>, P> {
      return Effect.gen(function*() {
        const id = ++lastId
        if (binding?.session) {
          if (offline) throw new TypeError("A replay cannot acquire a hosted child")
          const handle = yield* binding.session as Effect.Effect<Scene.Hosted<Scene.Spec>, P, R>
          const state = yield* handle.read(state => state).pipe(Effect.orDie)
          // Require a snapshot of this exact scene before publishing the new player.
          yield* scene.restore(scene.checkpoint(state as never)).pipe(Effect.orDie)
          const link: NonNullable<Slot<S>["link"]> = { handle, facts: [], ended: false }
          if (binding.onEmit) {
            yield* Effect.forkScoped(handle.events.pipe(
              Stream.runForEach(({ event }) => Effect.sync(() => { link.facts.push(event) })),
              Effect.catch(() => Effect.sync(() => { link.ended = true }))
            ), { startImmediately: true })
          }
          yield* Effect.forkScoped(Effect.andThen(Effect.exit(handle.awaitExit), Effect.sync(() => {
            link.ended = true
          })), { startImmediately: true })
          return { scene, id, state, external: state, link, scope, input: inbox(inputLimit), binding,
            ...(parentId !== undefined && { parentId }) } as Slot<S>
        }
        let props = rawProps
        let prepared: unknown
        if (scene.spec.prepared) {
          const data = game.preparations.filter(hook => hook.scene === scene && hook.phase === "data")
          if (data.length !== 1) throw new TypeError(`Expected one preparation for ${scene.spec.name}`)
          props = freeze(propCodec(scene.spec).check(rawProps))
          prepared = yield* data[0]!.run({ props } as never, id)
        }
        if (!scene.spec.inherited && scene.spec.clock.hz !== initial.spec.clock.hz) throw new TypeError("Conflicting child clock")
        const { state } = initialize(scene, props, id, { seed, prepared })
        const slot = yield* acquire({ scene, id, state, scope, input: inbox(inputLimit),
          ...(parentId !== undefined && { parentId }), ...(binding && { binding }) })
        if (Scene.isTree(scene)) {
          const first = scene.tree.initial
          slot.children = [layer(yield* enter(first.scene as S, first.props, yield* Scope.fork(scope), id, first))]
        }
        return slot
      }).pipe(Scope.provide(scope), Effect.provideContext(context))
    }

    function hydrate(groups: Layers<Participant<S>>, parent: Scope.Closeable): Effect.Effect<Stack<S>, P, R> {
      return Effect.forEach(groups, group => Effect.gen(function*() {
        const members = yield* Effect.forEach(group.members, ({ status, slot: saved }) => Effect.gen(function*() {
          const scope = yield* Scope.fork(parent)
          if (saved.external && !offline) {
            const fallback = saved.binding?.onExit?.()
            if (fallback?._tag !== "Replace") throw new TypeError("Expected a local replacement on restore")
            const binding = "binding" in fallback ? fallback.binding as Scene.Mount : undefined
            if (binding?.session) throw new TypeError("A restored session must recover locally")
            const slot = yield* enter(fallback.scene as S, fallback.props, scope, saved.parentId, binding)
            return { slot, status }
          }
          const { children, ...identity } = saved
          const slot = yield* acquire({ ...identity, scope, input: inbox(inputLimit) }).pipe(Scope.provide(scope))
          if (children) slot.children = yield* hydrate(children, scope)
          return { slot, status }
        }))
        return { below: group.below, members }
      }))
    }

    let stack: Stack<S>
    if ("layers" in start) {
      stack = yield* hydrate(start.layers, owner)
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

    function cancel(parent?: Slot<S>) {
      const old = loads.get(parent)
      if (!old) return Effect.void
      loads.delete(parent)
      const reason = new Superseded({ key: old.key })
      reject(old, reason)
      old.fiber.interruptUnsafe()
      return Effect.asVoid(retire(old.scope, Exit.fail(reason), old.fiber))
    }

    function request(move: Scene.Transition<S>, parent?: Slot<S>): Effect.Effect<TransitionTicket<P>> {
      return Effect.gen(function*() {
        yield* cancel(parent)
        const key = ++lastKey
        const scope = yield* Scope.fork(parent?.scope ?? owner)
        const ready = Deferred.makeUnsafe<void, Failure<P>>()
        const committed = Deferred.makeUnsafe<void, Failure<P>>()
        const load = Effect.gen(function*() {
          if (move._tag !== "Pop" && !(parent && Scene.isTree(parent.scene) ? parent.scene.tree.children : scenes).includes(move.scene as S)) {
            throw new TypeError("Transition target is not registered in this game")
          }
          const base = parent ? parent.children : stack
          if (!base) throw new TypeError("The scene has no child stack")
          const next = plan<S, Slot<S>>(base, move)
          if (!("install" in next)) return next
          const layout = parent && Scene.isTree(parent.scene) ? parent.scene.tree : undefined
          const resolve = layout?.restoreChild?.[next.scene.spec.name]
          const binding = "binding" in move ? move.binding as Scene.Mount :
            resolve?.(next.props as never) ?? (layout?.initial.scene === next.scene ? layout.initial : undefined)
          return next.install(yield* enter(next.scene, next.props, scope, parent?.id, binding))
        }).pipe(Effect.interruptible, Effect.onError(cause => Scope.close(scope, Exit.failCause(cause))))

        const fiber = yield* Effect.forkIn(load, owner, { startImmediately: true })
        loads.set(parent, { key, move, scope, fiber, ready, committed })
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
      const work: Effect.Effect<void>[] = []
      for (const [parent, candidate] of [...loads]) {
        const result = candidate.fiber.pollUnsafe()
        if (!result || !loads.has(parent)) continue
        loads.delete(parent)
        if (Exit.isFailure(result)) {
          const failure = new TransitionFailed({ key: candidate.key, cause: result.cause })
          last = failure
          work.push(Effect.sync(() => reject(candidate, failure)))
          continue
        }
        const previous = parent?.children ?? stack
        applied = candidate.move
        if (parent) parent.children = result.value
        else stack = result.value
        const retained = new Set(walk(result.value).map(m => m.slot.scope))
        last = Object.freeze({ _tag: "Applied", key: candidate.key })
        const removed = walk(previous).filter(m => !retained.has(m.slot.scope)).reverse()
        for (const { slot } of removed) {
          slot.commands?.detach()
          work.push(cancel(slot))
        }
        work.push(Effect.gen(function*() {
          Deferred.doneUnsafe(candidate.committed, Effect.void)
          if (!retained.has(candidate.scope)) yield* retire(candidate.scope, Exit.void)
          for (const { slot } of removed) {
            slot.input.close()
            yield* retire(slot.scope, Exit.void)
          }
        }))
      }
      return Effect.forEach(work, task => task, { discard: true })
    }

    return {
      get stack() { return stack },
      loading: (slot: Slot<S>) => loads.has(slot),
      get pending() { return loads.values().next().value?.key },
      cancel,
      get last() { return last },
      get applied() { return applied },
      checkpoint: (tick: number) => checkpoint(game.definition, stack, { tick, seed, lastId, lastKey }),
      capture(tick: number) {
        // Do not retain mutable slots, scopes or inboxes in a historical snapshot.
        const counters = { tick, seed, lastId, lastKey }
        function copy(groups: Stack<S>): Layers<Participant<S>> {
          return groups.map(group => ({
            below: group.below,
            members: group.members.map(({ slot: { id, scene, state, external, children, binding }, status }) => ({
              slot: {
                id, scene, state, ...(binding?.onEmit && { handlers: handlerTags(binding)! }),
                ...(external && { external }), ...(children && { children: copy(children) })
              }, status
            }))
          }))
        }
        const saved = copy(stack)
        return () => checkpoint(game.definition, saved, counters)
      },
      request,
      commit,
      close() {
        for (const pending of loads.values()) reject(pending, new Closed())
        loads.clear()
        for (const { slot } of walk(stack)) slot.input.close()
      }
    }
  })
}
