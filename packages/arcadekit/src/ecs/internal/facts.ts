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
import type { KeyOf } from "./names.js"
import type { Owner } from "./owner.js"

/**
 * When the step of a rule runs. The phases of a tick run in this order. In one phase, what writes a component runs
 * before what changes it, and that runs before what reads it.
 */
export type Phase =
  /** What an entity wants, from a player or a bot. */
  | "decide"
  /** What it does about it. A behavior and an entity run here unless they say otherwise. */
  | "act"
  /** The solver moves the bodies, and then those that touched are told. */
  | "physics"
  /** What came of it, once everything is in its place. A system runs here unless it says otherwise. */
  | "resolve"

/** What an entity can hold. */
export type Part = Component.Any | Relation.Any
export type Layout = readonly (Part | Component.Preset)[]
/** What a rule can read: parts of its own entity, and resources of the world. */
export type Readable = readonly (Part | Resource.Any)[]
export type Writable = readonly (Component.Struct | Component.Value | Resource.Any)[]
export type Resources = readonly Resource.Any[]
export type Queries = Readonly<Record<string, Query.Any>>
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
  /** The rules that sleep while an entity has this one. */
  readonly suspends: string
  /** Whether it hears the owner of its entity. */
  readonly hears: boolean
  /** Everything a world with this rule has: components, resources, relations, entities, messages and engines. */
  readonly holds: unknown
}

/** A value with a rule. The facts are only a type. */
export interface Ruled<F extends Facts = Facts> {
  readonly name: string
  readonly "~arcadekit/Facts": F
}
/** A component with a rule: a behavior, or the definition of an entity. */
export type Acting = Component.Any & Ruled
/** The definition of an entity. */
export type Kind = Acting & { readonly has: Layout; readonly can: Layout }

export interface Emits<T extends string = string> {
  readonly kind: "Emits"
  readonly tag: T
}
export interface Sends<T extends string = string> {
  readonly kind: "Sends"
  readonly tag: T
}
export interface Accepts<T extends string = string> {
  readonly kind: "Accepts"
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
export type NameOf<P> = P extends Component.Preset<infer C> ? NameOf<C> : P extends { readonly name: infer N extends string } ? N : never
type KeyIn<P> = P extends unknown ? KeyOf<NameOf<P>> : never
export type Flat<T> = { [K in keyof T]: T[K] }

/** The solver a component or a message comes from. */
type EngineOf<P> = P extends { readonly engine: infer E extends string } ? Needs<E> : never
type Emitted<M> = M extends { readonly tag: infer T extends string } ? Emits<T> : never
type Mailed<M> = M extends { readonly tag: infer T extends string } ? Sends<T> : never
type Heard<M> = M extends { readonly tag: infer T extends string } ? Accepts<T> | EngineOf<M> : never
export type Announced<E extends Messages> = Emitted<E[number]>
export type Sent<T extends Messages> = Mailed<T[number]>
export type Told<A extends Messages> = Heard<A[number]>

/** What a rule brings. One that lost its type, as in a list of any systems, says nothing and hides nothing. */
type Brought<P> = unknown extends FactsOf<P>["holds"] ? never : FactsOf<P>["holds"]
/** A part, and what comes with it when it is a rule. */
export type Holding<P> = P extends unknown ? P | EngineOf<P> | Brought<P> : never
export type HeldBy<L extends Layout> = Holding<Unwrapped<L[number]>>
/** The parts of a kind, and its owner after them when a rule that it has or can have hears a player. */
export type Owned<L extends Layout, O extends Layout, I> =
  NameOf<typeof Owner> extends NameOf<L[number]> ? L
    : true extends FactsOf<Unwrapped<L[number] | O[number]>>["hears"] | (keyof I extends never ? never : true) ? readonly [...L, typeof Owner]
    : L
export type Asked<Q> = { [K in keyof Q]: Holding<Query.Named<Q[K]> | Query.Excluded<Q[K]>> }[keyof Q]
export type Spawned<S extends readonly unknown[]> = Holding<S[number]>

/** The rules a rule comes after, and those they come after. */
export type Earlier<A extends readonly unknown[]> = NameOf<A[number]> | FactsOf<A[number]>["after"]
export type Later<B extends readonly unknown[]> = NameOf<B[number]> | FactsOf<B[number]>["before"]
/** The names of the parts in a list, without its resources. */
export type PartNames<P> = NameOf<Exclude<P, Resource.Any>>
export type ComponentNames<P> = NameOf<Extract<P, Component.Any>>

// ---------------------------------------------------------------------------------------------------------------------
// What a definition gets wrong
// ---------------------------------------------------------------------------------------------------------------------

/** Another part of a definition that would have the name of this one on `$`. */
type Twin<P, All> = All extends unknown ? NameOf<All> extends NameOf<P> ? never : KeyIn<All> extends KeyIn<P> ? NameOf<All> : never : never
type Clash<P, All> = [Twin<P, All>] extends [never] ? never
  : `${NameOf<P>} and ${Twin<P, All>} are both ${KeyIn<P>} here. Rename one of them`

/** A list in which every part has a name of its own. A part that does not stands there with what is wrong. */
export type Distinct<L extends readonly unknown[], All, Before = never> = {
  readonly [I in keyof L]: Doubtful<L[I], All, Before> extends infer X ? [X] extends [never] ? L[I] : X : never
}
type Doubtful<P, All, Before> = P extends unknown
  ? NameOf<P> extends NameOf<Before> ? `${NameOf<P>} is listed twice. A rule can read what it writes`
    : Clash<P, All>
  : never
type Listed<Q> = Query.Named<Omit<Q, "with">>
/** A query in which every part has a name of its own. */
export type Clear<Q> = Q extends Kind ? unknown : {
  readonly [K in keyof Q as Extract<K, "read" | "write" | "change">]: Q[K] extends readonly unknown[] ? Distinct<Q[K], Listed<Q>> : unknown
}
export type AllClear<Q> = { readonly [K in keyof Q]: Clear<Q[K]> }

type Missing<P, L> = Exclude<FactsOf<P>["needs"], NameOf<L> | NameOf<P>>

type Ordered<A extends Facts, AN, B extends Facts, BN> =
  | (BN & (A["after"] | A["before"] | A["suspends"])) | (AN & (B["after"] | B["before"] | B["suspends"]))
  | (A["before"] & B["after"]) | (A["after"] & B["before"])
type Contested<A extends Facts, AN, B extends Facts, BN> =
  A["steps"] extends true ? B["steps"] extends true ? A["phase"] extends B["phase"]
    ? [Ordered<A, AN, B, BN>] extends [never] ? (A["writes"] & B["writes"]) | (A["changes"] & B["changes"]) : never
    : never : never : never
/** What this rule and another one of the entity both set in one phase, with no order between them. */
type Disputed<P, Other> = NameOf<Other> extends NameOf<P> ? never
  : [FactsOf<Other>] extends [never] ? never : Contested<FactsOf<P>, NameOf<P>, FactsOf<Other>, NameOf<Other>>
type Rivalry<P, All> = All extends unknown ? [Disputed<P, All>] extends [never] ? never
  : `${NameOf<P>} and ${NameOf<All>} both write ${Disputed<P, All> & string}. Use change in the one that adjusts it, or order them with after`
  : never

type Flaw<P, Has, All> = P extends unknown
  ? [Clash<P, All>] extends [never]
    ? [FactsOf<P>] extends [never] ? never
      : [Missing<P, Has>] extends [never] ? Rivalry<P, All>
        : `${NameOf<P>} needs ${Missing<P, Has>}. Add it to has`
    : Clash<P, All>
  : never
/** The parts of an entity as they were listed, or what is wrong in place of the part that is wrong. */
export type Fitting<L extends Layout, Has, All> = {
  readonly [I in keyof L]: Flaw<Unwrapped<L[I]>, Unwrapped<Has>, Unwrapped<All>> extends infer X ? [X] extends [never] ? L[I] : X : never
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
type GivenIn<P> = P extends Component.Preset<unknown, infer G> ? G : never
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

export type Props<D> = D extends { readonly has: infer L extends Layout; readonly can: infer O extends Layout } ? Flat<
  & { readonly [P in L[number] as Must<P> extends true ? KeyIn<P> : never]: Say<P> }
  & { readonly [P in L[number] as IsMark<P> extends true ? never : Must<P> extends true ? never : KeyIn<P>]?: Say<P> }
  & { readonly [P in O[number] as KeyIn<P>]?: Maybe<P> }
  & (keyof FieldsOf<D> extends never ? {}
    : [Unset<FieldsOf<D>, never>] extends [never] ? { readonly state?: ValuesFor<FieldsOf<D>, never> }
    : { readonly state: ValuesFor<FieldsOf<D>, never> })
> : never
export type SpawnArgs<D> = {} extends Props<D> ? [props?: Props<D>] : [props: Props<D>]

// ---------------------------------------------------------------------------------------------------------------------
// What a rule sees
// ---------------------------------------------------------------------------------------------------------------------

type DataOf<P> = P extends Relation.Any ? Relation.Data<P> : P extends Resource.Any ? Resource.Data<P> : Component.Data<P>
/** One entity of a kind, with every part under its name, and what only its kind holds under the name of the kind. */
export type Whole<D> = D extends { readonly has: infer L extends Layout; readonly can: infer O extends Layout } ? Flat<
  & { readonly entity: Id }
  & { readonly [P in Unwrapped<L[number]> as KeyIn<P>]: DataOf<P> }
  & { readonly [P in Unwrapped<O[number]> as KeyIn<P>]: DataOf<P> | undefined }
  & (D extends Component.Struct ? { readonly [_ in KeyIn<D>]: Component.Data<D> } : {})
> : never

/** What `$` has of the parts in `read`. */
export type Reads<P> = { readonly [One in P as KeyIn<One>]: DataOf<One> }
/** What `$` has of the parts in `write` and `change`. */
export type Writes<P> =
  & { readonly [One in Extract<P, Component.Struct> as KeyIn<One>]: { -readonly [F in keyof Component.Data<One>]: Component.Data<One>[F] } }
  & { -readonly [One in Exclude<P, Component.Struct> as KeyIn<One>]: DataOf<One> }
export type State<F> = keyof F extends never ? unknown
  : { readonly state: { -readonly [K in keyof F]: F[K] extends Field.Field ? Field.Data<F[K]> : never } }
/** What `$` has of the player in a rule with `input`. One that writes the owner has it from there. */
export type Hearing<I, W> = keyof I extends never ? unknown
  : {
    /** What the owner of this entity holds. */
    readonly input: Input.Values<I>
  } & (NameOf<typeof Owner> extends NameOf<W> ? unknown : {
    /** Whose entity this is. List `Entity.Owner` in `write` to change it. */
    readonly owner: Player.Id | "anyone"
  })
export type Finding<Q> = keyof Q extends never ? unknown : { readonly queries: { readonly [K in keyof Q]: Query.Rows<Q[K]> } }

export type MessageOf<A> = A extends Messages ? A[number]["Type"] : never
/** What a rule returns. A promise does not fit, and a rule that ends in a `forEach` of an array does. */
export type Nothing = undefined | void
type Tagged<A> = A extends { readonly _tag: infer T extends string } ? T : never
type TimersOf<F> = { [K in keyof F]: F[K] extends { readonly kind: "timer" } ? K : never }[keyof F]

/** Everything that can happen to an entity, by name: a message in `accepts`, what its player does, and a timer that ends. */
export type On<$, F, A, I> =
  & { readonly [T in Tagged<MessageOf<A>>]: ($: $, message: Extract<MessageOf<A>, { readonly _tag: T }>) => Nothing }
  & { readonly [K in Input.Buttons<I>]?: ($: $) => Nothing }
  & { readonly [K in Input.Choices<I>]?: ($: $, data: Input.DataOf<I[K]>) => Nothing }
  & { readonly [K in TimersOf<F>]?: ($: $) => Nothing }
export type Handling<$, F, A, I> =
  [MessageOf<A>] extends [never] ? { readonly on?: On<$, F, A, I> } : { readonly on: On<$, F, A, I> }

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

export interface Said {
  readonly _tag: string
}
/** What a rule does to the world. Entities and parts come and go at the end of the phase, except that a despawned entity is out of every rule at once. */
export interface Doing<S extends readonly unknown[], E extends Messages, T extends Messages> {
  /** Tell an entity a message in `sends`. What it has that accepts the message handles it once this rule is through. */
  readonly send: <const M extends Said>(
    to: Id | Component.Any, message: M extends MessageOf<T> ? M : `List ${M["_tag"]} in sends of this rule`
  ) => undefined
  /** Tell the scene a message in `emits`. The scene accepts it to handle it, or emits it to pass it to other scenes. */
  readonly emit: <const M extends Said>(message: M extends MessageOf<E> ? M : `List ${M["_tag"]} in emits of this rule`) => undefined
  /** Make an entity of a kind in `spawns`. Its id is good at once. Rules meet it from the next phase on. */
  readonly spawn: <D extends Kind>(
    kind: D extends S[number] ? D : `List ${NameOf<D>} in spawns of this rule`, ...props: SpawnArgs<D>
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
  /** Take such a part away, and its timers with it. Without a part, a behavior takes itself away. */
  detach(part?: Component.Any): undefined
  detach(entity: Id, part: Component.Any): undefined
}

/** The options every rule takes. */
export interface Ruling<Q, E, T, S, P, Before, After> {
  /** Entities a rule looks for beside its own. Each is a query, or the definition of an entity, under a name of its own. */
  readonly queries?: Q & AllClear<Q>
  /** What this rule tells the scene. */
  readonly emits?: E
  /** What this rule tells entities. */
  readonly sends?: T
  /** The kinds of entity this rule makes. A scene with the rule has them too. */
  readonly spawns?: S
  /** When `step` runs in a tick. */
  readonly phase?: P
  /** Rules of the same phase that run first. One the scene does not have is left out. */
  readonly after?: After
  /** Rules of the same phase that run later. */
  readonly before?: Before
  /** Step on every nth tick only. */
  readonly every?: number
}

export type Known<K, All extends string> = Exclude<K, All> extends never ? unknown
  : { readonly [X in Exclude<K, All> & string]: `There is no option ${X}` }
