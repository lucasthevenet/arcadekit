import * as Context from "effect/Context"
import * as Equal from "effect/Equal"
import type { Needs as Services, Plan } from "../internal/world.js"
import type * as Component from "./Component.js"
import type { Id } from "./Id.js"
import type { Accepts, Added, Holding, Kind, NameOf, Phase, Said, SpawnArgs } from "./internal/facts.js"
import { build, type Members } from "./internal/build.js"
import { synchronous } from "./internal/rows.js"
import type * as Query from "./Query.js"
import type * as Relation from "./Relation.js"
import type * as Resource from "./Resource.js"
import type { Any as AnySystem } from "./System.js"

type Components<H> = Extract<H, Component.Any>
type Kinds<H> = Extract<H, Kind>

/** A world to look into. `H` is all that it holds. */
export interface View<in H = never> {
  /** What this world needs from the program that runs it, such as `Physics2D.Engine`. */
  readonly "~arcadekit/Services"?: (_: never) => Services<Extract<H, Resource.Any>>
  readonly size: number
  readonly has: (entity: Id, component?: Components<H>) => boolean
  /** What an entity has of a component. `undefined` when it has none, or is gone. */
  readonly get: <C extends Components<H>>(entity: Id, component: C) => Component.Data<C> | undefined
  readonly targets: (entity: Id, relation: Extract<H, Relation.Any>) => readonly Id[]
  readonly sources: (entity: Id, relation: Extract<H, Relation.Any>) => readonly Id[]
  readonly resource: <R extends Extract<H, Resource.Any>>(resource: R) => Resource.Data<R>
  /** How many entities a query finds, or how many there are of a kind. */
  readonly count: (query: Kinds<H> | Query.Query<Components<H>>) => number
  /** Every entity of a kind, or every one a query finds, in entity order. */
  readonly rows: <const Q extends Kinds<H> | Query.Query<Components<H>>>(query: Q) => readonly Query.Snapshot<Q>[]
}

/** A world to fill. This is what `init` of a scene gets, where nobody can hear a message yet. */
export interface Builder<in H = never> extends View<H> {
  /** Make an entity. Its id is good at once. It is there for the rules once the scene is through. */
  readonly spawn: <D extends Kind>(
    kind: (D & Kinds<H>) | `This scene has no ${NameOf<D>}. Add it to entities`, ...props: SpawnArgs<D>
  ) => Id
  readonly despawn: (entity: Id) => undefined
  readonly attach: <C extends Components<H>>(entity: Id, component: C, ...values: Added<C>) => undefined
  readonly detach: (entity: Id, component: Components<H>) => undefined
  readonly relate: (source: Id, relation: Extract<H, Relation.Any>, target: Id) => undefined
  readonly unrelate: (source: Id, relation: Extract<H, Relation.Any>, target: Id) => undefined
  /** Change fields of a component, or replace a value. Whoever reads next sees it. */
  readonly set: <C extends Exclude<Components<H>, Component.Tag>>(
    entity: Id, component: C,
    value: C extends Component.Struct ? Partial<Component.Data<NoInfer<C>>> : Component.Data<NoInfer<C>>
  ) => undefined
  readonly setResource: <R extends Extract<H, Resource.Any>>(resource: R, value: Resource.Data<NoInfer<R>>) => undefined
}

/** The world to the scene around it. A function that takes a `Builder` takes this too, and either may hold more than it needs. */
export interface Writer<in H = never> extends Builder<H> {
  /** Tell one entity something, or every entity that has a component. */
  readonly send: <const M extends Said>(
    to: Id | Components<H>,
    message: (M & { readonly _tag: Extract<H, Accepts>["tag"] })
      | `No entity of this scene accepts ${M["_tag"]}. Add it to accepts of one that should`
  ) => undefined
}

/** One step of a tick. The names are those of components, resources and relations. */
export interface Step {
  readonly name: string
  readonly phase: Phase
  readonly every: number
  readonly reads: readonly string[]
  readonly writes: readonly string[]
  readonly changes: readonly string[]
}

/** A world outside a scene, for a tool or a test of storage. */
export interface World<H> extends Plan<View<H>, Writer<H>> {
  /** The steps of a tick in the order they run, with what each one reads, writes and changes. */
  readonly plan: readonly Step[]
  readonly initial: (fill?: (world: Writer<H>) => undefined | void) => View<H>
  /** The world after a change. The one before stays as it was. */
  readonly edit: (world: View<H>, change: (world: Writer<H>) => undefined | void) => View<H>
}

const still = { tick: 0, dt: 1 / 60, services: Context.empty(), random: Object.assign(() => 0, { for: () => () => 0 }) }

/**
 * Work out a world without a scene. A scene does this by itself from its `entities` and `systems`, so a game has no use
 * for it. A tool can look at `plan`, which is the order of the rules, and make and save worlds.
 *
 * @example
 * ```ts
 * import { Component, Entity, Field, World } from "arcadekit"
 *
 * const Position = Component.make("Position", { x: Field.f32(0) })
 * const Snail = Entity.make("Snail", { has: [Position], step: ({ position, dt }) => { position.x += dt } })
 *
 * const world = World.make({ entities: [Snail] })
 * export const steps = world.plan.map(({ name, phase, writes }) => `${phase}: ${name} writes ${writes.join(", ")}`)
 * export const garden = world.initial(garden => { garden.spawn(Snail) })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.4
 */
export function make<
  const D extends readonly Kind[] = readonly [], const S extends readonly AnySystem[] = readonly []
>(members: { readonly entities?: D; readonly systems?: S; readonly version?: number }): World<Holding<D[number]> | Holding<S[number]>> {
  const built = build(members as unknown as Members)
  return Object.freeze({
    plan: built.steps,
    initial: (fill: (writer: never) => undefined = () => undefined) => built.plan.initial(still, writer => fill(writer as never)),
    edit(world: unknown, change: (writer: never) => undefined) {
      const { draft, writer } = built.open(built.lookup(world))
      try {
        synchronous(change(writer as never))
        built.run.populate(draft, still)
        return built.publish(draft.store)
      } finally {
        draft.revoke()
      }
    },
    "~arcadekit/World": built.plan
  }) as never
}

/**
 * What changed between two worlds. An index that is used again counts as one entity gone and another one new.
 *
 * @example
 * ```ts
 * import { Entity, World } from "arcadekit"
 *
 * const Snail = Entity.make("Snail", {})
 * const garden = World.make({ entities: [Snail] })
 * const before = garden.initial()
 * const after = garden.edit(before, world => { world.spawn(Snail) })
 * export const arrived = World.diff(before, after, Snail).added.length
 * ```
 *
 * @category Comparisons
 * @since 1.0.0-alpha.0
 */
export function diff<H, const Q extends Kinds<H> | Query.Query<Components<H>>>(before: View<H>, after: View<H>, query: Q) {
  type Row = Query.Snapshot<Q> & { readonly entity: Id }
  const keyOf = ({ entity }: Row) => `${entity.index}:${entity.generation}`
  const prior = new Map((before.rows(query) as readonly Row[]).map(row => [keyOf(row), row]))
  const added: Row[] = []
  const changed: Row[] = []
  for (const row of after.rows(query) as readonly Row[]) {
    const old = prior.get(keyOf(row))
    if (!old) added.push(row)
    else if (!Equal.equals(row, old)) changed.push(row)
    prior.delete(keyOf(row))
  }
  return Object.freeze({
    added: Object.freeze(added), changed: Object.freeze(changed), removed: Object.freeze([...prior.values()])
  })
}
