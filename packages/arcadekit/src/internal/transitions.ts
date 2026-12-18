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
import { children, initialize, layer, walk, plan, type Slot, type Stack, type Participant, type Layers } from "./layers.js"
import { commands, Offline } from "./commands.js"
import { inbox } from "./runtime.js"
import { freeze } from "./data.js"
import { propCodec } from "./simulation.js"

type Failure<P> = Closed | Superseded | TransitionFailed<P>

interface Loading<S extends Scene.Any, P> {
  readonly key: number
  readonly owner?: Slot<S>
  readonly target?: Slot<S>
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
    type Selection = ReturnType<typeof children>
    interface Change {
      readonly key: number
      readonly desired: Selection
      readonly scopes: Scope.Closeable[]
      readonly fiber: Fiber.Fiber<Map<string, Slot<S>>, P>
    }
    const changes = new Map<Slot<S>, Change>()
    const failed = new WeakMap<Slot<S>, Selection>()
    const loads = new Map<Slot<S> | number | undefined, Loading<S, P>>()
    let edited = false
    let applied: Scene.Transition<S> | undefined
    let last: Snapshot<S, P>["lastTransition"]

    function acquire(slot: Slot<S>) {
      return Effect.gen(function*() {
        for (const hook of game.preparations) {
          if (hook.scene === slot.scene && hook.phase === "resources") yield* hook.run(slot.state as never, slot.id)
        }
        if (game.prepareView) yield* game.prepareView(slot.scene.spec.name, slot.id)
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
          if (first) slot.children = [layer(yield* enter(first.scene as S, first.props, yield* Scope.fork(scope), id, first))]
          else yield* reconcile(slot, state, true)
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
            if (saved.bound) { slot.bound = saved.bound; slot.source = saved.source! }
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

    function discard(parent: Slot<S>) {
      const change = changes.get(parent)
      if (!change) return Effect.void
      changes.delete(parent)
      change.fiber.interruptUnsafe()
      return Effect.forEach(change.scopes, scope => retire(scope, Exit.void, change.fiber), { discard: true })
    }

    function cancel(parent?: Slot<S> | number) {
      const old = loads.get(parent)
      if (!old) return typeof parent === "object" ? discard(parent) : Effect.void
      loads.delete(parent)
      const reason = new Superseded({ key: old.key })
      reject(old, reason)
      old.fiber.interruptUnsafe()
      return Effect.asVoid(retire(old.scope, Exit.fail(reason), old.fiber))
    }

    function same(a: Selection, b: Selection) {
      return a.size === b.size && [...a].every(([name, binding]) => {
        const next = b.get(name)
        return next?.scene === binding.scene && (next.key ?? "") === (binding.key ?? "")
      })
    }

    // Initial entry waits for the whole tree. Later edits prepare only new children
    // and publish the complete selection together at a tick boundary.
    function reconcile(parent: Slot<S>, state: { readonly tick: number }, initial = false): Effect.Effect<void, P> {
      return Effect.gen(function*() {
        const active = children(parent.scene, state)
        const old = parent.children?.[0]?.members ?? []
        const retained = new Map<string, Slot<S>>()
        const fresh = new Map<string, Scene.Mount>()
        for (const [name, binding] of active) {
          const member = old.find(({ slot }) => slot.bound?.name === name &&
            slot.bound.key === (binding.key ?? "") && slot.scene === binding.scene)
          if (member) retained.set(name, member.slot)
          else fresh.set(name, binding)
        }
        const load = (scopes: Scope.Closeable[]) => Effect.gen(function*() {
          const ready = new Map<string, Slot<S>>()
          for (const [name, binding] of fresh) {
            const scope = yield* Scope.fork(parent.scope)
            scopes.push(scope)
            const child = yield* enter(binding.scene as S, binding.props, scope, parent.id, binding)
            child.bound = { name, key: binding.key ?? "" }
            ready.set(name, child)
          }
          return ready
        })
        let ready: Map<string, Slot<S>> | undefined
        let change = changes.get(parent)
        if (change && !same(change.desired, active)) {
          yield* discard(parent)
          change = undefined
        }
        const previous = failed.get(parent)
        if (previous && same(previous, active)) return
        failed.delete(parent)
        if (initial) ready = yield* load([])
        else if (fresh.size) {
          if (!change) {
            const scopes: Scope.Closeable[] = []
            const fiber = yield* Effect.forkIn(Effect.interruptible(load(scopes)), owner, { startImmediately: true })
            change = { key: ++lastKey, desired: active, scopes, fiber }
            changes.set(parent, change)
            parent.selection ??= parent.state
            edited = true
          }
          const result = change.fiber.pollUnsafe()
          if (!result) return
          if (Exit.isFailure(result)) {
            last = new TransitionFailed({ key: change.key, cause: result.cause })
            failed.set(parent, active)
            yield* discard(parent)
            return
          }
          ready = result.value
          changes.delete(parent)
          last = Object.freeze({ _tag: "Applied", key: change.key })
        }

        const next = [...active].map(([name, binding]) => {
          const slot = retained.get(name) ?? ready!.get(name)!
          slot.source = binding
          if (!slot.external) slot.binding = binding
          return { slot, status: binding.status ?? "active" }
        })
        if (parent.selection) {
          delete parent.selection
          edited = true
        }
        if (next.length === old.length && next.every(({ slot, status }, i) =>
          old[i]!.slot === slot && old[i]!.status === status)) return
        if (!initial) edited = true
        parent.children = next.length ? [{ below: "continue", members: next }] : []
        for (const member of old) {
          if (next.some(item => item.slot === member.slot)) continue
          for (const { slot } of walk([layer(member.slot)]).reverse()) {
            slot.commands?.detach()
            slot.input.close()
            yield* cancel(slot.id)
            yield* cancel(slot)
          }
          yield* retire(member.slot.scope, Exit.void)
        }
      })
    }

    function request(move: Scene.Transition<S>, parent?: Slot<S>, target?: Slot<S>): Effect.Effect<TransitionTicket<P>> {
      return Effect.gen(function*() {
        const address = target?.id ?? parent
        yield* cancel(address)
        const key = ++lastKey
        const scope = yield* Scope.fork(parent?.scope ?? owner)
        const ready = Deferred.makeUnsafe<void, Failure<P>>()
        const committed = Deferred.makeUnsafe<void, Failure<P>>()
        const load = Effect.gen(function*() {
          if (target && parent) {
            if (move._tag !== "Replace" || !("binding" in move) || move.scene !== target.scene) {
              throw new TypeError("Invalid child command")
            }
            const child = yield* enter(move.scene as S, move.props, scope, parent.id, move.binding as Scene.Mount)
            child.bound = target.bound!
            child.source = target.source!
            return [layer(child)]
          }
          if (parent && Scene.isTree(parent.scene) && parent.scene.bindings) {
            throw new TypeError("Address a named child with its binding")
          }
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
            resolve?.(next.props as never) ?? (layout?.initial?.scene === next.scene ? layout.initial : undefined)
          return next.install(yield* enter(next.scene, next.props, scope, parent?.id, binding))
        }).pipe(Effect.interruptible, Effect.onError(cause => Scope.close(scope, Exit.failCause(cause))))

        const fiber = yield* Effect.forkIn(load, owner, { startImmediately: true })
        loads.set(address, { key, move, scope, fiber, ready, committed, ...(parent && { owner: parent }), ...(target && { target }) })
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
      for (const [address, candidate] of [...loads]) {
        const { owner: parent, target } = candidate
        const result = candidate.fiber.pollUnsafe()
        if (!result || !loads.has(address)) continue
        loads.delete(address)
        if (Exit.isFailure(result)) {
          const failure = new TransitionFailed({ key: candidate.key, cause: result.cause })
          last = failure
          work.push(Effect.sync(() => reject(candidate, failure)))
          continue
        }
        const previous = target ? [layer(target)] : parent?.children ?? stack
        applied = candidate.move
        if (parent && target) {
          const replacement = result.value[0]!.members[0]!
          parent.children = parent.children!.map(group => ({
            ...group, members: group.members.map(m => m.slot === target ? { ...replacement, status: m.status } : m)
          }))
        } else if (parent) parent.children = result.value
        else stack = result.value
        const retained = new Set(walk(result.value).map(m => m.slot.scope))
        last = Object.freeze({ _tag: "Applied", key: candidate.key })
        const removed = walk(previous).filter(m => !retained.has(m.slot.scope)).reverse()
        for (const { slot } of removed) {
          slot.commands?.detach()
          work.push(cancel(slot.id), cancel(slot))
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
      loading: (slot: Slot<S>) => loads.has(slot) || loads.has(slot.id),
      pendingFor: (id: number) => loads.get(id)?.key,
      begin: () => { edited = false },
      get edited() { return edited },
      reconcile,
      get pending() { return loads.values().next().value?.key ?? changes.values().next().value?.key },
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
            members: group.members.map(({ slot: { id, scene, state, external, children, binding, bound, selection }, status }) => ({
              slot: {
                id, scene, state, ...(selection && { selection }), ...(bound && { bound }), ...(binding?.onEmit && { handlers: handlerTags(binding)! }),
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
