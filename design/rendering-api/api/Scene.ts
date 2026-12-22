import type { Effect, Schema } from "effect"
import type * as Event from "./Event.ts"
import type * as Input from "./Input.ts"
import type * as Message from "./Message.ts"
import type * as Player from "./Player.ts"

// ---------------------------------------------------------------------------------------------------------------------
// Contract: what other modules may know about a scene. A contract is also the typed key others reach it by.
// ---------------------------------------------------------------------------------------------------------------------

/**
 * `simulation` scenes run on every peer, live in the checkpoint and are re-run by rollback.
 * `local` scenes run once per host tick on one machine and appear in no checkpoint.
 */
export type Tier = "simulation" | "local"

export interface Options {
  readonly name: string
  /** Makes the scene a collection: siblings are told apart by this value. `Player.Id` also makes a player its owner. */
  readonly key?: Schema.ConstraintCodec<unknown, unknown>
  readonly props?: Schema.ConstraintCodec<unknown, unknown>
  readonly model?: Schema.ConstraintCodec<unknown, unknown>
  readonly messages?: readonly Message.Any[]
  readonly events?: readonly Event.Any[]
  /** The actions this scene listens to, under the names its handlers use. */
  readonly input?: Input.Group
  /** The actions nothing outside this scene's subtree receives while it exists. A modal is a scene that captures. */
  readonly captures?: Input.Captures
}

type Decoded<O, K extends string, Otherwise> = O extends { readonly [P in K]: Schema.Constraint } ? O[K]["Type"] : Otherwise
type Instances<O, K extends string> = O extends { readonly [P in K]: readonly { readonly Type: infer A }[] } ? A : never
type PlayerMessages<O> = O extends { readonly messages: readonly (infer C)[] }
  ? C extends { readonly source: "player"; readonly Type: infer A } ? A : never : never

/** Everything the types need to know about a contract, already decoded. */
export interface Shape {
  readonly name: string
  readonly tier: Tier
  readonly key: unknown
  readonly props: unknown
  readonly model: unknown
  readonly message: unknown
  readonly submits: unknown
  readonly event: unknown
  readonly input: unknown
  readonly shares: unknown
}
export interface ShapeOf<T extends Tier, O extends Options, V> {
  readonly name: O["name"]
  readonly tier: T
  readonly key: Decoded<O, "key", undefined>
  readonly props: Decoded<O, "props", {}>
  readonly model: Decoded<O, "model", {}>
  readonly message: Instances<O, "messages">
  readonly submits: PlayerMessages<O>
  readonly event: Instances<O, "events">
  readonly input: O extends { readonly input: infer G } ? G : {}
  readonly shares: V
}

type Published<O extends Options> = {
  readonly model: Decoded<O, "model", {}>
  readonly props: Decoded<O, "props", {}>
}
type Declare<T extends Tier> = <const O extends Options, V = never>(
  options: { readonly [K in keyof O]: O[K] } & Record<Exclude<keyof O, keyof Options | "shares">, never> & {
    /** The public view of the model. Without it nobody can read the scene, only message it and handle its events. */
    readonly shares?: (state: Published<O>) => V
  }
) => Definition<ShapeOf<T, O, V>>

/** Declare a scene of the replicated, deterministic simulation. */
export declare const simulation: Declare<"simulation">
/** Declare a scene of this machine's presentation: shell, HUD, menus. Same primitives, no checkpoint. */
export declare const local: Declare<"local">

/** The typed key. Import it to read, message or listen to a scene without importing its logic. */
export interface Contract<out S extends Shape> {
  readonly name: S["name"]
  readonly "~arcadekit/Shape": S
}
export interface Definition<S extends Shape> extends Contract<S> {
  /** Implement the contract. */
  readonly logic: <const U extends readonly Dependency<S["tier"]>[] = [], const B extends Children<S["tier"]> = {},
    const P extends Program<S, U> = Program<S, U>>(
    program: {
      /** The scenes this one reads, messages or listens to: its own children, or children of an ancestor. */
      readonly uses?: U
      /** Select child scenes from own state, on every commit. */
      readonly children?: (state: Selection<S>) => B
    } & P & Program<S, NoInfer<U>> & Exact<S, P>
  ) => Logic<S, U, B, Exclude<Requires<U>, Selected<B>> | Exclude<ChildrenRequire<B>, Provides<S, B>> | Services<P>>
}
export type AnyContract = Contract<Shape>
type ShapeIn<C> = C extends Contract<infer S> ? S : never

// ---------------------------------------------------------------------------------------------------------------------
// Dependencies: resolved by scope, not by wiring.
// ---------------------------------------------------------------------------------------------------------------------

/** Requirement for a tree that has this scene in scope. No Layer can satisfy it. */
export interface InScope<in out Name extends string> {
  readonly "~arcadekit/InScope": (_: Name) => Name
}

/** A dependency that may be missing: reads give `undefined` and sends are dropped. */
export interface Optional<out C> { readonly "~arcadekit/Optional": C }
export declare function optional<C extends AnyContract>(scene: C): Optional<C>

/** The simulation cannot depend on local scenes. Local scenes can depend on both. */
type Visible<T extends Tier> = Contract<Omit<Shape, "tier"> & { readonly tier: T extends "local" ? Tier : "simulation" }>
export type Dependency<T extends Tier> = Visible<T> | Optional<Visible<T>>

type Used<U> = U extends readonly (infer D)[] ? D extends Optional<infer C> ? C : D : never
type Mandatory<U> = U extends readonly (infer D)[] ? D extends Optional<unknown> ? never : D : never
type IsKeyed<C> = ShapeIn<C>["key"] extends undefined ? false : true
type Address<C> = IsKeyed<C> extends true ? [key: ShapeIn<C>["key"]] : []
type Requires<U> = Mandatory<U> extends infer C ? C extends AnyContract ? InScope<ShapeIn<C>["name"]> : never : never
type Readable<C> = C extends AnyContract ? [ShapeIn<C>["shares"]] extends [never] ? never : C : never

export interface Reader<U> {
  /** What a scene in `uses` shares, as of the start of this round. A collection takes the key of one member. */
  readonly get: <C extends Readable<Used<U>>>(scene: C, ...key: Address<C>) =>
    IsKeyed<C> extends true ? ShapeIn<C>["shares"] | undefined
      : C extends Mandatory<U> ? ShapeIn<C>["shares"] : ShapeIn<C>["shares"] | undefined
  /** Every member of a collection in tree order, without the reader: a boat sees its rivals. */
  readonly all: <C extends Extract<Readable<Used<U>>, Contract<Shape & { readonly key: {} }>>>(scene: C) =>
    ReadonlyMap<ShapeIn<C>["key"], ShapeIn<C>["shares"]>
}

/** A simulation scene accepts only player messages from outside the simulation. */
type Accepts<From extends Tier, C> = From extends "local"
  ? ShapeIn<C>["tier"] extends "local" ? ShapeIn<C>["message"] : ShapeIn<C>["submits"]
  : ShapeIn<C>["message"]

// ---------------------------------------------------------------------------------------------------------------------
// Logic
// ---------------------------------------------------------------------------------------------------------------------

type Patch<M> = { readonly [K in keyof M]?: M[K] | ((value: M[K]) => M[K]) }

/**
 * An immutable transition. Every method returns a new one, and a handler returns the last one it made. In development
 * a handler that returns something older fails with its name, because the change would be lost.
 */
export type Step<S extends Shape, U = readonly [], R = never> =
  & Transition<S, U, R>
  & (S["tier"] extends "local" ? Effectful<S, U, R> : unknown)

export interface Transition<S extends Shape, U, R> {
  readonly "~arcadekit/Services"?: (_: never) => R
  readonly set: (model: S["model"]) => Step<S, U, R>
  readonly evolve: (patch: Patch<S["model"]>) => Step<S, U, R>
  readonly emit: (event: S["event"]) => Step<S, U, R>
  /** Deliver a message to a scene in `uses` in the next round of this tick. */
  readonly send: <C extends Used<U>>(scene: C, message: Accepts<S["tier"], C>, ...key: Address<C>) => Step<S, U, R>
  /** Deliver a message to this scene in `ticks` ticks, at least one. Scheduling the same key again replaces it. */
  readonly after: (key: string, ticks: number, message: S["message"]) => Step<S, U, R>
  readonly cancel: (key: string) => Step<S, U, R>
}

/** Only local scenes start effects. A simulation is re-run by every peer, so it can only be told a result. */
interface Effectful<S extends Shape, U, R> {
  /** Run an Effect outside the tick. Its result comes back as a message to this scene. */
  readonly run: <A extends S["message"] | void, R2>(effect: Effect.Effect<A, never, R2>) => Step<S, U, R | R2>
}

interface Common<S extends Shape> {
  readonly props: S["props"]
  readonly key: S["key"]
  readonly random: () => number
}
/** `$`: read-only state plus the transitions. Returning `$` itself keeps the model. */
export type Context<S extends Shape, U> = State<S> & Reader<U> & Step<S, U>
interface State<S extends Shape> extends Common<S> {
  readonly model: S["model"]
  readonly tick: number
  readonly dt: number
  /** The value of each action after routing. Neutral while a scene elsewhere captures it. */
  readonly input: { readonly [K in keyof S["input"]]: Input.Value<S["input"][K]> }
}
/** Who pressed: a roster member inside the simulation, a seat outside it. */
type Pressed<S extends Shape> = S["tier"] extends "simulation" ? { readonly player: Player.Id } : { readonly seat: Player.Seat }

/** A player message says who submitted it. A scene owned by one player only ever sees its owner's. */
type Submitted<S extends Shape, A> = [A] extends [S["submits"]] ? Pressed<S> : unknown

type Next<S extends Shape, U> = S["model"] | Step<S, U, unknown>
type Tagged<A> = A extends { readonly _tag: infer T extends string } ? T : never
type Handlers<A, $, N> = { readonly [T in Tagged<A>]: ($: $, value: Extract<A, { readonly _tag: T }>) => N }
type Emitters<C> = C extends AnyContract ? [ShapeIn<C>["event"]] extends [never] ? never : C : never

/** A scene keyed by player belongs to that player. Nothing can share it. */
type Shareable<S extends Shape> = S["tier"] extends "local" ? [S["key"]] extends [Player.Id] ? never : "shared" : never

interface Behavior<S extends Shape, U> {
  /**
   * A local scene belongs to the seat whose press or message opened it, and hears only that seat. `"shared"` lets every
   * seat operate it, which is right for a title screen and wrong for a dialog one player opened.
   */
  readonly owner?: Shareable<S>
  /** Handle a press. Every scene the press reaches handles it, because only `captures` excludes. */
  readonly press?: [Input.Buttons<S["input"]>] extends [never] ? never
    : { readonly [K in Input.Buttons<S["input"]>]?: ($: Context<S, U> & Pressed<S>) => Next<S, U> }
  /** Handle events of the scenes in `uses`, by scene name and event tag. `$.from` is the emitter's key. */
  readonly on?: [Emitters<Used<U>>] extends [never] ? never : { readonly [C in Emitters<Used<U>> as ShapeIn<C>["name"]]?:
    Partial<Handlers<ShapeIn<C>["event"], Context<S, U> & { readonly from: ShapeIn<C>["key"] }, Next<S, U>>> }
  /** Runs last on every tick. */
  readonly step?: ($: Context<S, U>) => Next<S, U>
}
/** Reject options and handlers that name nothing, which inferring `P` would otherwise let through. */
type Exact<S extends Shape, P> =
  & Record<Exclude<keyof P, "uses" | "children" | "owner" | "init" | "update" | "press" | "on" | "step">, never>
  & (P extends { readonly update: infer H } ? { readonly update: Record<Exclude<keyof H, Tagged<S["message"]>>, never> } : unknown)
type Init<S extends Shape> = ($: Common<S>) => S["model"]
export type Program<S extends Shape, U> = Behavior<S, U>
  & ({} extends S["model"] ? { readonly init?: Init<S> } : { readonly init: Init<S> })
  & ([S["message"]] extends [never] ? { readonly update?: never }
    : { readonly update: { readonly [T in Tagged<S["message"]>]: (
      $: Context<S, U> & Submitted<S, Extract<S["message"], { readonly _tag: T }>>,
      message: Extract<S["message"], { readonly _tag: T }>
    ) => Next<S, U> } })

// A program without handlers infers as its constraint, whose services are `unknown`: that means none.
type Returned<F> = F extends (...args: never[]) => infer N
  ? N extends { readonly "~arcadekit/Services"?: (_: never) => infer R } ? unknown extends R ? never : R : never : never
type Deep<H> = H extends (...args: never[]) => unknown ? Returned<H>
  : H extends object ? { [K in keyof H]: Deep<H[K]> }[keyof H] : never
type Services<P> = { [K in keyof P]: K extends "update" | "press" | "on" | "step" ? Deep<P[K]> : never }[keyof P]

/** A contract with its behavior. Pure and headless: `Replay`, `Story` and servers need nothing else. */
export interface Logic<S extends Shape, U, B, out R> {
  readonly contract: Contract<S>
  readonly uses: U
  readonly "~arcadekit/Children": B
  readonly "~arcadekit/Requirements"?: (_: never) => R
}
export type AnyLogic = Logic<Shape, unknown, unknown, unknown>
export type ShapeOfLogic<L> = L extends { readonly contract: Contract<infer S> } ? S : never
export type RequirementsOf<L> = L extends { readonly "~arcadekit/Requirements"?: (_: never) => infer R } ? R : never

// ---------------------------------------------------------------------------------------------------------------------
// Children
// ---------------------------------------------------------------------------------------------------------------------

export interface Selection<S extends Shape> {
  readonly model: S["model"]
  readonly props: S["props"]
  readonly key: S["key"]
  /** Members of the session's roster in slot order. Seats, numbered from "0", outside a session. */
  readonly players: readonly Player.Id[]
}

export type Placement<S extends Shape> =
  & ({} extends S["props"] ? { readonly props?: S["props"] } : { readonly props: S["props"] })
  /** Identity among siblings. A different key is a different instance, so changing it restarts the scene. */
  & (S["key"] extends undefined ? { readonly key?: string | number } : { readonly key: S["key"] })

export interface Child<out L extends { readonly contract: AnyContract }, out Mount extends "tree" | "session" = "tree"> {
  readonly logic: L
  readonly mount: Mount
}
/** Select a child of the same tier. Simulations enter a local scene through `Session`. */
export declare function child<S extends Shape, U, B, R>(
  logic: Logic<S, U, B, R>,
  ...options: {} extends Placement<S> ? [options?: Placement<S>] : [options: Placement<S>]
): Child<Logic<S, U, B, R>>

type In<T extends Tier, Key> = { readonly contract: Contract<Omit<Shape, "tier" | "key"> & { readonly tier: T; readonly key: Key }> }
type Selectable<T extends Tier, Key> = T extends "simulation" ? Child<In<"simulation", Key>>
  : Child<In<"local", Key>> | Child<In<"simulation", Key>, "session">
/** One named entry is a child, nothing, or an array of keyed children. */
export type Children<T extends Tier> = Readonly<Record<string,
  Selectable<T, unknown> | false | null | undefined | readonly Selectable<T, {}>[]>>

type Entry<V> = V extends readonly (infer C)[] ? C : V
export type LogicIn<V> = Entry<V> extends infer C ? C extends { readonly logic: infer L } ? L : never : never
type ChildrenRequire<B> = { readonly [K in keyof B]: RequirementsOf<LogicIn<B[K]>> }[keyof B]
type NameIn<V> = ShapeOfLogic<LogicIn<V>>["name"]
/**
 * The children a scene always selects. A conditional child is not certain, so depending on it takes `Scene.optional`.
 * An array is certain because an empty collection still reads.
 */
type Selected<B> = {
  readonly [K in keyof B]: [Extract<B[K], false | null | undefined>] extends [never] ? InScope<NameIn<B[K]>> : never
}[keyof B]
/** What a scene puts in scope for its subtree. It never provides itself to itself, since a lookup skips the reader. */
export type Provides<S extends Shape, B> = InScope<S["name"]> | Selected<B>

/** Every name a logic may select, certain or not. */
export type SelectedNames<B> = { readonly [K in keyof B]: NameIn<B[K]> }[keyof B]
