import type * as Context from "effect/Context"
import type * as Effect from "effect/Effect"
import * as Equal from "effect/Equal"
import * as Option from "effect/Option"
import { freeze } from "../internal/data.js"
import { PhysicsDebug, type Geometry, type Needs, type Plan, type Transaction } from "../internal/world.js"
import type { Current, Making } from "../internal/node/tree.js"
import type { Commands } from "./Commands.js"
import type * as Component from "./Component.js"
import type * as Entity from "./Entity.js"
import type * as Query from "./Query.js"
import type * as Relation from "./Relation.js"
import type * as Resource from "./Resource.js"
import type * as System from "./System.js"
import { checkpoints } from "./internal/checkpoint.js"
import { type Held, hold } from "./internal/node.js"
import { count, ranges, snapshots, synchronous } from "./internal/rows.js"
import { schedule } from "./internal/schedule.js"
import { Draft, type Store, alive, codec, empty, read, related, table } from "./internal/storage.js"

export interface View<C extends Component.Any, R extends Resource.Any, L extends Relation.Any = never> extends Relation.Reader<L> {
  /** What the resources of this world need from the program that runs it, such as `Physics2D.Engine`. */
  readonly "~arcadekit/Services"?: (_: never) => Needs<R>
  readonly size: number
  readonly resolve: (ref: Entity.Ref) => Option.Option<Entity.Entity>
  readonly has: (entity: Entity.Entity, component?: C) => boolean
  readonly get: <T extends C>(entity: Entity.Entity, component: T) => Option.Option<Component.Data<T>>
  readonly resource: <T extends R>(resource: T) => Resource.Data<T>
  readonly count: (query: Query.Any<C>) => number
  readonly rows: <Q extends Query.Any<C>>(query: Q) => readonly Query.Snapshot<Q>[]
}

export interface Writer<C extends Component.Any, R extends Resource.Any, L extends Relation.Any = never> extends View<C, R, L>, Commands<C, L> {
  /** By default a write is immediately visible. Defer to commit it alongside queued structural changes. */
  readonly set: <T extends Exclude<C, Component.Tag>>(
    id: Entity.Entity, component: T, value: Component.Data<NoInfer<T>>, options?: { readonly defer?: boolean }
  ) => undefined
  readonly setResource: <T extends R>(resource: T, value: Resource.Data<NoInfer<T>>) => undefined
}

export interface World<C extends Component.Any, R extends Resource.Any, L extends Relation.Any = never> extends Plan<View<C, R, L>, Writer<C, R, L>> {
  readonly plan: readonly System.System[]
  readonly initial: (build?: (world: Writer<C, R, L>) => undefined) => View<C, R, L>
  readonly commands: (previous: View<C, R, L>, build: (world: Writer<C, R, L>) => undefined) => View<C, R, L>
}

function view<C extends Component.Any, R extends Resource.Any, L extends Relation.Any = never>(store: Store, guard: () => void): View<C, R, L> {
  return Object.freeze({
    get size() { guard(); return store.roster.size },
    targets(id: Entity.Entity, relation: L) { guard(); return related(store, id, relation, "forward") },
    sources(id: Entity.Entity, relation: L) { guard(); return related(store, id, relation, "reverse") },
    resolve(ref: Entity.Ref) {
      guard()
      const id = store.roster.ids[ref.index]
      return id && id.generation === ref.generation && id.index === ref.index ? Option.some(id) : Option.none()
    },
    has(entity: Entity.Entity, component?: C) {
      guard()
      return alive(store, entity) && (!component || !!table(store, component).present[entity.index])
    },
    get<T extends C>(entity: Entity.Entity, component: T) {
      guard()
      const data = table(store, component)
      return alive(store, entity) && data.present[entity.index]
        ? Option.some(read(data, component, entity.index) as Component.Data<T>) : Option.none()
    },
    resource<T extends R>(resource: T) {
      guard()
      if (!store.resources.has(resource)) throw new TypeError(`Unregistered resource ${resource.name}`)
      return store.resources.get(resource) as Resource.Data<T>
    },
    count(query: Query.Any<C>) { guard(); return count(ranges(store, query)) },
    rows<Q extends Query.Any<C>>(query: Q) { guard(); return snapshots(store, query) }
  })
}

export type { Held } from "./internal/node.js"

/** Compile the schedule once. Each initial state gets its own entity and resource storage. */
export function define<const C extends Component.Any, const R extends Resource.Any = never, const L extends Relation.Any = never>(options: {
  readonly version?: number
  readonly components: readonly C[]
  readonly resources?: readonly R[]
  readonly relations?: readonly L[]
  readonly systems?: readonly System.System<System.Spec<NoInfer<C>, NoInfer<R>, NoInfer<L>>>[]
}): World<C, R, L> {
  const components = [...options.components]
  const resources = [...options.resources ?? []]
  const relations = [...options.relations ?? []]
  const scheduler = schedule(components, resources, relations, options.systems ?? [])
  const checkpoint = checkpoints(options.version ?? 1, components, resources, relations, scheduler.plan)
  const stores = new WeakMap<object, Store>()

  function publish(store: Store) {
    const result = view<C, R, L>(store, () => {})
    stores.set(result, store)
    return result
  }

  function lookup(previous: unknown) {
    const store = stores.get(previous as object)
    if (!store) throw new TypeError("Expected a snapshot of this world")
    return store
  }

  function begin(previous?: unknown): Transaction<View<C, R, L>, Writer<C, R, L>> {
    const base = previous === undefined ? empty(components, relations) : lookup(previous)
    if (previous === undefined) {
      for (const r of resources) base.resources.set(r, freeze(codec(r).check(r.initial())))
    }
    const draft = new Draft(base)
    const guard = () => draft.check()
    const reader = view<C, R, L>(draft.store, guard)
    const writer: Writer<C, R, L> = Object.freeze({
      ...reader,
      get size() { return reader.size },
      ...draft.commands(guard),
      set(id: Entity.Entity, c: C, value: unknown, options?: { readonly defer?: boolean }): undefined {
        draft.set(id, c, value, options?.defer)
      },
      setResource(r: R, value: unknown): undefined { draft.setResource(r, value) }
    })

    return {
      reader, writer,
      execute(frame) {
        guard()
        scheduler.execute(draft, frame)
      },
      finish() {
        guard()
        draft.flush()
        draft.revoke()
        return publish(draft.store)
      },
      revoke() { draft.revoke() }
    }
  }

  function edit(previous: View<C, R, L> | undefined, build?: (world: Writer<C, R, L>) => undefined) {
    const tx = begin(previous)
    try {
      if (build) synchronous(build(tx.writer))
      return tx.finish()
    } finally {
      tx.revoke()
    }
  }

  const world: World<C, R, L> = {
    plan: scheduler.plan,
    initial: build => edit(undefined, build),
    commands: edit,
    "~arcadekit/World": Object.freeze({
      sends: scheduler.sends, actions: scheduler.actions, begin,
      encode: (state: unknown) => checkpoint.encode(lookup(state)),
      decode: (raw: unknown, services: Context.Context<never>) => publish(checkpoint.decode(raw, services)),
      metrics(view) {
        const store = lookup(view)
        let columnBytes = 0
        for (const table of store.tables.values()) {
          columnBytes += table.present.byteLength
          for (const column of Object.values(table.columns)) columnBytes += column.byteLength
        }
        const physics: Geometry[] = []
        for (const [resource, value] of store.resources) {
          const debug = (resource as { [PhysicsDebug]?: (value: unknown) => Geometry })[PhysicsDebug]
          if (debug) physics.push(debug(value))
        }
        return { entities: store.roster.size, slots: store.roster.ids.length, columnBytes, physics }
      },
      inspect(view, index) {
        const store = lookup(view)
        const { ids, size } = store.roster
        function find(start: number, step: number) {
          for (let i = start; i >= 0 && i < ids.length; i += step) if (ids[i]) return ids[i]
        }
        const entity = index === undefined ? find(0, 1) : ids[index]
        const position = index ?? entity?.index ?? 0
        const fields: Array<[string, unknown]> = []
        const links: Array<[string, unknown]> = []
        if (entity) {
          for (const c of components) {
            const data = table(store, c)
            if (data.present[entity.index]) fields.push([c.name, read(data, c, entity.index)])
          }
          for (const relation of relations) {
            const targets = related(store, entity, relation, "forward")
            const sources = related(store, entity, relation, "reverse")
            if (sources.length || targets.length) links.push([relation.name, { sources, targets }])
          }
        }
        return {
          size, entity, components: Object.fromEntries(fields), relations: Object.fromEntries(links),
          previous: find(Math.min(position - 1, ids.length - 1), -1)?.index,
          next: find(position + 1, 1)?.index,
          resources: Object.fromEntries(resources.map(r => [r.name, store.resources.get(r)])),
          systems: scheduler.plan.map(({ name, spec }) => ({ name, phase: spec.phase, every: spec.every ?? 1 }))
        }
      }
    })
  }
  return Object.freeze(world)
}

/**
 * Add an ECS world as a child of this node, for a crowd of things that are alike: particles, snowballs, a swarm. Its
 * systems run once per tick, in their phases, when the walk over the tree comes by. The world is part of the game, so a
 * checkpoint holds it and a rollback puts it back.
 *
 * Nothing else in a game needs one. Use nodes for things that each have a name and a behavior of their own.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node } from "arcadekit"
 * import { Component, Field, Phase, Prefab, Query, System, World } from "arcadekit/ecs"
 *
 * const Position = Component.struct("Position", { y: Field.f32() })
 * const Flake = Prefab.make("Flake", { position: Position })
 * const flakes = Query.make({ write: { position: Position } })
 * const Fall = System.define("Fall", { phase: Phase.motion, query: flakes })
 *   .make(({ rows, dt }) => { rows.forEach(({ position }) => { position.y += dt }) })
 * const Snow = World.define({ components: [Position], systems: [Fall] })
 *
 * export class Sky extends Node.Service<Sky>()("Sky", {
 *   make: Effect.fnUntraced(function*() {
 *     const snow = yield* World.add("Snow", Snow)
 *     yield* Node.every("1 second", snow.change(world => { world.spawn(Flake, { position: { y: 0 } }) }))
 *     return { flakes: Effect.map(snow.view, world => world.size) }
 *   })
 * }) {}
 * ```
 */
export const add: <V, W>(
  name: string, world: Plan<V, W>, setup?: (world: W) => undefined
) => Effect.Effect<Held<V, W>, never, Making | Current | Needs<V>> = hold

/** Each reader supplies its own prior snapshot. A recycled index counts as removal and addition. */
export function diff<C extends Component.Any, R extends Resource.Any, L extends Relation.Any, Q extends Query.Any<C>>(
  before: View<C, R, L>, after: View<C, R, L>, query: Q
) {
  type Row = Query.Snapshot<Q>
  const prior = new Map(before.rows(query).map(row => [row.entity, row]))
  const added: Row[] = []
  const changed: Row[] = []
  for (const row of after.rows(query)) {
    const old = prior.get(row.entity)
    if (!old) added.push(row)
    else if (!Equal.equals(row, old)) changed.push(row)
    prior.delete(row.entity)
  }
  return Object.freeze({
    added: Object.freeze(added), changed: Object.freeze(changed), removed: Object.freeze([...prior.values()])
  })
}
