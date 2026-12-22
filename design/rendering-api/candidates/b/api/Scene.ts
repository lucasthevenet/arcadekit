import type { Effect, Schema, Scope } from "effect"
import type { Context } from "effect"
import type * as Controls from "./Controls.ts"
import type * as Driver from "./Driver.ts"
import type * as Player from "./Player.ts"
import type { Any as AnyEvent } from "./Event.ts"
import type { Any as AnyMessage } from "./Message.ts"

type Fields = Schema.Struct.Fields
type Type<F extends Fields> = Schema.Struct<F>["Type"]

// ---------------------------------------------------------------------------------------------------------------------
// Contract
// ---------------------------------------------------------------------------------------------------------------------

/** Simulation scenes tick deterministically and are checkpointed. Local scenes belong to one machine. */
export type Realm = "simulation" | "local"
/** Whose controls a scene reads: a player inside a simulation, a seat outside it. */
export type OwnerOf<R extends Realm> = R extends "simulation" ? Player.Id : Player.Seat

export interface Types {
  readonly Self: unknown
  readonly Name: string
  readonly Realm: Realm
  readonly Key: unknown
  readonly Props: object
  readonly Model: object
  readonly Shared: object
  readonly Messages: AnyMessage
  readonly Receives: AnyMessage
  readonly Events: AnyEvent
}

/** The erased identity of a scene contract. */
export interface Any<R extends Realm = Realm> {
  readonly key: string
  readonly "~arcadekit/Scene": Types & { readonly Realm: R }
}

/**
 * The public face of a scene. It is a Context service whose value is the state the scene shares, so another feature
 * imports this class and never the implementation.
 */
export interface Contract<T extends Types> extends Context.ServiceClass<T["Self"], T["Name"], T["Shared"]> {
  readonly "~arcadekit/Scene": T
  /** Say how the scene fits in the tree, then implement it. Skip this when it depends on nothing and has no children. */
  readonly compose: <
    const U extends readonly Use<T["Realm"]>[] = readonly [],
    const B extends Children<T["Realm"]> = {}
  >(structure: Structure<T, U, B>) => {
    readonly logic: (program: Program<T, InScope<U, B>>) => Logic<T, U, B>
  }
  /** Implement the contract. Unmet requirements stay in the result's type. */
  readonly logic: (program: Program<T, never>) => Logic<T, readonly [], {}>
}

interface Define<R extends Realm> {
  <Self>(): <
    const Name extends string,
    K = never,
    P extends Fields = {},
    M extends Fields = {},
    const Sh extends keyof M & string = never,
    const Ms extends readonly AnyMessage[] = readonly [],
    const Rc extends Ms[number]["tag"] = never,
    const Ev extends readonly AnyEvent[] = readonly []
  >(name: Name, contract?: {
    /** Identifies one of several instances. Required by `Scene.each`. */
    readonly key?: Schema.Codec<K, any>
    /** Fixed when the instance is created. */
    readonly props?: P
    readonly model?: M
    /** Model fields other scenes may read. The rest stay private. */
    readonly shares?: readonly Sh[]
    readonly messages?: Ms
    /** Tags other scenes may send. The rest stay private. */
    readonly receives?: readonly Rc[]
    readonly events?: Ev
  }) => Contract<{
    readonly Self: Self
    readonly Name: Name
    readonly Realm: R
    readonly Key: K
    readonly Props: Type<P>
    readonly Model: Type<M>
    readonly Shared: Pick<Type<M>, Sh & keyof Type<M>>
    readonly Messages: Ms[number]
    readonly Receives: Extract<Ms[number], { readonly tag: Rc }>
    readonly Events: Ev[number]
  }>
}

/** Declare a deterministic scene. Its state is in the checkpoint. It cannot run effects or see local scenes. */
export declare const Simulation: Define<"simulation">
/** Declare a scene that lives on one machine: menus, overlays, HUDs. It is never replicated, replayed or rolled back. */
export declare const Local: Define<"local">

type Of<C> = C extends { readonly "~arcadekit/Scene": infer T extends Types } ? T : never

// ---------------------------------------------------------------------------------------------------------------------
// Uses: scenes, controls and services this scene depends on
// ---------------------------------------------------------------------------------------------------------------------

/** The requirement for a collection of scene instances. */
export interface Many<out Self> { readonly "~arcadekit/Scene/Many": Self }
/** The requirement for a placement that says whose controls the scene reads. */
export interface Owner { readonly "~arcadekit/Scene/Owner": true }

export interface ManyScenes<C extends Any> extends Context.Service<Many<Of<C>["Self"]>, ReadonlyMap<Of<C>["Key"], Of<C>["Shared"]>> {
  readonly "~arcadekit/Scene/Mode": "many"
  readonly target: C
}
export interface ManyControls<C extends Controls.Any> {
  readonly "~arcadekit/Scene/Mode": "many"
  readonly target: C
}
export interface Optional<C extends Any> {
  readonly "~arcadekit/Scene/Mode": "optional"
  readonly target: C
}

/** Every instance of a keyed scene in scope, or the controls of every player. */
export declare const many: {
  <C extends Any>(scene: [Of<C>["Key"]] extends [never] ? never : C): ManyScenes<C>
  <C extends Controls.Any>(controls: C): ManyControls<C>
}
/** A scene that may be absent. Reading it can return undefined, and it adds no requirement. */
export declare const optional: <C extends Any>(scene: C) => Optional<C>

type SceneUse<R extends Realm> =
  | Any<R> | Controls.Any
  | ManyScenes<Any<R>> | ManyControls<Controls.Any> | Optional<Any<R>>
/** A simulation can use simulation scenes and controls. A local scene can also use local scenes and Effect services. */
export type Use<R extends Realm> = R extends "simulation" ? SceneUse<"simulation"> : SceneUse<Realm> | Context.Key<any, any>

type Target<E> = E extends { readonly "~arcadekit/Scene/Mode": string; readonly target: infer C extends Any | Controls.Any } ? C
  : E extends Any | Controls.Any ? E : never
type Mode<E> = E extends { readonly "~arcadekit/Scene/Mode": infer M } ? M : "one"
type Find<E, K extends { readonly key: string }> = E extends unknown
  ? Target<E> extends { readonly key: K["key"] } ? E : never : never

type Needs<E> = E extends Optional<Any> ? never
  : E extends ManyControls<infer C> ? C["~arcadekit/Controls"]["Self"]
  : E extends Controls.Any ? E["~arcadekit/Controls"]["Self"] | Owner
  : E extends Context.Key<infer I, any> ? I : never
type ServiceNeeds<E> = E extends Any | Controls.Any | { readonly "~arcadekit/Scene/Mode": string } ? never
  : E extends Context.Key<infer I, any> ? I : never

type Reading<R extends Realm, E> =
  E extends ManyControls<infer C> ? ReadonlyMap<OwnerOf<R>, Controls.Sample<C["~arcadekit/Controls"]["Actions"]>>
  : E extends ManyScenes<infer C> ? ReadonlyMap<Of<C>["Key"], Of<C>["Shared"]>
  : E extends Optional<infer C> ? Of<C>["Shared"] | undefined
  : E extends Controls.Any ? Controls.Sample<E["~arcadekit/Controls"]["Actions"]>
  : E extends Any ? Of<E>["Shared"] : never

// ---------------------------------------------------------------------------------------------------------------------
// Children
// ---------------------------------------------------------------------------------------------------------------------

export interface AnyLogic<R extends Realm = Realm> {
  readonly "~arcadekit/Logic": { readonly Contract: Types & { readonly Realm: R }; readonly Uses: unknown; readonly Children: unknown; readonly Requires: unknown }
}
type Info<L extends AnyLogic> = L["~arcadekit/Logic"]
type LogicTypes<L extends AnyLogic> = Info<L>["Contract"]

/** What a scene still needs from the scenes, layers and host around it. */
export type Requirements<L extends AnyLogic> = Info<L>["Requires"]

export interface Child<out L extends AnyLogic, out M extends "one" | "many", out R> {
  readonly "~arcadekit/Child": { readonly Logic: L; readonly Mode: M; readonly Requires: R }
}
/** A simulation placed in the local tree, together with the driver that advances it. */
export interface Simulated<out L extends AnyLogic<"simulation">, out R> extends Child<L, "one", R> {
  readonly "~arcadekit/Child/Driver": true
}
type Placeable<R extends Realm> = R extends "simulation" ? Child<AnyLogic<"simulation">, "one" | "many", unknown>
  : Child<AnyLogic<"local">, "one" | "many", unknown> | Simulated<AnyLogic<"simulation">, unknown>
export type Children<R extends Realm> = { readonly [name: string]: Placeable<R> | false | null | undefined }

type PropsOption<T extends Types> = {} extends T["Props"] ? { readonly props?: T["Props"] } : { readonly props: T["Props"] }
type Owned<R, W> = [W] extends [never] ? R : Exclude<R, Owner>
type Arg<O> = {} extends O ? [options?: O] : [options: O]
type Unkeyed<L extends AnyLogic> = [LogicTypes<L>["Key"]] extends [never] ? unknown : "This scene has a key. Place it with Scene.each"
type Keyed<L extends AnyLogic> = [LogicTypes<L>["Key"]] extends [never] ? "This scene has no key. Place it with Scene.child" : unknown

/** Place one instance. It starts over when `restart` changes and stops when the parent no longer selects it. */
export declare const child: <L extends AnyLogic, W extends OwnerOf<LogicTypes<L>["Realm"]> = never>(
  logic: L & Unkeyed<L>,
  ...options: Arg<PropsOption<LogicTypes<L>> & { readonly restart?: string | number; readonly owner?: W }>
) => Child<L, "one", Owned<Requirements<L>, W>>

/** Place one instance per key, in the order of `keys`. An instance lives as long as its key stays selected. */
export declare const each: <L extends AnyLogic, W extends OwnerOf<LogicTypes<L>["Realm"]> = never>(
  logic: L & Keyed<L>,
  options: {
    readonly keys: readonly LogicTypes<L>["Key"][]
    /** Whose controls the instance and its descendants read. */
    readonly owner?: (key: LogicTypes<L>["Key"]) => W
  } & ({} extends LogicTypes<L>["Props"]
    ? { readonly props?: (key: LogicTypes<L>["Key"], index: number) => LogicTypes<L>["Props"] }
    : { readonly props: (key: LogicTypes<L>["Key"], index: number) => LogicTypes<L>["Props"] })
) => Child<L, "many", Owned<Requirements<L>, W>>

/** What a simulation needs beyond the controls its host binds. A driver cannot supply it, so it must be never. */
type Unresolved<R> = R extends { readonly Service: Controls.Bound } ? never : R

/** Run a simulation below a local scene. The driver decides who advances it and who takes part. */
export declare const simulate: <L extends AnyLogic<"simulation">, D>(
  logic: L & ([Unresolved<Requirements<L>>] extends [never] ? unknown : { readonly missing: Unresolved<Requirements<L>> }),
  options: PropsOption<LogicTypes<L>> & { readonly driver: Driver.Driver<D>; readonly restart?: string | number }
) => Simulated<L, Requirements<L> | D>

type IsUnion<T, U = T> = [T] extends [never] ? false : T extends unknown ? [U] extends [T] ? false : true : never
type Entry<C> = C extends { readonly "~arcadekit/Child": infer I } ? I : never
type LogicOf<C> = Entry<C> extends { readonly Logic: infer L extends AnyLogic } ? L : never
type Fixed<C> = C extends { readonly "~arcadekit/Child": unknown } ? true : false
/** One child that is always there. False for `cond && child` and for a choice between scenes. */
type Certain<C> = [Fixed<C>] extends [true] ? IsUnion<C> extends false ? true : false : false

type ContractOf<L> = L extends AnyLogic ? Contract<LogicTypes<L>> : never
/** How a parent sees the scenes it places. Conditional children read as optional, keyed children as many. */
type ChildUse<C> = C extends { readonly "~arcadekit/Child": { readonly Logic: infer L; readonly Mode: infer M } }
  ? M extends "many" ? ManyScenes<ContractOf<L>> : ContractOf<L> : never
type ChildUses<B> = { readonly [N in keyof B]: Certain<B[N]> extends true ? ChildUse<B[N]>
  : B[N] extends infer C ? ChildUse<C> extends infer E ? E extends ManyScenes<Any> ? E : E extends Any ? Optional<E> : never : never : never
}[keyof B]
type Provided<B> = { readonly [N in keyof B]: Entry<B[N]> extends { readonly Mode: "many"; readonly Logic: infer L extends AnyLogic }
  ? Many<LogicTypes<L>["Self"]>
  : Certain<B[N]> extends true ? LogicTypes<LogicOf<B[N]>>["Self"] : never
}[keyof B]
type Inherited<B> = { readonly [N in keyof B]: Entry<B[N]> extends { readonly Requires: infer R } ? R : never }[keyof B]

/** What a scene supplies to everything placed under it: itself and its children. */
export type Supplies<L extends AnyLogic> = LogicTypes<L>["Self"] | Provided<Info<L>["Children"]>
type InScope<U extends readonly unknown[], B> = U[number] | ChildUses<B>

// ---------------------------------------------------------------------------------------------------------------------
// Logic
// ---------------------------------------------------------------------------------------------------------------------

export interface Logic<T extends Types, U extends readonly unknown[], B> {
  readonly "~arcadekit/Logic": {
    readonly Contract: T
    readonly Uses: U
    readonly Children: B
    readonly Requires: Exclude<Needs<U[number]>, Provided<B>> | Exclude<Inherited<B>, Provided<B> | T["Self"]>
  }
}

export interface Random {
  (): number
  readonly for: (stream: string) => () => number
}

/** What a scene can always see about itself. */
export interface Self<T extends Types> {
  readonly key: T["Key"]
  readonly props: T["Props"]
  readonly model: T["Model"]
  /** Members of the match in slot order, or the seats at this machine for a local scene. */
  readonly roster: readonly OwnerOf<T["Realm"]>[]
}

export interface Reader<R extends Realm, E> {
  /** The shared state of a scene in scope, or a sample of the controls. See the tick semantics for what it observes. */
  readonly read: <const K extends Target<E>>(target: K) => Reading<R, Find<E, K>>
}

type Patch<M> = { readonly [K in keyof M]?: M[K] | ((value: M[K]) => M[K]) }
type Payload<M extends AnyMessage> = M["Type"]
/** A local scene acts on a simulation only through messages a player is allowed to submit. */
type Sendable<R extends Realm, C> = R extends "local"
  ? Of<C>["Realm"] extends "simulation" ? Extract<Of<C>["Messages"], { readonly source: "player" }>["Type"] : Payload<Of<C>["Receives"]>
  : Payload<Of<C>["Receives"]>
type SendArgs<R extends Realm, E, K> = E extends ManyScenes<Any>
  ? [key: Of<K>["Key"], message: Sendable<R, K>] : [message: Sendable<R, K>]

/** The outcome of a handler. Chain what should happen, then return it. */
export interface Step<T extends Types, E> {
  readonly set: (model: T["Model"]) => Step<T, E>
  readonly evolve: (patch: Patch<T["Model"]>) => Step<T, E>
  readonly emit: (...events: readonly T["Events"]["Type"][]) => Step<T, E>
  /** Queue a message for the next round of this tick. A message to an absent scene is dropped and reported. */
  readonly send: <const K extends Extract<Target<E>, Any>>(target: K, ...message: SendArgs<T["Realm"], Find<E, K>, K>) => Step<T, E>
  /** Deliver a message to this scene after a number of ticks. A timer with the same key is replaced. */
  readonly after: (key: string, ticks: number, message: Payload<T["Messages"]>) => Step<T, E>
  readonly cancel: (key: string) => Step<T, E>
}
/** Only a local scene can start work outside the tick. The message arrives on a later local tick. */
export interface LocalStep<T extends Types, E> extends Step<T, E> {
  readonly set: (model: T["Model"]) => LocalStep<T, E>
  readonly evolve: (patch: Patch<T["Model"]>) => LocalStep<T, E>
  readonly emit: (...events: readonly T["Events"]["Type"][]) => LocalStep<T, E>
  readonly send: <const K extends Extract<Target<E>, Any>>(target: K, ...message: SendArgs<T["Realm"], Find<E, K>, K>) => LocalStep<T, E>
  readonly run: (effect: Effect.Effect<Payload<T["Messages"]> | void, never, ServiceNeeds<E> | Scope.Scope>) => LocalStep<T, E>
}

/** `$`: one scene's turn. It reads what is in scope and describes what should happen next. */
export type Turn<T extends Types, E> = Self<T> & Reader<T["Realm"], E> & {
  readonly tick: number
  readonly dt: number
  readonly random: Random
} & (T["Realm"] extends "local" ? LocalStep<T, E> : Step<T, E>)

type Out<T extends Types, E> = T["Model"] | Step<T, E>
type From<F> = [F] extends [never] ? {} : { /** The instance or player this came from. */ readonly from: F }
type Handler<T extends Types, E, F, A> = ($: Turn<T, E> & From<F>, payload: A) => Out<T, E>

type Update<T extends Types, E> = {
  readonly [M in T["Messages"] as M["tag"]]: Handler<T, E, M extends { readonly source: "player" } ? Player.Id : never, M["Type"]>
}
type Emits<R extends Realm, C> = Of<C>["Events"]
  | (R extends "local" ? Of<C>["Realm"] extends "simulation" ? typeof Driver.Ended : never : never)
type Names<E> = E extends unknown ? Target<E>["key"] : never
type Reactions<T extends Types, E, X> = Target<X> extends Controls.Any
  ? { readonly [N in keyof Controls.Triggers<Target<X>["~arcadekit/Controls"]["Actions"]>]?:
      ($: Turn<T, E> & From<OwnerOf<T["Realm"]>>) => Out<T, E> }
  : { readonly [V in Emits<T["Realm"], Target<X>> as V["tag"]]?:
      Handler<T, E, Mode<X> extends "many" ? Of<Target<X>>["Key"] : never, V["Type"]> }
type On<T extends Types, E> = { readonly [N in Names<E>]?: Reactions<T, E, Find<E, { readonly key: N }>> }

/** Actions a scene keeps from everything outside its own subtree. "all" makes it modal. */
export type Captures = "all" | readonly (Controls.Any | Controls.Action<unknown, Controls.Trigger<false> | Controls.Hold | Controls.Axis | Controls.Vector>)[]

export interface Structure<T extends Types, U, B> {
  /** What this scene depends on: scenes, controls and, for local scenes, Effect services. Its own children are implied. */
  readonly uses?: U
  /** Selected from the state each tick commits. */
  readonly children?: (self: Self<T>) => B
  readonly captures?: Captures | ((self: Self<T>) => Captures)
}

export type Program<T extends Types, E> = {
  /** Reactions to other scenes and to controls, by contract name. */
  readonly on?: On<T, E>
  readonly step?: ($: Turn<T, E>) => Out<T, E>
}
  & ({} extends T["Model"] ? { readonly init?: Init<T> } : { readonly init: Init<T> })
  & ([T["Messages"]] extends [never] ? {} : { readonly update: Update<T, E> })
/** Runs before the scene is visible to others, so it cannot read them. */
type Init<T extends Types> = ($: Omit<Self<T>, "model"> & { readonly random: Random }) => T["Model"]

// ---------------------------------------------------------------------------------------------------------------------
// For view hosts and test tools
// ---------------------------------------------------------------------------------------------------------------------

export type TypesOf<L extends AnyLogic> = LogicTypes<L>
export type ScopeOf<L extends AnyLogic> = Info<L> extends { readonly Uses: infer U extends readonly unknown[]; readonly Children: infer B } ? InScope<U, B> : never
export type Placed<L extends AnyLogic> = LogicOf<Info<L>["Children"][keyof Info<L>["Children"]]>
export type PropsArg<L extends AnyLogic> = PropsOption<LogicTypes<L>>
/** How a view or a test starts one scene outside `children`. */
export type StartOptions<L extends AnyLogic, W> = PropsOption<LogicTypes<L>> & { readonly owner?: W }
  & ([LogicTypes<L>["Key"]] extends [never] ? {} : { readonly key: LogicTypes<L>["Key"] })
export type StartRequirements<L extends AnyLogic, W> = Owned<Requirements<L>, W>
/** A view speaks for a person: player messages in a simulation, any own message in a local scene. */
export type ViewMessage<T extends Types> = T["Realm"] extends "simulation"
  ? Extract<T["Messages"], { readonly source: "player" }>["Type"] : Payload<T["Messages"]>
