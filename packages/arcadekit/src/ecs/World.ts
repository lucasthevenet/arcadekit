import * as Context from "effect/Context"
import * as Equal from "effect/Equal"
import type { Needs as Services, Plan } from "../internal/world.js"
import type * as Component from "./Component.js"
import type { Any as AnyEntity } from "./Entity.js"
import type { Id } from "./Id.js"
import type { Added, Flat, Holding, SpawnArgs, Unwrapped } from "./internal/facts.js"
import { build, type Members } from "./internal/build.js"
import { synchronous } from "./internal/rows.js"
import type * as Query from "./Query.js"
import type * as Relation from "./Relation.js"
import type * as Resource from "./Resource.js"
import type { Any as AnySystem } from "./System.js"

type PartData<P> = Unwrapped<P> extends infer C ? C extends Relation.Any ? Relation.Data<C> : Component.Data<C> : never
/** One entity of a kind, with its parts under the names of its definition. */
export type Snapshot<D> = D extends { readonly has: infer L; readonly can: infer O } ? Flat<
  & { readonly entity: Id }
  & { readonly [K in keyof L]: PartData<L[K]> }
  & { readonly [K in keyof O]: PartData<O[K]> | undefined }
  & (D extends Component.Struct ? { readonly state: Component.Data<D> } : {})
> : never
type Found<Q> = Q extends AnyEntity ? Snapshot<Q> : Query.Snapshot<Q>

type Components<H> = Extract<H, Component.Any>
type Kinds<H> = Extract<H, AnyEntity>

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
  readonly count: (query: Query.Query<Components<H>>) => number
  /** Every entity of a kind, or every one a query finds, in entity order. */
  readonly rows: <const Q extends Kinds<H> | Query.Query<Components<H>>>(query: Q) => readonly Found<Q>[]
}

/** A world to fill. This is what `init` of a scene gets, where nobody can hear a message yet. */
export interface Builder<in H = never> extends View<H> {
  /** Make an entity. Its id is good at once. It is there for the rules once the scene is through. */
  readonly spawn: <D extends Kinds<H>>(kind: D, ...props: SpawnArgs<D>) => Id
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
  readonly send: (to: Id | Components<H>, message: { readonly _tag: string }) => undefined
}

/** A world outside a scene, for a tool or a test of storage. */
export interface World<H> extends Plan<View<H>, Writer<H>> {
  /** The names of the steps in the order they run. */
  readonly plan: readonly string[]
  readonly initial: (fill?: (world: Writer<H>) => undefined | void) => View<H>
  /** The world after a change. The one before stays as it was. */
  readonly edit: (world: View<H>, change: (world: Writer<H>) => undefined | void) => View<H>
}

const still = { tick: 0, dt: 1 / 60, services: Context.empty(), random: Object.assign(() => 0, { for: () => () => 0 }) }

/**
 * Work out a world without a scene. A scene does this by itself from its `entities` and `systems`, so a game has no use
 * for it. A tool can look at the order of the rules, and make and save worlds.
 *
 * @category Constructors
 * @since 1.0.0-alpha.4
 */
export function make<
  const D extends readonly AnyEntity[] = readonly [], const S extends readonly AnySystem[] = readonly []
>(members: { readonly entities?: D; readonly systems?: S; readonly version?: number }): World<Holding<D[number]> | Holding<S[number]>> {
  const built = build(members as unknown as Members)
  return Object.freeze({
    plan: built.run.plan.map(rule => rule.name),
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

/** What changed between two worlds. An index that is used again counts as one entity gone and another one new. */
export function diff<H, const Q extends Kinds<H> | Query.Query<Components<H>>>(before: View<H>, after: View<H>, query: Q) {
  type Row = Found<Q> & { readonly entity: Id }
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
