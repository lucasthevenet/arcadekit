import * as Stream from "effect/Stream"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Fiber from "effect/Fiber"
import * as Scope from "effect/Scope"
import {
  type Definition, type Snapshot, TransitionFailed
} from "../Composition.js"
import * as Scene from "../Scene.js"
import { checkpoint, handlerTags, type Start } from "./checkpoint.js"
import { assemble, children, initialize, type Binding, node, walk, type Slot, type Tree, type Participant, type Nodes, type State } from "./nodes.js"
import { childSeed, type Parent } from "./keyed.js"
import { commands, Offline, Fixtures } from "./commands.js"
import { inbox } from "./runtime.js"
import { empty, prepare, resources, settings, type Settings } from "./settings.js"

interface Loading<S extends Scene.Any, P> {
  readonly key: number
  readonly parent: Slot<S>
  readonly target: Slot<S>
  readonly scope: Scope.Closeable
  readonly fiber: Fiber.Fiber<Slot<S>, P>
}

export interface ViewChild {
  readonly status: Scene.Status
  readonly hosted: boolean
  readonly pending: boolean
}

/** The proposed parent frame, including siblings that have yet to enter. */
export interface ViewParent {
  readonly id: number
  readonly state: State
  readonly children: ReadonlyMap<string, ViewChild>
  readonly groups?: ReadonlyMap<string, readonly string[]>
}

/** Selection tracks the installed children while a different binding is loading. */
export type ViewSlot<S extends Scene.Any> = Readonly<Pick<Participant<S>, "scene" | "id" | "bound" | "selection">>

/** The host can lease presentation assets in the instance scope, before it becomes visible. */
export type PrepareView<S extends Scene.Any, P, R> = (slot: ViewSlot<S>, parent?: ViewParent) =>
  Effect.Effect<void, P, R | Scope.Scope>

/** Resolve named children and install ready instances at tick boundaries. */
export function sceneTree<S extends Scene.Any, I extends S, R, P>(
  definition: Definition<S, I>, start: Start<S, I>, inputLimit: number, owner: Scope.Closeable, prepareView?: PrepareView<S, P, R>
) {
  return Effect.gen(function*() {
    const offline = yield* Offline
    const fixtures = yield* Fixtures
    const context = yield* Effect.context<R>()
    const { initial } = definition
    const { seed } = start
    const players = "nodes" in start ? (start.nodes[0]!.slot.state as Scene.State<I["spec"]>).players.length : start.players
    let lastId = "nodes" in start ? start.lastId : 0
    let lastKey = "nodes" in start ? start.lastKey : 0
    type Selection = ReturnType<typeof children>
    interface Change {
      readonly key: number
      readonly desired: Selection
      readonly scopes: Scope.Closeable[]
      readonly fiber: Fiber.Fiber<Map<string, Slot<S>>, P>
    }
    const changes = new Map<Slot<S>, Change>()
    const failed = new WeakMap<Slot<S>, Selection>()
    const loads = new Map<number, Loading<S, P>>()
    const retired = new Set<Slot<S>>()
    let edited = false
    let last: Snapshot<S, P>["lastTransition"]

    function selection(parent: Participant<S>, state: State, target?: Slot<S>, hosted = false): ViewParent | undefined {
      if (!prepareView) return
      const children = new Map<string, ViewChild>()
      for (const { slot, status } of parent.children ?? []) {
        // Restore always re-enters the local binding. Only a live replacement can be hosted.
        children.set(slot.bound!.name, { status, hosted: slot === target ? hosted : !!target && !!slot.external,
          pending: slot !== target && loads.has(slot.id) })
      }
      return { id: parent.id, state, children }
    }

    function acquire(slot: Slot<S>, parent?: ViewParent) {
      return Effect.gen(function*() {
        if (!offline && !Scene.hasChildren(slot.scene)) yield* resources(slot.scene, slot.settings, slot.state, slot.id) as Effect.Effect<void, P, R>
        if (prepareView) yield* prepareView(slot, parent)
        const owner = yield* commands(slot.scene, slot.input.deliver)
        return Object.assign(slot, { commands: owner })
      })
    }

    function complete(slot: Slot<S>) {
      assemble(slot)
      if (offline || slot.external) return Effect.void
      return resources(slot.scene, slot.settings, slot.state, slot.id).pipe(Scope.provide(slot.scope)) as Effect.Effect<void, P, R>
    }

    interface Origin {
      readonly players: number
      readonly seed?: number
      readonly parentId: number
      readonly binding: Binding
      readonly bound: NonNullable<Participant<S>["bound"]>
      readonly view: ViewParent | undefined
      readonly session?: Effect.Effect<unknown, unknown, unknown>
    }
    function enter(scene: S, rawProps: unknown, scope: Scope.Closeable, inherited: Settings,
      origin?: Origin): Effect.Effect<Slot<S>, P> {
      return Effect.gen(function*() {
        const { parentId, binding, bound, view, session } = origin ?? {}
        const id = ++lastId
        const config = offline ? inherited : settings(scene, inherited)
        if (session && binding) {
          if (offline) throw new TypeError("A replay cannot acquire a hosted child")
          const handle = yield* session as Effect.Effect<Scene.Hosted<Scene.Spec>, P, R>
          const state = yield* handle.read(state => state).pipe(Effect.orDie)
          // Require a snapshot of this exact scene before publishing the new player.
          yield* scene.restore(scene.checkpoint(state as never)).pipe(Effect.orDie)
          const link: NonNullable<Slot<S>["link"]> = { handle, facts: [], ended: false }
          const slot = { scene, id, settings: config, state, external: state, link, scope, input: inbox(inputLimit), binding, bound,
            ...(parentId !== undefined && { parentId }) } as Slot<S>
          // A retained child can gain or lose a listener without rejoining the session.
          if (scene.spec.events?.length) {
            yield* Effect.forkScoped(handle.events.pipe(
              Stream.runForEach(({ event }) => Effect.sync(() => {
                if (slot.binding?.onEmit) link.facts.push(event)
              })),
              Effect.catch(() => Effect.sync(() => { link.ended = true }))
            ), { startImmediately: true })
          }
          yield* Effect.forkScoped(Effect.andThen(Effect.exit(handle.awaitExit), Effect.sync(() => {
            link.ended = true
          })), { startImmediately: true })
          if (prepareView) yield* prepareView(slot, view)
          return slot
        }
        let prepared: unknown
        if (scene.spec.prepared) {
          if (offline) {
            const fixture = Object.hasOwn(fixtures, scene.spec.name) && fixtures[scene.spec.name]
            const config = settings(scene)
            if (fixture) prepared = fixture(rawProps as never)
            else if ("prepared" in config) prepared = config.prepared
            else throw new TypeError("Missing replay fixture for " + scene.spec.name)
          } else prepared = yield* prepare(scene, config, rawProps, id) as Effect.Effect<unknown, P, R>
        }
        if (!scene.spec.inherited && scene.spec.clock.hz !== initial.spec.clock.hz) throw new TypeError("Conflicting child clock")
        const { state } = initialize(scene, rawProps, id, { seed: origin?.seed ?? seed, prepared, players: binding?.source.many ? 1 : origin?.players ?? players })
        const slot = yield* acquire({ scene, id, state, settings: config, scope, input: inbox(inputLimit),
          ...(parentId !== undefined && { parentId }), ...(binding && { binding }), ...(bound && { bound }) }, view)
        if (Scene.hasChildren(scene)) {
          yield* reconcile(slot, state, true)
          yield* complete(slot)
        }
        return slot
      }).pipe(Scope.provide(scope), Effect.provideContext(context))
    }

    function hydrate(nodes: Nodes<Participant<S>>, parent: Scope.Closeable, inherited: Settings, view?: ViewParent): Effect.Effect<Tree<S>, P, R> {
      return Effect.forEach(nodes, ({ status, slot: saved }) => Effect.gen(function*() {
        const scope = yield* Scope.fork(parent)
        if (saved.external && !offline) {
          const local = saved.binding!
          const slot = yield* enter(local.scene as S, local.props, scope, inherited, {
            players: (saved.state as Parent).players.length, parentId: saved.parentId!, binding: local, bound: saved.bound!, view
          })
          return { slot, status }
        }
        const { children, ...identity } = saved
        const config = offline ? inherited : settings(identity.scene, inherited)
        const slot = yield* acquire({ ...identity, scope, settings: config, input: inbox(inputLimit) }, view).pipe(Scope.provide(scope))
        if (children) slot.children = yield* hydrate(children, scope, config, selection(saved, saved.selection ?? saved.state))
        if (children) yield* complete(slot)
        return { slot, status }
      }))
    }

    const roots: Tree<S> = "nodes" in start ? yield* hydrate(start.nodes, owner, empty)
      : [node(yield* enter(initial, start.props, yield* Scope.fork(owner), empty))]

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

    function cancel(id: number) {
      const old = loads.get(id)
      if (!old) return Effect.void
      loads.delete(id)
      old.fiber.interruptUnsafe()
      return Effect.asVoid(retire(old.scope, Exit.void, old.fiber))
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
        const old = parent.children ?? []
        const installed = new Map(old.map(({ slot }) => [slot.bound!.name, slot]))
        const retained = new Map<string, Slot<S>>()
        const fresh = new Map<string, Binding>()
        for (const [name, binding] of active) {
          const slot = installed.get(name)
          if (slot && slot.bound!.key === binding.key && slot.scene === binding.scene) retained.set(name, slot)
          else fresh.set(name, binding)
        }
        const load = (scopes: Scope.Closeable[]) => Effect.gen(function*() {
          const ready = new Map<string, Slot<S>>()
          const view: ViewParent | undefined = prepareView && {
            id: parent.id, state,
            groups: new Map(Object.entries(active.selected).flatMap(([group, binding]) =>
              binding && binding.many ? [[group, binding.keys] as const] : [])),
            children: new Map([...active].map(([name, binding]) => {
              const slot = retained.get(name)
              return [name, { status: binding.status ?? "active", hosted: !!slot?.external, pending: !!slot && loads.has(slot.id) }]
            }))
          }
          for (const [name, binding] of fresh) {
            const scope = yield* Scope.fork(parent.scope)
            scopes.push(scope)
            const child = yield* enter(binding.scene as S, binding.props, scope, parent.settings, {
              players: (state as Parent).players.length, seed: childSeed(state as Parent, binding.group, binding.key),
              parentId: parent.id, binding, bound: { name, key: binding.key ?? "" }, view
            })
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

        parent.selected = active.selected
        const next = [...active].map(([name, binding]) => {
          const slot = retained.get(name) ?? ready!.get(name)!
          slot.binding = binding
          return { slot, status: binding.status ?? "active" }
        })
        if (parent.selection) {
          delete parent.selection
          edited = true
        }
        if (next.length === old.length && next.every(({ slot, status }, i) =>
          old[i]!.slot === slot && old[i]!.status === status)) return
        if (!initial) edited = true
        parent.children = next
        for (const member of old) {
          if (retained.get(member.slot.bound!.name) === member.slot) continue
          retired.add(member.slot)
          for (const { slot } of walk([node(member.slot)])) {
            yield* cancel(slot.id)
            yield* discard(slot)
          }
        }
      })
    }

    // A hosted session can only take over an existing named child. A leave or
    // disconnect prepares the local binding selected by the parent.
    function request(parent: Slot<S>, target: Slot<S>, session?: Effect.Effect<unknown, unknown, unknown>, state = parent.state) {
      return Effect.gen(function*() {
        yield* cancel(target.id)
        const scope = yield* Scope.fork(parent.scope)
        const binding = target.binding!
        const view = selection(parent, state, target, !!session)
        const load = enter(target.scene, binding.props, scope, parent.settings, {
          players: (state as Parent).players.length, seed: childSeed(state as Parent, binding.group, binding.key),
          parentId: parent.id, binding, bound: target.bound!, view, ...(session && { session })
        }).pipe(
          Effect.interruptible, Effect.onError(cause => Scope.close(scope, Exit.failCause(cause)))
        )
        const fiber = yield* Effect.forkIn(load, owner, { startImmediately: true })
        loads.set(target.id, { key: ++lastKey, parent, target, scope, fiber })
      })
    }

    function commit() {
      for (const [id, { parent, target, fiber, key }] of loads) {
        const result = fiber.pollUnsafe()
        if (!result) continue
        loads.delete(id)
        if (Exit.isFailure(result)) {
          last = new TransitionFailed({ key, cause: result.cause })
          continue
        }
        const replacement = result.value
        replacement.binding = target.binding!
        parent.children = parent.children!.map(m => m.slot === target ? { ...m, slot: replacement } : m)
        edited = true
        last = Object.freeze({ _tag: "Applied", key })
        retired.add(target)
      }
      // A final message can cause its own scene to exit. Confirm the staged
      // receipts before closing its input queue or releasing the scene.
      const work: Effect.Effect<void>[] = []
      for (const root of retired) {
        for (const { slot } of walk([node(root)]).reverse()) {
          slot.commands?.detach()
          work.push(cancel(slot.id), discard(slot), Effect.sync(() => slot.input.close()))
        }
        work.push(Effect.asVoid(retire(root.scope, Exit.void)))
      }
      retired.clear()
      return Effect.forEach(work, task => task, { discard: true })
    }

    return {
      roots,
      loading: (slot: Slot<S>) => loads.has(slot.id),
      pendingFor: (id: number) => loads.get(id)?.key,
      begin: () => { edited = false },
      get edited() { return edited },
      reconcile,
      get pending() { return loads.values().next().value?.key ?? changes.values().next().value?.key },
      cancel,
      get last() { return last },
      checkpoint: (tick: number) => checkpoint(definition, roots, { tick, seed, lastId, lastKey }),
      capture(tick: number) {
        // Do not retain mutable slots, scopes or inboxes in a historical snapshot.
        const counters = { tick, seed, lastId, lastKey }
        function copy(nodes: Tree<S>): Nodes<Participant<S>> {
          return nodes.map(({ slot: { id, scene, state, external, children, binding, bound, selection }, status }) => ({
            slot: {
              id, scene, state, ...(selection && { selection }), ...(bound && { bound }),
              ...(binding?.onEmit && { handlers: handlerTags(binding)! }),
              ...(external && { external }), ...(children && { children: copy(children) })
            }, status
          }))
        }
        const saved = copy(roots)
        return () => checkpoint(definition, saved, counters)
      },
      request,
      commit,
      close() {
        for (const root of retired) for (const { slot } of walk([node(root)])) slot.input.close()
        retired.clear()
        changes.clear()
        loads.clear()
        for (const { slot } of walk(roots)) slot.input.close()
      }
    }
  })
}
