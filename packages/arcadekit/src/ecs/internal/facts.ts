/**
 * What the compiler knows about a rule, and what it says when parts do not fit together.
 *
 * Only types live here. A behavior carries its facts from the module that declares it to the entity that has it, and
 * the entity carries them on to the scene. So each mistake is an error where it is made, and in words.
 */
import type * as Message from "../../Message.js"
import type * as Input from "../../input/actions.js"
import type * as Player from "../../Player.js"
import type * as Component from "../Component.js"
import type * as Field from "../Field.js"
import type { Id } from "../Id.js"
import type * as Query from "../Query.js"
import type * as Relation from "../Relation.js"
import type * as Resource from "../Resource.js"
import type { Random } from "../../internal/world.js"

/**
 * When the step of a rule runs. The phases of a tick run in this order. In one phase, what writes a component runs
 * before what reads it.
 */
export type Phase =
  /** Decide what an entity wants, from a player or a bot. */
  | "intent"
  /** Turn what it wants into velocities and places. */
  | "motion"
  /** The solver moves the bodies. */
  | "physics"
  /** Who met whom. */
  | "contacts"
  /** Everything else, and what a rule gets that names no phase. */
  | "gameplay"
  /** Remove what is used up. */
  | "cleanup"

/** What an entity can hold. */
export type Part = Component.Any | Relation.Any
export type Layout = Readonly<Record<string, Part | Component.Preset>>
/** What a rule can read: parts of its own entity, and resources of the world. */
export type Readable = Readonly<Record<string, Part | Resource.Any>>
export type Writable = Readonly<Record<string, Component.Struct | Component.Value | Resource.Any>>
export type Queries = Readonly<Record<string, Query.Query>>
export type Messages = readonly Message.Any[]

export interface Facts {
  /** Names of the parts an entity must have beside the rule. */
  readonly needs: string
  readonly phase: Phase
  /** Whether it has a step, which is what has to be ordered. */
  readonly steps: boolean
  readonly writes: string
  readonly changes: string
  readonly after: string
  readonly before: string
  /** Whether it hears the player of its entity. */
  readonly hears: boolean
  /** Everything a world with this rule has: components, resources, relations, entities, messages and engines. */
  readonly holds: unknown
}

/** A value with a rule. The facts are only a type. */
export interface Ruled<F extends Facts = Facts> {
  readonly name: string
  readonly "~arcadekit/Facts": F
}

export interface Emits<T extends string = string> {
  readonly kind: "Emits"
  readonly tag: T
}
/** A solver a world needs, by the name of the physics that runs it. */
export interface Needs<E extends string = string> {
  readonly kind: "Needs"
  readonly engine: E
}

export type FactsOf<T> = T extends { readonly "~arcadekit/Facts": infer F extends Facts } ? F : never
export type Unwrapped<P> = P extends Component.Preset<infer C> ? C : P
/** Each member of a union by itself. A test on `never` as a whole would answer with any name there is. */
export type NameOf<P> = P extends Component.Preset<infer C> ? C["name"] : P extends { readonly name: infer N extends string } ? N : never
export type NamesIn<L> = { [K in keyof L]: NameOf<L[K]> }[keyof L]
export type Flat<T> = { [K in keyof T]: T[K] }

/** The solver a component or a message comes from. */
type EngineOf<P> = P extends { readonly engine: infer E extends string } ? Needs<E> : never
export type Told<A> = A extends Messages ? EngineOf<A[number]> : never
type Announcing<M> = M extends { readonly tag: infer T extends string } ? Emits<T> : never
export type Announced<E> = E extends Messages ? Announcing<E[number]> : never

/** What a rule brings. One that lost its type, as in a list of any systems, says nothing and hides nothing. */
type Brought<P> = unknown extends FactsOf<P>["holds"] ? never : FactsOf<P>["holds"]
/** A part, and what comes with it when it is a rule. */
export type Holding<P> = P | EngineOf<P> | Brought<P>
export type HeldBy<L> = { [K in keyof L]: Holding<Unwrapped<L[K]>> }[keyof L]
export type Asked<Q> = { [K in keyof Q]: Query.Named<Q[K]> | Query.Excluded<Q[K]> }[keyof Q]
export type Spawned<S> = S extends readonly (infer D)[] ? Holding<D> : never

/** The rules a rule comes after, and those they come after. */
export type Earlier<A> = A extends readonly (infer R)[] ? NameOf<R> | FactsOf<R>["after"] : never
export type Later<B> = B extends readonly (infer R)[] ? NameOf<R> | FactsOf<R>["before"] : never
export type PartNames<L> = { [K in keyof L]: L[K] extends Resource.Any ? never : NameOf<L[K]> }[keyof L]
export type ComponentNames<L> = { [K in keyof L]: L[K] extends Component.Any ? NameOf<L[K]> : never }[keyof L]

// ---------------------------------------------------------------------------------------------------------------------
// What a definition gets wrong
// ---------------------------------------------------------------------------------------------------------------------

type Missing<P, L> = Exclude<FactsOf<P>["needs"], NamesIn<L> | NameOf<P>>

type Ordered<A extends Facts, AN, B extends Facts, BN> =
  | (BN & (A["after"] | A["before"])) | (AN & (B["after"] | B["before"]))
  | (A["before"] & B["after"]) | (A["after"] & B["before"])
type Contested<A extends Facts, AN, B extends Facts, BN> =
  A["steps"] extends true ? B["steps"] extends true ? A["phase"] extends B["phase"]
    ? [Ordered<A, AN, B, BN>] extends [never] ? (A["writes"] & B["writes"]) | (A["changes"] & B["changes"]) : never
    : never : never : never
/** The other rules of an entity that set the same component in the same phase, with no order between them. */
type Rivals<P, All> = {
  [K in keyof All]: NameOf<All[K]> extends NameOf<P> ? never
    : Contested<FactsOf<P>, NameOf<P>, FactsOf<Unwrapped<All[K]>>, NameOf<All[K]>> extends infer X
      ? [X] extends [never] ? never : NameOf<All[K]> : never
}[keyof All]
type Disputed<P, All> = {
  [K in keyof All]: NameOf<All[K]> extends NameOf<P> ? never
    : Contested<FactsOf<P>, NameOf<P>, FactsOf<Unwrapped<All[K]>>, NameOf<All[K]>>
}[keyof All]

type FlawOf<P, Has, All> =
  [FactsOf<P>] extends [never] ? unknown
    : [Missing<P, Has>] extends [never]
      ? [Rivals<P, All>] extends [never] ? unknown
        : `${NameOf<P>} and ${Rivals<P, All>} both write ${Disputed<P, All> & string}. Use change in the one that adjusts it, or order them with after`
      : `${NameOf<P>} needs ${Missing<P, Has>}. Add it to has`
/** Say what is wrong at the part that is wrong. */
export type Fitting<L, Has, All> = {
  readonly [K in keyof L]: K extends Reserved ? `${K & string} is a name of $. Call this part something else`
    : FlawOf<Unwrapped<L[K]>, Has, All>
}

/** The names `$` has of its own, which a part cannot take. */
export type Reserved =
  | "entity" | "state" | "player" | "tick" | "dt" | "random" | "input" | "seats" | "queries" | "send" | "emit" | "after"
  | "cancel" | "spawn" | "despawn" | "attach" | "detach" | "relate" | "unrelate" | "has" | "get" | "targets" | "sources"
  | "length"
/** Refuse a name `$` already has, where it is written. */
export type Free<L> = {
  readonly [K in keyof L]: K extends Reserved ? `${K & string} is a name of $. Call this part something else` : unknown
}

// ---------------------------------------------------------------------------------------------------------------------
// What a spawn needs to be told
// ---------------------------------------------------------------------------------------------------------------------

type FieldsOf<C> = C extends { readonly kind: "Struct"; readonly fields: infer F extends Component.Fields } ? F : {}
type Unset<F extends Component.Fields, Given> = {
  [K in keyof F]: F[K]["initial"] extends undefined ? K extends Given ? never : K : never
}[keyof F]
type ValuesFor<F extends Component.Fields, Given> = Flat<
  & { readonly [K in Unset<F, Given>]: Field.Data<F[K]> }
  & { readonly [K in Exclude<keyof F, Unset<F, Given>>]?: Field.Data<F[K]> }
>
type GivenIn<P> = P extends Component.Preset<Component.Any, infer G> ? G : never
/** What a spawn may say about one part. */
type Say<P> =
  Unwrapped<P> extends infer C
    ? C extends Relation.Any ? C["kind"] extends "many" ? readonly Id[] : Id | null
      : C extends Component.Value ? Component.Data<C>
      : C extends Component.Struct ? ValuesFor<FieldsOf<C>, GivenIn<P>>
      : never
    : never
/** Whether a spawn must mention a part. */
type Must<P> =
  Unwrapped<P> extends infer C
    ? C extends Relation.Any ? true
      : C extends Component.Value ? "value" extends GivenIn<P> ? false : true
      : C extends Component.Struct ? [Unset<FieldsOf<C>, GivenIn<P>>] extends [never] ? false : true
      : false
    : false
type IsMark<P> = Unwrapped<P> extends Component.Tag ? true : false
/** An optional part is `true`, when it has nothing to say, or its values. */
type Maybe<P> = IsMark<P> extends true ? true : Must<P> extends true ? Say<P> : Say<P> | true

export type Props<D> = D extends { readonly has: infer L; readonly can: infer O } ? Flat<
  & { readonly [K in keyof L as Must<L[K]> extends true ? K : never]: Say<L[K]> }
  & { readonly [K in keyof L as IsMark<L[K]> extends true ? never : Must<L[K]> extends true ? never : K]?: Say<L[K]> }
  & { readonly [K in keyof O]?: Maybe<O[K]> }
  & (FactsOf<D>["hears"] extends true ? {
    /** Who this entity belongs to. Its rules hear that player's input, and `"anyone"` hears them all. */
    readonly player: Player.Id | "anyone"
  } : {})
  & (keyof FieldsOf<D> extends never ? {}
    : [Unset<FieldsOf<D>, never>] extends [never] ? { readonly state?: ValuesFor<FieldsOf<D>, never> }
    : { readonly state: ValuesFor<FieldsOf<D>, never> })
> : never
export type SpawnArgs<D> = {} extends Props<D> ? [props?: Props<D>] : [props: Props<D>]

// ---------------------------------------------------------------------------------------------------------------------
// What a rule sees
// ---------------------------------------------------------------------------------------------------------------------

/** What `$` has under the names in `read`. */
export type Reads<L> = {
  readonly [K in keyof L]: L[K] extends Relation.Any ? Relation.Data<L[K]>
    : L[K] extends Resource.Any ? Resource.Data<L[K]> : Component.Data<L[K]>
}
/** What `$` has under the names in `write` and `change`. */
export type Writes<L> = {
  readonly [K in keyof L as L[K] extends Component.Struct ? K : never]:
    { -readonly [F in keyof Component.Data<L[K]>]: Component.Data<L[K]>[F] }
} & {
  -readonly [K in keyof L as L[K] extends Component.Struct ? never : K]:
    L[K] extends Resource.Any ? Resource.Data<L[K]> : Component.Data<L[K]>
}
export type State<F> = keyof F extends never ? unknown
  : { readonly state: { -readonly [K in keyof F]: F[K] extends Field.Field ? Field.Data<F[K]> : never } }
export type Hearing<I> = keyof I extends never ? unknown : {
  /** What the player of this entity holds. */
  readonly input: Input.Values<I>
  readonly player: Player.Id | "anyone"
}
export type Finding<Q> = keyof Q extends never ? unknown : { readonly queries: { readonly [K in keyof Q]: Query.Rows<Q[K]> } }

export type MessageOf<A> = A extends Messages ? A[number]["Type"] : never
/** What a rule returns. A promise does not fit, and a rule that ends in a `forEach` of an array does. */
export type Nothing = undefined | void
type Tagged<A> = A extends { readonly _tag: infer T extends string } ? T : never

/** Everything that can happen to an entity, by name: each message in `accepts`, and what its player does. */
export type On<$, A, I> =
  & { readonly [T in Tagged<MessageOf<A>>]: ($: $, message: Extract<MessageOf<A>, { readonly _tag: T }>) => Nothing }
  & { readonly [K in Input.Buttons<I>]?: ($: $) => Nothing }
  & { readonly [K in Input.Choices<I>]?: ($: $, data: Input.DataOf<I[K]>) => Nothing }
export type Handling<$, A, I> = [MessageOf<A>] extends [never] ? { readonly on?: On<$, A, I> } : { readonly on: On<$, A, I> }

/** Values for a component that is added while the world runs. */
export type Added<C> = C extends Component.Struct
  ? {} extends ValuesFor<FieldsOf<C>, never> ? [values?: ValuesFor<FieldsOf<C>, never>] : [values: ValuesFor<FieldsOf<C>, never>]
  : C extends Component.Value ? [value: Component.Data<C>] : []

/** The clock, and numbers every peer draws alike. */
export interface Moment {
  readonly tick: number
  readonly dt: number
  readonly random: Random
}

/** What any rule may ask about any entity. An entity that is gone has nothing. */
export interface Asking {
  /** What an entity has of a component, as a frozen copy. `undefined` when it has none, or is gone. */
  readonly get: <C extends Component.Any>(entity: Id, component: C) => Component.Data<C> | undefined
  /** Whom an entity points at. */
  readonly targets: (entity: Id, relation: Relation.Any) => readonly Id[]
  /** Who points at an entity. */
  readonly sources: (entity: Id, relation: Relation.Any) => readonly Id[]
}

/** What a rule does to the world. Entities and parts come and go at the end of the phase, except that a despawned entity is out of every rule at once. */
export interface Doing<S, E> {
  /** Tell an entity something. What it has that lists the message in `accepts` handles it once this rule is through. */
  readonly send: (to: Id | Component.Any, message: { readonly _tag: string }) => undefined
  /** Tell the scene, which lists the message in `accepts` to handle it itself or in `emits` to pass it to other scenes. */
  readonly emit: (message: [MessageOf<E>] extends [never] ? "List the message in emits of this rule" : MessageOf<E>) => undefined
  /** Make an entity of a kind in `spawns`. Its id is good at once. Rules meet it from the next phase on. */
  readonly spawn: <D extends S extends readonly (infer One)[] ? One : never>(
    kind: [S] extends [readonly []] ? "List the entity in spawns of this rule" : D, ...props: SpawnArgs<D>
  ) => Id
  readonly relate: (source: Id, relation: Relation.Any, target: Id) => undefined
  readonly unrelate: (source: Id, relation: Relation.Any, target: Id) => undefined
}

/** What a rule about one entity does with that entity. */
export interface Being {
  /** The entity this rule runs for. */
  readonly entity: Id
  /** Whether this entity, or another one, has a part now. */
  has(part: Component.Any): boolean
  has(entity: Id, part?: Component.Any): boolean
  /** Remove this entity, or another one. Removing what is gone does nothing. */
  readonly despawn: (entity?: Id) => undefined
  /** Give an entity a part it lists in `can`. One it has already starts afresh. */
  attach<C extends Component.Any>(part: C, ...values: Added<C>): undefined
  attach<C extends Component.Any>(entity: Id, part: C, ...values: Added<C>): undefined
  /** Take such a part away. Its timers go with it. Without a part, a behavior takes itself away. */
  detach(part?: Component.Any): undefined
  detach(entity: Id, part: Component.Any): undefined
}

/** The timers of a rule that accepts a message. */
export type Timing<A> = [MessageOf<A>] extends [never] ? unknown : {
  /** Send this rule a message in `ticks` ticks, at least one. The same key again replaces the timer. */
  readonly after: (key: string, ticks: number, message: MessageOf<A>) => undefined
  readonly cancel: (key: string) => undefined
}

/** The options every rule takes. */
export interface Ruling<R, W, Q, E, S, P, Before, After> {
  /** Entities a rule looks for beside its own. Each is a query, under the name the rule visits it by. */
  readonly queries?: Q
  /** What this rule tells the scene. */
  readonly emits?: E
  /** The kinds of entity this rule makes. A scene with the rule has them too. */
  readonly spawns?: S
  /** When `step` runs in a tick. Without one it is `gameplay`. */
  readonly phase?: P
  /** Rules of the same phase that run first. One the scene does not have is left out. */
  readonly after?: After
  /** Rules of the same phase that run later. */
  readonly before?: Before
  /** Step on every nth tick only. */
  readonly every?: number
  readonly read?: R & Free<R>
  readonly write?: W & Free<W>
}

export type Known<K, All extends string> = Exclude<K, All> extends never ? unknown
  : { readonly [X in Exclude<K, All> & string]: `There is no option ${X}` }
