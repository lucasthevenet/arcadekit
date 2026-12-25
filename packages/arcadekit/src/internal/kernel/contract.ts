/**
 * The typed surface over the kernel: a contract is a value other modules import, and one `logic` call implements it.
 *
 * `Scene.ts` re-exports what is public here. Everything in this file compiles down to the untyped `Record_` of
 * `records.ts`, so the types are the only place that knows about schemas, actions and messages.
 */
import type * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as SchemaAST from "effect/SchemaAST"
import type * as Scope from "effect/Scope"
import type * as Stream from "effect/Stream"
import type * as Command from "../../commands/Command.js"
import type * as Component from "../../ecs/Component.js"
import type * as Entity from "../../ecs/Entity.js"
import type * as Prefab from "../../ecs/Prefab.js"
import type { Seated } from "../../ecs/System.js"
import {
  type Action, type Buttons, type Captures, type Choices, type DataOf, type Group, type Pressable, type Values
} from "../../input/actions.js"
import type * as Message from "../../Message.js"
import type * as World from "../world.js"
import { sync } from "../data.js"
import { pressable } from "../input.js"
import { jsonOf } from "../json.js"
import { Id as PlayerId } from "../../Player.js"
import { checkOf } from "./checks.js"
import type { Child as Selection_, Model, Record_, Transition as Change, Turn } from "./records.js"
import { DraftOf, draftOf } from "./turn.js"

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
  /** What another scene, a timer or an effect may tell this scene. `on` handles every one of them. */
  readonly accepts?: readonly Message.Any[]
  /** What this scene announces. A scene that lists this one in `uses` hears it in `on`, under this scene's name. */
  readonly emits?: readonly Message.Any[]
  /** What a player can do here: the axes this scene reads, and the buttons and choices `on` handles by these names. */
  readonly input?: Group
  /** The actions nothing outside this scene's subtree receives while it exists. A modal is a scene that captures. */
  readonly captures?: Captures
  /**
   * An ECS world that this scene owns. It is saved, rolled back, replayed and fingerprinted with the node. A scene
   * below reads it only when it lives there, with `within`.
   */
  readonly world?: World.Plan
  /**
   * The world this scene lives in, which a scene above it owns. The scene is one entity there, with the components in
   * `parts`: it enters the world when it mounts and leaves with it. Any scene that owns this world can hold it.
   */
  readonly within?: World.Plan
  /** The components of that entity, by the names `$.parts` and `$.put` give them, such as `Body.parts`. */
  readonly parts?: World.Parts
}

type Decoded<O, K extends string, Otherwise> =
  O extends { readonly [P in K]: Schema.Constraint } ? O[K]["Type"] : Otherwise
type Accepted<O> = O extends { readonly accepts: readonly Message.Any[] } ? O["accepts"][number]["Type"] : never
type Authorized<O> = O extends { readonly accepts: readonly Message.Any[] }
  ? Extract<O["accepts"][number], { readonly source: "authority" }>["Type"] : never
type Emitted<O> = O extends { readonly emits: readonly Message.Any[] } ? O["emits"][number]["Type"] : never
type Inputs<O> = O extends { readonly input: infer G } ? G : {}

/** Everything the types need to know about a contract, already decoded. */
export interface Shape {
  readonly name: string
  readonly tier: Tier
  readonly key: unknown
  readonly props: unknown
  readonly model: unknown
  readonly accepts: unknown
  /** The accepted messages that only the session authority sends. */
  readonly authorizes: unknown
  readonly emits: unknown
  readonly input: unknown
  readonly shares: unknown
  /** What this scene's ECS world looks like to a reader, and `undefined` when it declared none. */
  readonly world: unknown
  /** The same world to a writer. */
  readonly writer: unknown
  /** What the world this scene lives in looks like to it, and `undefined` when it lives in none. */
  readonly within: unknown
  /** What its entity holds there. */
  readonly parts: unknown
  /** What its entity starts with: every part that is no tag. */
  readonly placing: unknown
}

type PartsOf<O> = O extends { readonly parts: infer P extends World.Parts } ? P : undefined
type Held<P> = P extends World.Parts ? { readonly [K in keyof P]: Component.Data<P[K]> } : undefined

export interface ShapeOf<T extends Tier, O extends Options, V> {
  readonly name: O["name"]
  readonly tier: T
  readonly key: Decoded<O, "key", undefined>
  readonly props: Decoded<O, "props", {}>
  readonly model: Decoded<O, "model", {}>
  readonly accepts: Accepted<O>
  readonly authorizes: Authorized<O>
  readonly emits: Emitted<O>
  readonly input: Inputs<O>
  readonly shares: V
  readonly world: O extends { readonly world: World.Plan<infer R, unknown> } ? R : undefined
  readonly writer: O extends { readonly world: World.Plan<unknown, infer W> } ? W : undefined
  readonly within: O extends { readonly within: World.Plan<infer R, unknown> } ? R : undefined
  readonly parts: Held<PartsOf<O>>
  readonly placing: PartsOf<O> extends infer P extends World.Parts ? Prefab.Props<P> : undefined
}

type Published<O extends Options> = {
  readonly model: Decoded<O, "model", {}>
  readonly props: Decoded<O, "props", {}>
} & (O extends { readonly parts: World.Parts } ? { readonly parts: Held<PartsOf<O>> } : unknown)

/** What an invariant judges: the whole of one node, its world included, which no other scene can see. */
type Judged<O extends Options> = Published<O>
  & (O extends { readonly world: World.Plan<infer W, unknown> } ? { readonly world: W } : unknown)

/**
 * Rules that hold in every commit, by name. One that answers false stops the tick with `InvariantViolation` and the
 * commit before it stands. A checkpoint that breaks one is refused.
 */
type Invariants<O extends Options> = Readonly<Record<string, (state: Judged<O>) => boolean>>

/** The typed key. Import it to read, message or listen to a scene without importing its logic. */
export interface Contract<out S extends Shape> {
  readonly name: S["name"]
  readonly "~arcadekit/Shape": S
}
export type AnyContract = Contract<Shape>
type ShapeIn<C> = C extends Contract<infer S> ? S : never

export interface Declared<S extends Shape> extends Contract<S> {
  /** Implement the contract. */
  readonly logic: <
    const U extends readonly Dependency<S["tier"]>[] = [],
    const B extends Picks<S["tier"]> = {},
    const P extends Program<S, U> = Program<S, U>
  >(
    program: {
      /** The scenes this one reads, messages or listens to: its own children, or children of an ancestor. */
      readonly uses?: U
      /** Select child scenes from own state, on every commit. */
      readonly children?: (state: Selection<S>) => B
    } & P & Program<S, NoInfer<U>> & Exact<S, NoInfer<U>, P>
  ) => Logic<
    S, U, B,
    | Exclude<Requires<U>, Provided<B>> | Exclude<ChildrenRequire<B>, Provides<S, B>> | Services<P>
    | World.Needs<S["world"]> | Ground<S["within"]>
  >
}

// ---------------------------------------------------------------------------------------------------------------------
// Dependencies: resolved by scope, not by wiring.
// ---------------------------------------------------------------------------------------------------------------------

/** Requirement for a tree that has this scene in scope, or this world. No Layer can satisfy it. */
export interface InScope<in out Name> {
  readonly "~arcadekit/InScope": (_: Name) => Name
}

/** What a scene that lives in a world asks of the tree above it, and what the scene that owns the world answers. */
type Ground<W> = [W] extends [undefined] ? never : InScope<W>

/** A dependency that may be missing: reads give `undefined` and sends are dropped. */
export interface Optional<out C> {
  readonly "~arcadekit/Optional": C
}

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

/**
 * The scenes of a session in the state a scene does not read by itself: `predicted` for a local scene, `confirmed` for
 * a view inside the session. A scene may be in one state and not in the other, so each read may be `undefined`. In a
 * session of this machine alone nothing is predicted, and both states are the same commit.
 */
export interface SessionReader<U> {
  readonly get: <C extends Extract<Readable<Used<U>>, Visible<"simulation">>>(scene: C, ...key: Address<C>) =>
    ShapeIn<C>["shares"] | undefined
  /** Every member of a collection in that state, in tree order. */
  readonly all: <
    C extends Extract<Readable<Used<U>>, Visible<"simulation"> & Contract<Shape & { readonly key: {} }>>
  >(scene: C) => ReadonlyMap<ShapeIn<C>["key"], ShapeIn<C>["shares"]>
}

/** What a local scene and its view find beside `get` and `all`, which read what a session has confirmed. */
interface Predicting<U> {
  /**
   * What the player sees of a session now, which a rollback may still take back. Read it to draw what moves and to
   * decide what a press means. `get`, `all` and `on` are told only what the session has confirmed.
   */
  readonly predicted: SessionReader<U>
}

/** What a view inside a session finds beside its model, `get` and `all`, which are what the session predicts. */
interface Confirming<S extends Shape, U> {
  /**
   * What the session has confirmed, which nothing takes back: draw a score or a winner from it. `model` is this scene's
   * own, and `undefined` until the session confirms that the scene is there. So is `parts`, for a scene in a world.
   */
  readonly confirmed: SessionReader<U> & {
    readonly model: S["model"] | undefined; readonly parts: S["parts"] | undefined
  }
}

/** The state of a session a view of this tier does not read by itself. */
type OtherState<S extends Shape, U> = S["tier"] extends "local" ? Predicting<U> : Confirming<S, U>

/**
 * What a view reads: the scenes its logic reads, and those it names in its own `uses`. A view never decides a tick, so
 * the view of a simulation may read a local scene, such as the camera of the machine that draws it. The logic did not
 * ask for these, so nothing promises they are mounted, and each read may be `undefined`.
 */
export type Reading<S extends Shape, U, Also> = ReadingOf<S, U | { readonly [I in keyof Also]: Optional<Also[I]> }>
type ReadingOf<S extends Shape, U> = Reader<U> & OtherState<S, U>

/** A scene with a key, which stands for many. A read of it names one member. */
type Collection = Contract<Shape & { readonly key: {} }>

/** Blend one number of a model. Without a scene before it, `read` is given the model and the parts of the view's own scene. */
interface LerpOwn<S extends Shape, A> {
  (read: (model: S["model"], parts: S["parts"]) => number): A
}

/** Nothing is blended where `get` gives `undefined`: the scene may not be there, or share that. */
type Blended<U, C, B> = C extends Mandatory<U> ? undefined extends ShapeIn<C>["shares"] ? B | undefined : B : B | undefined

/** Blend one number of what a scene shares, read as `get` beside it reads that scene. */
interface LerpUsed<U> {
  <C extends Exclude<Readable<Used<U>>, Collection>>(scene: C, read: (shared: ShapeIn<C>["shares"]) => number):
    Blended<U, C, number>
  <C extends Extract<Readable<Used<U>>, Collection>>(
    scene: C, key: ShapeIn<C>["key"], read: (shared: ShapeIn<C>["shares"]) => number
  ): number | undefined
}

/** The same for the state of a session that this view does not read by itself. */
interface LerpSession<U> {
  <C extends Exclude<Extract<Readable<Used<U>>, Visible<"simulation">>, Collection>>(
    scene: C, read: (shared: ShapeIn<C>["shares"]) => number
  ): number | undefined
  <C extends Extract<Readable<Used<U>>, Visible<"simulation"> & Collection>>(
    scene: C, key: ShapeIn<C>["key"], read: (shared: ShapeIn<C>["shares"]) => number
  ): number | undefined
}

/**
 * What to show of a value `alpha` of the way from `previous`, which the last tick showed, to `now`. The two are the same
 * when the scene was not there at the last tick.
 */
type Mix<A, B> = (previous: A, now: A, alpha: number) => B

/** Blend any value of a model. Without a scene before it, `read` is given the model of the view's own scene. */
interface BetweenOwn<S extends Shape, None = never> {
  <A, B>(read: (model: S["model"], parts: S["parts"]) => A, mix: Mix<A, B>): B | None
}

/** Blend any value of what a scene shares, read as `get` beside it reads that scene. */
interface BetweenUsed<U> {
  <C extends Exclude<Readable<Used<U>>, Collection>, A, B>(
    scene: C, read: (shared: ShapeIn<C>["shares"]) => A, mix: Mix<A, B>
  ): Blended<U, C, B>
  <C extends Extract<Readable<Used<U>>, Collection>, A, B>(
    scene: C, key: ShapeIn<C>["key"], read: (shared: ShapeIn<C>["shares"]) => A, mix: Mix<A, B>
  ): B | undefined
}

/** The same for the state of a session that this view does not read by itself. */
interface BetweenSession<U> {
  <C extends Exclude<Extract<Readable<Used<U>>, Visible<"simulation">>, Collection>, A, B>(
    scene: C, read: (shared: ShapeIn<C>["shares"]) => A, mix: Mix<A, B>
  ): B | undefined
  <C extends Extract<Readable<Used<U>>, Visible<"simulation"> & Collection>, A, B>(
    scene: C, key: ShapeIn<C>["key"], read: (shared: ShapeIn<C>["shares"]) => A, mix: Mix<A, B>
  ): B | undefined
}

/**
 * `lerp` and `between` beside every read of a view that is drawn between two ticks, which is a renderer's. An HTML view
 * is drawn once per commit and has nothing to blend.
 */
export type Blending<S extends Shape, U, Also> =
  BlendingOf<S, U | { readonly [I in keyof Also]: Optional<Also[I]> }>
type BlendingOf<S extends Shape, U> = {
  /**
   * One number at `alpha` between the previous tick and this one, for smooth motion on any display.
   *
   * `h.lerp(m => m.x)` reads this scene's model. `h.lerp(Duel, m => m.x)` reads what a scene in `uses` shares, as
   * `h.get(Duel)` does, and `h.lerp(Boat, key, m => m.x)` one member of a collection. It is `undefined` where `get` is.
   * A scene that lives in a world has its parts beside the model: `h.lerp((_, { pose }) => pose.x)`.
   *
   * The previous model is the one this read gave at the last tick, **as it was shown then**. A rollback does not
   * rewrite it, so a correction is one glide from what the player saw to what is right. When a session runs no tick,
   * the two are the same and the scene stands still. A scene that was not there is shown where it is.
   */
  readonly lerp: LerpOwn<S, number> & LerpUsed<U>
  /**
   * `lerp` for anything that is not one number: a rotation, an angle, a position, a list whose things come and go.
   *
   * `h.between(m => m.facing, Quat.slerp)` hands `mix` what `read` gives of the previous model, what it gives of this
   * one, and `alpha`, and returns what `mix` does. Name another scene in front, as in `lerp`. `mix` sees both values, so
   * it is also where a thing that was put somewhere else is kept from flying there. A view may run more than once for a
   * frame, so `read` and `mix` must be pure.
   */
  readonly between: BetweenOwn<S> & BetweenUsed<U>
} & (S["tier"] extends "local"
  ? { readonly predicted: { readonly lerp: LerpSession<U>; readonly between: BetweenSession<U> } }
  : {
    readonly confirmed: {
      readonly lerp: LerpOwn<S, number | undefined> & LerpSession<U>
      readonly between: BetweenOwn<S, undefined> & BetweenSession<U>
    }
  })

/** What one scene may send another. From outside, only a player's input reaches a simulation. */
type Sendable<From extends Tier, C> = From extends "local"
  ? ShapeIn<C>["tier"] extends "local" ? ShapeIn<C>["accepts"]
    : "A local scene cannot send a message to a simulation. Press its input with $.press"
  : ShapeIn<C>["accepts"]

// ---------------------------------------------------------------------------------------------------------------------
// Logic
// ---------------------------------------------------------------------------------------------------------------------

type Patch<M> = { readonly [K in keyof M]?: M[K] | ((value: M[K]) => M[K]) }

/**
 * An immutable transition. Every method returns a new one, and a handler returns the last one it made. In development
 * a handler that returns something older fails with its name, because the change would be lost.
 *
 * A simulation scene has no `run`: every peer re-runs it, so it can only be told the result of an effect.
 */
export type Step<S extends Shape, U = readonly [], R = never> =
  & Transition<S, U, R>
  & (S["tier"] extends "local" ? Effectful<S, U, R> : unknown)
  & (S["tier"] extends "simulation" ? Spawning<S, U, R> : unknown)
  & ([S["writer"]] extends [undefined] ? unknown : Writing<S, U, R>)
  & ([S["parts"]] extends [undefined] ? unknown : Moving<S, U, R>)

export interface Transition<S extends Shape, U = readonly [], R = never> {
  readonly "~arcadekit/Services"?: (_: never) => R
  readonly set: (model: S["model"]) => Step<S, U, R>
  readonly evolve: (patch: Patch<S["model"]>) => Step<S, U, R>
  /** Announce a message of `emits` to every scene that lists this one in `uses`. They hear it later in this tick. */
  readonly emit: (message: S["emits"]) => Step<S, U, R>
  /** Send a message to one scene in `uses`, which handles it later in this tick. */
  readonly send: <C extends Used<U>>(scene: C, message: Sendable<S["tier"], C>, ...key: Address<C>) => Step<S, U, R>
  /** Send this scene a message in `ticks` ticks, at least one. Scheduling the same key again replaces it. */
  readonly after: (key: string, ticks: number, message: S["accepts"]) => Step<S, U, R>
  readonly cancel: (key: string) => Step<S, U, R>
}

/** Only local scenes start effects. A simulation is re-run by every peer, so it can only be told a result. */
interface Effectful<S extends Shape, U, R> {
  /**
   * Run an Effect or a command ticket outside the tick. Its result comes back as a message to this scene, in a later
   * frame of the seat the handler ran for. A ticket's schedule (`Command.latest` and the rest) is kept per scene. The
   * scene hears nothing from a ticket it has replaced, not even an answer that had already arrived.
   */
  readonly run: <A extends S["accepts"] | void, R2>(
    work: Effect.Effect<A, never, R2> | Command.Request<A, never, R2>
  ) => Step<S, U, R | Exclude<R2, Scope.Scope>>
  /**
   * Keep a stream of messages for this scene alive under a key: a timer, a socket, a store. A key that already runs
   * keeps its feed, so `step` may watch on every tick; a different key is a different feed. Unmounting the scene,
   * or `unwatch`, stops it. Include whatever the feed depends on in the key.
   */
  readonly watch: <A extends S["accepts"], R2>(key: string, stream: Stream.Stream<A, never, R2>) =>
    Step<S, U, R | Exclude<R2, Scope.Scope>>
  /** Stop the feed under this key. The scene hears nothing more from it, not even what it had already sent. */
  readonly unwatch: (key: string) => Step<S, U, R>
  /**
   * Press a button, or make a choice, for the seat this handler ran for. It enters that seat's next frame as a device's
   * input would, so every scene that lists it hears it, a simulation's included.
   */
  readonly press: (input: Pressable) => Step<S, U, R>
}

/** A scene of a collection that `Scene.many` holds. Its key is the number it was spawned under. */
type Spawnable<C> = Extract<C, Contract<Shape & { readonly key: number }>>

/** Only a simulation holds collections that handlers spawn into. */
interface Spawning<S extends Shape, U, R> {
  /**
   * Add a member to a collection that this scene or the nearest one above it holds with `Scene.many`. It mounts at the
   * commit of this tick, and it belongs to the scene that holds the collection: it outlives the scene that spawned it.
   * Nothing happens when the dependency is optional and no collection is open.
   */
  readonly spawn: <C extends Spawnable<Used<U>>>(
    scene: C, ...props: {} extends ShapeIn<C>["props"] ? [props?: ShapeIn<C>["props"]] : [props: ShapeIn<C>["props"]]
  ) => Step<S, U, R>
  /**
   * End this scene at the commit of this tick, with everything below it. It hears nothing more until then, so what ends
   * it happens once. Only a scene that was spawned can. Any other
   * one is there because `children` of the scene above it says so, and that is where it ends.
   */
  readonly free: () => Step<S, U, R>
}

/** Who can see a world can speak to the scenes that live there. */
interface Telling<S extends Shape, U, R> {
  /**
   * Send a message to the scene that lives at an entity, such as the one a contact or a ray hit. The sender does not
   * say which scene that is. One that does not accept the message hears nothing, and so does an entity with no scene.
   */
  readonly tell: (entity: Entity.Ref, message: { readonly _tag: string }) => Step<S, U, R>
}

type Patches<P> = { readonly [K in keyof P]?: P[K] | ((value: P[K]) => P[K]) }

/** Only a scene that lives in a world has parts, and it alone writes them beside the systems of that world. */
interface Moving<S extends Shape, U, R> extends Telling<S, U, R> {
  /**
   * Replace parts of this scene's own entity, by value or from the previous value, as `evolve` does for the model. The
   * systems of the world see it in this tick when it is put in `step` or on input.
   */
  readonly put: (patch: Patches<Omit<S["placing"] & {}, never>>) => Step<S, U, R>
}

/** Only a scene that declares a world can edit one. The edit runs once this transition is the one the handler keeps. */
interface Writing<S extends Shape, U, R> extends Telling<S, U, R> {
  readonly write: (change: (world: S["writer"]) => undefined) => Step<S, U, R>
}

interface Common<S extends Shape> {
  readonly props: S["props"]
  readonly key: S["key"]
  readonly random: () => number
}

/** Only a local scene may ask: a simulation cannot see the session it is inside, let alone save it. */
interface Saving {
  /**
   * The checkpoint of the session this scene selected under one name of its `children`, or `undefined`
   * while that entry is not a live session. Hand it to `Save` with `$.run`, and back to `Session.local` to resume.
   */
  readonly checkpoint: (name: string) => string | undefined
}

interface Worlded<S extends Shape> {
  /** This scene's ECS world, with the edits every handler of this tick has already made. */
  readonly world: S["world"]
}

interface Living<S extends Shape> {
  /** The world this scene lives in, for its queries, such as a ray against every body. Only `put` changes it. */
  readonly world: S["within"]
  /** This scene's own entity there. A contact it hears has it as `a`. */
  readonly entity: Entity.Ref
  /** What that entity holds, with what this scene has put in this tick. */
  readonly parts: S["parts"]
}

interface Own<S extends Shape> extends Common<S> {
  readonly model: S["model"]
  readonly tick: number
  readonly dt: number
  /** The value of each action after routing. Neutral while a scene elsewhere captures it. */
  readonly input: Values<S["input"]>
  /**
   * Every member of the roster in slot order, with what `input` holds for that member alone. In a local scene the
   * members are the seats of this machine.
   */
  readonly seats: readonly Seated<Values<S["input"]>>[]
}

/** `$`: read-only state plus the transitions. Returning `$` itself keeps the model. */
export type Context<S extends Shape, U> =
  & Own<S>
  & Reader<U>
  & Step<S, U>
  & (S["tier"] extends "local" ? Saving & Predicting<U> : unknown)
  & ([S["world"]] extends [undefined] ? unknown : Worlded<S>)
  & ([S["parts"]] extends [undefined] ? unknown : Living<S>)

/** Who pressed or chose: a roster member inside the simulation, a seat outside it. */
type Pressed<S extends Shape> = S["tier"] extends "simulation"
  ? { readonly player: PlayerId } : { readonly seat: number }

type Next<S extends Shape, U> = S["model"] | Step<S, U, unknown>
type Tagged<A> = A extends { readonly _tag: infer T extends string } ? T : never
type Handlers<A, $, N> = { readonly [T in Tagged<A>]: ($: $, message: Extract<A, { readonly _tag: T }>) => N }
type Emitters<C> = C extends AnyContract ? [ShapeIn<C>["emits"]] extends [never] ? never : C : never

/** A scene keyed by player belongs to that player. Nothing can share it. */
type Shareable<S extends Shape> = S["tier"] extends "local" ? [S["key"]] extends [PlayerId] ? never : "shared" : never

interface Behavior<S extends Shape, U> {
  /**
   * A local scene belongs to the seat whose input opened it, and hears only that seat. `"shared"` lets every seat
   * operate it, which is right for a title screen and wrong for a dialog one player opened.
   */
  readonly owner?: Shareable<S>
  /** Runs once on every tick, after everything in `on` that this tick's timers, messages and input called for. */
  readonly step?: ($: Context<S, U>) => Next<S, U>
}

/** Everything that can happen to a scene, by the name its contract gave it. */
type On<S extends Shape, U> =
  /** A message of `accepts` arrived. Each one has to be handled. */
  & Handlers<S["accepts"], Context<S, U>, Next<S, U>>
  /** A player pressed a button of `input`. */
  & { readonly [K in Buttons<S["input"]>]?: ($: Context<S, U> & Pressed<S>) => Next<S, U> }
  /** A player made a choice of `input`, which comes with data. */
  & { readonly [K in Choices<S["input"]>]?: ($: Context<S, U> & Pressed<S>, data: DataOf<S["input"][K]>) => Next<S, U> }
  /** A scene in `uses` emitted a message. `$.from` is that scene's key. */
  & {
    readonly [C in Emitters<Used<U>> as ShapeIn<C>["name"]]?: Partial<
      Handlers<ShapeIn<C>["emits"], Context<S, U> & { readonly from: ShapeIn<C>["key"] }, Next<S, U>>
    >
  }

/** The names `on` gives to what reaches the scene itself, and the scenes in `uses` it can listen to. */
type OwnNames<S extends Shape> = Tagged<S["accepts"]> | Buttons<S["input"]> | Choices<S["input"]>
type EmitterNames<U> = ShapeIn<Emitters<Used<U>>>["name"]
type EmittedBy<U, Name> = ShapeIn<Extract<Emitters<Used<U>>, { readonly name: Name }>>["emits"]

/** Why a name in `on` is wrong, as a type: the compiler prints it where the handler stands. */
type Misnamed<S extends Shape, U, Name, H> = Name extends string
  ? Name extends OwnNames<S>
    ? Name extends EmitterNames<U> ? `${Name} is also the name of a scene in uses. Rename one of them` : unknown
    : Name extends EmitterNames<U>
      ? { readonly [T in Exclude<keyof H, Tagged<EmittedBy<U, Name>>> & string]: `${Name} does not emit ${T}` }
    : `${Name} is no message in accepts, no button or choice in input and no scene in uses that emits`
  : never

/** Reject options and handlers that name nothing, which inferring `P` would otherwise let through. */
type Exact<S extends Shape, U, P> =
  & Record<Exclude<keyof P, "uses" | "children" | "owner" | "init" | "parts" | "on" | "step">, never>
  & (P extends { readonly on: infer H } ? { readonly on: { readonly [K in keyof H]: Misnamed<S, U, K, H[K]> } } : unknown)

/** What `init` may schedule: a timer due from the moment the node exists, since no handler of its own has run yet. */
interface Scheduling<S extends Shape> {
  /** Send this scene a message in `ticks` ticks, counted from the commit that mounts it. At least one. */
  readonly after: (key: string, ticks: number, message: S["accepts"]) => void
}

/** `init` fills the world from nothing, so it is the one handler that sees the writer and reads no other scene. */
type Init<S extends Shape> = (
  $:
    & Common<S>
    & ([S["accepts"]] extends [never] ? unknown : Scheduling<S>)
    & ([S["writer"]] extends [undefined] ? unknown : { readonly world: S["writer"] })
) => S["model"]

/** What the entity of a scene starts with. It runs when the scene mounts, after `init`, and cannot see the world yet. */
type Placing<S extends Shape> = [S["placing"]] extends [undefined] ? unknown
  : Record<string, never> extends S["placing"] ? unknown
  : { readonly parts: ($: Common<S> & { readonly model: S["model"] }) => S["placing"] }

export type Program<S extends Shape, U> = Behavior<S, U>
  & Placing<S>
  & ({} extends S["model"] ? { readonly init?: Init<S> } : { readonly init: Init<S> })
  /** One handler per thing that can happen: a message, a press, a choice, or a message a scene in `uses` emitted. */
  & ([S["accepts"]] extends [never] ? { readonly on?: On<S, U> } : { readonly on: On<S, U> })

// A program without handlers infers as its constraint, whose services are `unknown`: that means none.
type Returned<F> = F extends (...args: never[]) => infer N ? World.Needs<N> : never
type Deep<H> = H extends (...args: never[]) => unknown ? Returned<H>
  : H extends object ? { [K in keyof H]-?: Deep<H[K]> }[keyof H] : never
// `-?` keeps an omitted handler from adding `undefined` to what the logic requires.
type Services<P> = { [K in keyof P]-?: K extends "on" | "step" ? Deep<P[K]> : never }[keyof P]

/** A contract with its behavior. Pure and headless: a replay, a story and a server need nothing else. */
export interface Logic<S extends Shape, U, B, out R> {
  readonly contract: Contract<S>
  readonly uses: U
  readonly "~arcadekit/Children": B
  readonly "~arcadekit/Requirements"?: (_: never) => R
}
export type AnyLogic = Logic<Shape, unknown, unknown, unknown>
export type ShapeOfLogic<L> = L extends { readonly contract: Contract<infer S> } ? S : never
export type RequirementsOf<L> = L extends { readonly "~arcadekit/Requirements"?: (_: never) => infer R } ? R : never
/** What the program that runs a logic provides, such as `Physics2D.Engine` for a scene with 2D physics. */
export type ServicesOf<L> = unknown extends RequirementsOf<L> ? never : Provided_<RequirementsOf<L>>
type Provided_<R> = R extends { readonly "~arcadekit/InScope": unknown } ? never : R

/** A tree with nothing left in scope. `Story`, sessions and pages accept only this. Services may still be missing. */
export type Closed<R> = [NameOf<R>] extends [never] ? unknown
  : { readonly "~arcadekit/OutOfScope": { readonly [K in NameOf<R>]: "is not in scope" } }
type NameOf<R> = R extends InScope<infer Name> ? Name extends string ? Name : "the world of within" : never

// ---------------------------------------------------------------------------------------------------------------------
// Children
// ---------------------------------------------------------------------------------------------------------------------

export interface Selection<S extends Shape> {
  readonly model: S["model"]
  readonly props: S["props"]
  readonly key: S["key"]
  /** Members of the session's roster in slot order. Seats, numbered from "0", outside a session. */
  readonly players: readonly PlayerId[]
}

export type Placement<S extends Shape> =
  & ({} extends S["props"] ? { readonly props?: S["props"] } : { readonly props: S["props"] })
  /** Identity among siblings. A different key is a different instance, so changing it restarts the scene. */
  & (S["key"] extends undefined ? { readonly key?: string | number } : { readonly key: S["key"] })

/** One child a logic selected. `"session"` is a simulation mounted under a local scene. */
export interface Pick_<out L extends { readonly contract: AnyContract }, out Mount extends "tree" | "session" = "tree"> {
  readonly logic: L
  readonly mount: Mount
}

type In<T extends Tier, Key> = {
  readonly contract: Contract<Omit<Shape, "tier" | "key"> & { readonly tier: T; readonly key: Key }>
}
type Selectable<T extends Tier, Key> = T extends "simulation" ? Pick_<In<"simulation", Key>>
  : Pick_<In<"local", Key>> | Pick_<In<"simulation", Key>, "session">

/** One named entry is a child, nothing, or an array of keyed children. */
export type Picks<T extends Tier> = Readonly<Record<
  string,
  Selectable<T, unknown> | false | null | undefined | readonly Selectable<T, {}>[]
>>

type Entry<V> = V extends readonly (infer C)[] ? C : V
export type LogicIn<V> = Entry<V> extends infer C ? C extends { readonly logic: infer L } ? L : never : never
type ChildrenRequire<B> = { readonly [K in keyof B]-?: RequirementsOf<LogicIn<B[K]>> }[keyof B]
type NameIn<V> = ShapeOfLogic<LogicIn<V>>["name"]

/**
 * The children a scene always selects. A conditional child is not certain, so depending on it takes `Scene.optional`.
 * Neither is a session: its room may not have answered, its link may be lost, and a checkpoint it was told to resume
 * from may be refused. An array is certain because an empty collection still reads.
 */
type Uncertain = false | null | undefined | { readonly mount: "session" }
type Provided<B> = {
  readonly [K in keyof B]: [Extract<B[K], Uncertain>] extends [never] ? InScope<NameIn<B[K]>> : never
}[keyof B]

/** What a scene puts in scope for its subtree. It never provides itself to itself, since a lookup skips the reader. */
export type Provides<S extends Shape, B> = InScope<S["name"]> | Ground<S["world"]> | Provided<B>

/** Every name a logic may select, certain or not. */
export type SelectedNames<B> = { readonly [K in keyof B]: NameIn<B[K]> }[keyof B]

// ---------------------------------------------------------------------------------------------------------------------
// Runtime
// ---------------------------------------------------------------------------------------------------------------------

/** What a compiled contract keeps beside its types. */
export interface Compiled {
  readonly options: Options
  readonly tier: Tier
  readonly owned: boolean
  readonly ids: Readonly<Record<string, Action>>
  readonly accepts: Readonly<Record<string, Message.Any>>
  /** Tags of the messages this scene emits. */
  readonly emits: ReadonlySet<string>
  /** A path holds a key as text. This reads it back as what the contract declared. */
  readonly keyOf: (key: string | null) => unknown
}

const Held = Symbol.for("arcadekit/Scene/Contract")
const Rules = Symbol.for("arcadekit/Scene/Logic")

interface Carrier {
  readonly [Held]: Compiled
}
interface Implemented {
  readonly [Rules]: Record_
}

export const compiledOf = (contract: unknown): Compiled | undefined => (contract as Partial<Carrier>)[Held]
export const recordOf = (logic: unknown): Record_ | undefined => (logic as Partial<Implemented>)[Rules]

const propsOf = (logic: AnyLogic) => compiledOf(logic.contract)?.options.props

/** The props of a scene as JSON, which is how they leave this machine. Without a schema they stay as they are. */
export function encodeProps(logic: AnyLogic, props: Model): Schema.Json {
  const schema = propsOf(logic)
  return schema ? jsonOf(schema).encode(props) : props as Schema.Json
}

/** What `encodeProps` wrote, as the scene reads it. */
export function decodeProps(logic: AnyLogic, props: Schema.Json): Model {
  const schema = propsOf(logic)
  return (schema ? jsonOf(schema).decode(props) : props) as Model
}

const numeric = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isNumber(ast) || SchemaAST.isLiteral(ast) && typeof ast.literal === "number" ||
  SchemaAST.isUnion(ast) && ast.types.every(numeric)

const keyReader = (key: Options["key"]): Compiled["keyOf"] =>
  key !== undefined && numeric(SchemaAST.toType(key.ast))
    ? text => text === null ? undefined : Number(text)
    : text => text ?? undefined

/** The members of a collection under the keys its contract declares. */
export function membersOf(all: (scene: string) => ReadonlyMap<string | null, unknown>) {
  return (scene: { readonly name: string }) => {
    const read = compiledOf(scene)?.keyOf
    return read ? new Map(Array.from(all(scene.name), ([key, value]) => [read(key), value])) : all(scene.name)
  }
}

const textOf = (key: unknown) => key === undefined ? undefined : String(key)

const idsOf = (group: Group | undefined) => Object.freeze({ ...group }) as Readonly<Record<string, Action>>

const capturedIds = (captures: Captures | undefined): "all" | readonly string[] | undefined => {
  if (captures === undefined) return undefined
  if (captures === "all") return "all"
  const ids = captures.flatMap(entry =>
    "id" in entry && "control" in entry
      ? [entry as Action]
      : Object.values(entry as Readonly<Record<string, Action>>))
  for (const action of ids) {
    if (action.control._tag === "Button" && action.control.global) {
      throw new TypeError(`A global action cannot be captured: ${action.id}`)
    }
  }
  return Object.freeze(ids.map(action => action.id))
}

/**
 * Read a frame's message body as the message it is. The classes validate, so a body that reached this machine as
 * data is decoded once, and one this tree built is already an instance and is kept as it is.
 */
const decoderOf = (messages: readonly Message.Any[] | undefined) => {
  if (!messages || messages.length === 0) return undefined
  const classes = new Map(messages.map(message => [message.tag, message as unknown as Schema.Codec<unknown>]))
  const readers = new Map<string, (body: unknown) => unknown>()
  return (tag: string, body: unknown) => {
    const made = classes.get(tag)
    if (made === undefined || body instanceof (made as unknown as new (...args: never[]) => unknown)) return body
    let read = readers.get(tag)
    if (read === undefined) {
      read = jsonOf(made, "ignore").decode
      readers.set(tag, read)
    }
    return read(body)
  }
}

/** A timer brings back a message, so it can only carry one this scene handles. */
function scheduled(compiled: Compiled, message: { readonly _tag: string }) {
  if (Object.hasOwn(compiled.accepts, message._tag)) return
  throw new TypeError(`${compiled.options.name} does not list ${message._tag} in accepts`)
}

/**
 * The facade a handler sees: the kernel's turn, addressed by contract and message instead of by text.
 *
 * Each method is a getter that returns a function, so `({ evolve }) => evolve(...)` works and a handler pays only for
 * the ones it reads.
 */
class Facade {
  readonly #core: Change
  readonly #compiled: Compiled
  constructor(core: Change, compiled: Compiled) {
    this.#core = core
    this.#compiled = compiled
  }
  get [DraftOf]() {
    return draftOf(this.#core)
  }
  get model() {
    return this.#core.model
  }
  get set() {
    return (model: unknown) => new Facade(this.#core.set(model), this.#compiled)
  }
  get evolve() {
    return (patch: Readonly<Record<string, unknown>>) => new Facade(this.#core.evolve(patch), this.#compiled)
  }
  get emit() {
    return (message: { readonly _tag: string }) => {
      const compiled = this.#compiled
      if (!compiled.emits.has(message._tag)) throw new TypeError(`${compiled.options.name} does not list ${message._tag} in emits`)
      return new Facade(this.#core.emit(message._tag, message), compiled)
    }
  }
  get send() {
    return (scene: { readonly name: string }, message: { readonly _tag: string }, key?: unknown) =>
      new Facade(this.#core.send(scene.name, message._tag, message, textOf(key)), this.#compiled)
  }
  get after() {
    return (key: string, ticks: number, message: { readonly _tag: string }) => {
      scheduled(this.#compiled, message)
      return new Facade(this.#core.after(key, ticks, message._tag, message), this.#compiled)
    }
  }
  get cancel() {
    return (key: string) => new Facade(this.#core.cancel(key), this.#compiled)
  }
  get run() {
    return (effect: unknown) => new Facade(this.#core.run(effect), this.#compiled)
  }
  get watch() {
    return (key: string, stream: unknown) => new Facade(this.#core.watch(key, stream), this.#compiled)
  }
  get press() {
    return (input: unknown) => {
      const pressed = pressable(input)
      if (pressed === undefined) throw new TypeError(`${this.#compiled.options.name} can press only a button or a choice`)
      return new Facade(this.#core.press(pressed), this.#compiled)
    }
  }
  get unwatch() {
    return (key: string) => new Facade(this.#core.unwatch(key), this.#compiled)
  }
  get write() {
    return (change: (world: never) => undefined) => new Facade(this.#core.write(change), this.#compiled)
  }
  get parts() {
    return this.#core.parts
  }
  get put() {
    return (patch: Readonly<Record<string, unknown>>) => new Facade(this.#core.put(patch), this.#compiled)
  }
  get tell() {
    return (entity: Entity.Ref, message: { readonly _tag: string }) => {
      const { tag, source } = message.constructor as unknown as Partial<Message.Any>
      if (tag !== message._tag) throw new TypeError("An entity is told a message of a class that Message.make returned")
      if (source !== undefined) throw new TypeError(`Only the ${source} sends ${tag}`)
      return new Facade(this.#core.tell(entity, tag, message), this.#compiled)
    }
  }
  get spawn() {
    return (scene: { readonly name: string }, props?: Model) => new Facade(this.#core.spawn(scene.name, props), this.#compiled)
  }
  get free() {
    return () => new Facade(this.#core.free(), this.#compiled)
  }
}

/** What a handler starts from: the facade of its turn, with everything it may read. */
class Handled extends Facade {
  readonly #turn: Turn
  readonly #ids: Compiled["ids"]
  #input: Readonly<Record<string, unknown>> | undefined
  readonly #key: Compiled["keyOf"]
  readonly #from: Compiled["keyOf"]
  #seats: readonly Seated<Readonly<Record<string, unknown>>>[] | undefined
  constructor(turn: Turn, compiled: Compiled, from: Compiled["keyOf"]) {
    super(turn, compiled)
    this.#key = compiled.keyOf
    this.#from = from
    this.#turn = turn
    this.#ids = compiled.ids
  }
  get key() {
    return this.#key(this.#turn.key)
  }
  get props() {
    return this.#turn.props
  }
  get tick() {
    return this.#turn.tick
  }
  get dt() {
    return this.#turn.dt
  }
  get from() {
    return this.#from(this.#turn.from)
  }
  get player() {
    return this.#turn.player ?? undefined
  }
  get seat() {
    return this.#turn.seat
  }
  get world() {
    return this.#turn.world
  }
  get entity() {
    return this.#turn.entity
  }
  get random() {
    return () => this.#turn.random()
  }
  get checkpoint() {
    return (name: string) => this.#turn.checkpoint(name)
  }
  get get() {
    return (scene: { readonly name: string }, key?: unknown) => this.#turn.get(scene.name, textOf(key))
  }
  get all() {
    return membersOf(scene => this.#turn.all(scene))
  }
  get predicted() {
    const { get, all } = this.#turn.predicted
    return {
      get: (scene: { readonly name: string }, key?: unknown) => get(scene.name, textOf(key)),
      all: membersOf(all)
    }
  }
  #values(read: (action: string) => number) {
    const values: Record<string, unknown> = {}
    for (const name of Object.keys(this.#ids)) {
      const { id, control } = this.#ids[name]!
      if (control._tag === "Choice") continue
      const value = read(id)
      values[name] = control._tag === "Axis" ? value : value !== 0
    }
    return values
  }
  get input() {
    return this.#input ??= this.#values(id => this.#turn.input(id))
  }
  get seats() {
    return this.#seats ??= this.#turn.roster.map((player, slot) =>
      ({ slot, player: player as PlayerId, input: this.#values(id => this.#turn.inputOf(player, id)) }))
  }
}

type Loose = (...args: never[]) => unknown

/** Wrap a typed handler so that the kernel can call it with one untyped turn. */
const wrapped = (handler: Loose, compiled: Compiled, from = compiled.keyOf): NonNullable<Record_["step"]> =>
  $ => {
    const next = (handler as (a: unknown, b: unknown) => unknown)(new Handled($, compiled, from), $.body)
    sync(next)
    return next
  }

interface Program_ {
  readonly uses?: readonly unknown[]
  readonly children?: (state: unknown) => Readonly<Record<string, unknown>>
  readonly owner?: "shared"
  readonly init?: Loose
  readonly parts?: Loose
  readonly on?: Readonly<Record<string, Loose | Readonly<Record<string, Loose>>>>
  readonly step?: Loose
}

/** The contract a dependency stands for, whether or not it may be missing. */
const contractOf = (dependency: unknown) =>
  (dependency as { readonly "~arcadekit/Optional"?: { readonly name: string } })["~arcadekit/Optional"] ??
    dependency as { readonly name: string }
const nameOf = (dependency: unknown) => contractOf(dependency).name

/** Flatten the named children of one commit into the kernel's ordered list. */
function picked(selected: Readonly<Record<string, unknown>>, tier: Tier): readonly Selection_[] {
  const children: Selection_[] = []
  for (const [name, entry] of Object.entries(selected)) {
    for (const one of Array.isArray(entry) ? entry : [entry]) {
      const child = one as {
        readonly logic?: unknown
        readonly key?: unknown
        readonly props?: Model
        readonly mount?: string
        readonly many?: true
        readonly start?: readonly Model[]
        readonly session?: { readonly room?: string | undefined }
      } | false | null
      if (!child || child.logic === undefined) continue
      const scene = recordOf(child.logic)
      if (scene === undefined) throw new TypeError("Select a child with Scene.child")
      if (child.many && tier === "local") throw new TypeError("Only a simulation holds a collection with Scene.many")
      children.push({
        // A session is a simulation of its own: the local tree keeps its place and nothing of its logic.
        scene: child.mount === "session" ? held(scene.name) : scene,
        name,
        ...(child.many && { many: true as const, start: child.start }),
        ...(child.key !== undefined && { key: String(child.key) }),
        ...(child.props !== undefined && { props: child.props }),
        // The whole child, because only a host that opens the session needs its logic and its plan.
        ...(child.mount === "session" && { session: child }),
        ...(child.session?.room !== undefined && { room: child.session.room })
      })
    }
  }
  return children
}

const places = new Map<string, Record_>()

/** The place a session holds in the local tree: its name, and nothing a local tick could run. */
function held(name: string): Record_ {
  const found = places.get(name)
  if (found) return found
  // A session belongs to its roster, so whatever its view places is shared and not the seat's who opened it.
  const made = Object.freeze({ name, owner: "shared" as const })
  places.set(name, made)
  return made
}

function compile(compiled: Compiled, program: Program_): Record_ {
  const options = compiled.options as Options & Pick<Record_, "shares" | "invariants">
  const uses = program.uses?.map(nameOf)
  const emitters = new Map(program.uses?.map(one => [nameOf(one), compiledOf(contractOf(one))?.keyOf]))
  const captures = capturedIds(options.captures)
  const authorized = options.accepts?.filter(message => message.source === "authority").map(message => message.tag)
  const decode = decoderOf(options.accepts)
  const input = Object.values(compiled.ids).map(action => action.id)
  const choices = Object.fromEntries(Object.values(compiled.ids).flatMap(({ id, control }) =>
    control._tag === "Choice" ? [[id, Schema.decodeUnknownSync(control.schema)] as const] : []))
  // A world's systems may read only the actions the scene lists, and may send and emit only what it declares.
  const systemInput = options.world?.["~arcadekit/World"].scene({
    actions: input,
    accepts: Object.keys(compiled.accepts),
    emits: [...compiled.emits]
  })
  // The kernel keeps a table per source: what the scene was sent, what players did, what other scenes emitted.
  const update: Record<string, ReturnType<typeof wrapped>> = {}
  const press: Record<string, ReturnType<typeof wrapped>> = {}
  const on: Record<string, ReturnType<typeof wrapped>> = {}
  for (const [name, handler] of Object.entries(program.on ?? {})) {
    if (typeof handler !== "function") {
      for (const [tag, one] of Object.entries(handler)) on[`${name}.${tag}`] = wrapped(one, compiled, emitters.get(name))
    } else if (Object.hasOwn(compiled.accepts, name)) update[name] = wrapped(handler, compiled)
    else press[compiled.ids[name]!.id] = wrapped(handler, compiled)
  }
  const some = (table: Readonly<Record<string, unknown>>) => Object.keys(table).length > 0
  return Object.freeze({
    name: options.name,
    ...(compiled.owned && { owned: true as const }),
    ...(program.owner && { owner: program.owner }),
    ...(uses && uses.length > 0 && { uses }),
    ...(input.length > 0 && { input }),
    ...(captures !== undefined && { captures }),
    ...(some(choices) && { choices: Object.freeze(choices) }),
    ...(authorized && authorized.length > 0 && { authorized }),
    ...(decode && { decode }),
    ...(options.shares && { shares: options.shares }),
    ...(options.invariants && { invariants: options.invariants }),
    ...(options.world && { world: options.world }),
    ...(options.within && options.parts && { within: options.within, parts: options.parts }),
    ...(options.parts && {
      place: ($: { readonly key: string | null }) => {
        const values = program.parts ? (program.parts as (a: unknown) => unknown)({ ...$, key: compiled.keyOf($.key) }) : {}
        sync(values)
        return values
      }
    }),
    ...(systemInput && systemInput.length > 0 && { systemInput }),
    ...(program.init && {
      init: ($: Pick<Turn, "key" | "props" | "random" | "world"> & {
        readonly after: (key: string, ticks: number, tag: string, body?: unknown) => void
      }) => {
        const model = (program.init as (a: unknown) => unknown)({
          ...$,
          key: compiled.keyOf($.key),
          after(key: string, ticks: number, message: { readonly _tag: string }) {
            scheduled(compiled, message)
            $.after(key, ticks, message._tag, message)
          }
        })
        sync(model)
        return model
      }
    }),
    ...(program.children && {
      children: (at: { readonly model: unknown; readonly props: Model; readonly key: string | null; readonly roster: readonly string[] }) =>
        picked(program.children!({ ...at, key: compiled.keyOf(at.key), players: at.roster }), compiled.tier)
    }),
    ...(some(update) && { update: Object.freeze(update) }),
    ...(some(press) && { press: Object.freeze(press) }),
    ...(some(on) && { on: Object.freeze(on) }),
    ...(program.step && { step: wrapped(program.step, compiled) }),
    checks: Object.freeze({
      ...(options.model && { model: checkOf(options.model) }),
      ...(options.props && { props: checkOf(options.props) })
    }),
    codecs: Object.freeze({
      ...(options.model && { model: options.model }),
      ...(options.props && { props: options.props }),
      ...(some(compiled.accepts) && { messages: compiled.accepts })
    })
  }) as Record_
}

const behavior = ["uses", "children", "owner", "init", "parts", "on", "step"]

/** What the types already refuse, said by name to a caller who has none. */
function known(compiled: Compiled, program: Program_) {
  const { name } = compiled.options
  for (const option of Object.keys(program)) {
    if (!behavior.includes(option)) throw new TypeError(`${name} has an unknown logic option ${option}`)
  }
  const values = Object.values(compiled.options.parts ?? {}).some(({ kind }) => kind !== "Tag")
  if (values && program.parts === undefined) throw new TypeError(`${name} lives in a world and requires parts`)
  if (compiled.options.parts === undefined && program.parts !== undefined) {
    throw new TypeError(`${name} declares no parts, so it has none to place`)
  }
  for (const tag of Object.keys(compiled.accepts)) {
    if (typeof program.on?.[tag] !== "function") throw new TypeError(`${name} accepts ${tag} and does not handle it in on`)
  }
  const emitters = new Map(program.uses?.map(one => [nameOf(one), compiledOf(contractOf(one))?.emits]))
  for (const [one, handler] of Object.entries(program.on ?? {})) {
    const mine = Object.hasOwn(compiled.accepts, one) ||
      (Object.hasOwn(compiled.ids, one) && compiled.ids[one]!.control._tag !== "Axis")
    const emitted = emitters.get(one)
    if (mine && emitted !== undefined && emitted.size > 0) {
      throw new TypeError(`${name} calls something of its own ${one}, as a scene in its uses. Rename one of them`)
    }
    if (typeof handler === "function" ? !mine : !emitters.has(one)) {
      throw new TypeError(
        `${name} handles ${one}, which is no message in accepts, no button or choice in input and no scene in uses`
      )
    }
    if (typeof handler === "function") continue
    for (const tag of Object.keys(handler)) {
      if (emitted?.has(tag) === false) throw new TypeError(`${name} listens to ${one}.${tag}, which ${one} does not emit`)
    }
  }
}

const unique = (scene: string, declared: readonly { readonly tag: string }[] | undefined) => {
  const tags = new Set<string>()
  for (const { tag } of declared ?? []) {
    if (tags.has(tag)) throw new TypeError(`${scene} declares ${tag} twice`)
    tags.add(tag)
  }
  return tags
}

const allowed = ["name", "key", "props", "model", "accepts", "emits", "input", "captures", "shares", "world", "within", "parts", "invariants"]

const declare = <T extends Tier>(tier: T) => (options: Options & { readonly shares?: Loose; readonly invariants?: Loose }) => {
  for (const key of Object.keys(options)) {
    if (!allowed.includes(key)) throw new TypeError("Unknown scene option " + key)
  }
  if (tier === "local" && options.world !== undefined) {
    throw new TypeError("Only a simulation scene owns an ECS world")
  }
  const { within, parts } = options
  if (tier === "local" && within !== undefined) throw new TypeError("Only a simulation scene lives in an ECS world")
  if ((within === undefined) !== (parts === undefined)) {
    throw new TypeError(`${options.name} needs both within and parts to live in a world`)
  }
  if (within !== undefined && options.world !== undefined) {
    throw new TypeError(`${options.name} owns a world, so it cannot live in another`)
  }
  if (within !== undefined && parts !== undefined) {
    const [unknown] = within["~arcadekit/World"].lacks(parts)
    if (unknown !== undefined) throw new TypeError(`${options.name}: the world it lives in does not store ${unknown}`)
  }
  if (!options.name.trim() || options.name.includes("/") || options.name.includes(":")) {
    throw new TypeError("A scene needs a name without a slash or a colon")
  }
  unique(options.name, options.accepts)
  for (const message of options.accepts ?? []) {
    // One table of handlers answers for both, so a name in it can mean one thing only.
    if (Object.hasOwn(options.input ?? {}, message.tag)) {
      throw new TypeError(`${options.name} has ${message.tag} in both accepts and input. Rename one of them`)
    }
    // Only an engine in the world this scene owns or lives in raises such a message, so a scene that declares one whose
    // producer is not in that plan would wait for it forever. The mistake is a typo in a plan, so it is caught at declaration.
    if (message.source !== "engine") continue
    if (!(options.world ?? within)?.["~arcadekit/World"].produces(message)) {
      throw new TypeError(`${options.name}: missing engine producer for ${message.tag}`)
    }
  }
  const compiled: Compiled = Object.freeze({
    options,
    tier,
    emits: unique(options.name, options.emits),
    owned: options.key === (PlayerId as unknown),
    ids: idsOf(options.input),
    keyOf: keyReader(options.key),
    accepts: Object.freeze(Object.fromEntries((options.accepts ?? []).map(message => [message.tag, message])))
  })
  return Object.freeze({
    name: options.name,
    [Held]: compiled,
    logic(program: Program_) {
      if (options.model !== undefined && program.init === undefined) throw new TypeError("A model requires init")
      if (tier === "simulation" && program.owner !== undefined) {
        throw new TypeError("Only a local scene can be shared")
      }
      known(compiled, program)
      return Object.freeze({
        contract: this,
        uses: Object.freeze([...program.uses ?? []]),
        [Rules]: compile(compiled, program)
      })
    }
  })
}

/** A name that `accepts` and `input` share, said where `input` stands. */
type Clash<O extends Options> = [Tagged<Accepted<O>> & keyof Inputs<O>] extends [never] ? unknown
  : { readonly input: `${Tagged<Accepted<O>> & keyof Inputs<O> & string} is also a message in accepts. Rename one of them` }

/**
 * Declare a scene of the replicated, deterministic simulation.
 *
 * `input` is what a player can do here, `accepts` what the scene can be told and `emits` what it announces. Its logic
 * handles each one by name in `on`, when it happens. `step` runs once on every tick, after them.
 *
 * @example
 * ```ts
 * import { Schema } from "effect"
 * import { Input, Message, Scene } from "arcadekit"
 *
 * const Sail = Input.actions("Sail", { Boost: Input.button([Input.key("Space")]) })
 * class Slow extends Message.make("Slow") {}
 * class Boosted extends Message.make("Boosted") {}
 *
 * const Boat = Scene.simulation({
 *   name: "Boat",
 *   model: Schema.Struct({ x: Schema.Finite, speed: Schema.Finite }),
 *   input: Sail,
 *   accepts: [Slow],
 *   emits: [Boosted]
 * })
 *
 * export const BoatLogic = Boat.logic({
 *   init: () => ({ x: 0, speed: 1 }),
 *   on: {
 *     Boost: $ => $.evolve({ speed: 3 }).after("boost", 60, new Slow()).emit(new Boosted()),
 *     Slow: $ => $.evolve({ speed: 1 })
 *   },
 *   step: $ => $.evolve({ x: x => x + $.model.speed })
 * })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const simulation = declare("simulation") as unknown as <const O extends Options, V = never>(
  options: { readonly [K in keyof O]: O[K] } & Record<Exclude<keyof O, keyof Options | "shares" | "invariants">, never> & {
    /** The public view of the model. Without it nobody can read the scene, only send to it and hear what it emits. */
    readonly shares?: (state: Published<O>) => V
    /** Rules every commit of the scene keeps. */
    readonly invariants?: Invariants<O>
  } & Clash<O>
) => Declared<ShapeOf<"simulation", O, V>>

/**
 * Declare a scene of this machine's presentation: shell, HUD, menus. The same primitives, and no checkpoint.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const local = declare("local") as unknown as <const O extends Options, V = never>(
  options: { readonly [K in keyof O]: O[K] } & Record<Exclude<keyof O, keyof Options | "shares" | "invariants">, never> & {
    /** The public view of the model. Without it nobody can read the scene, only send to it and hear what it emits. */
    readonly shares?: (state: Published<O>) => V
    /** Rules every commit of the scene keeps. */
    readonly invariants?: Invariants<O>
    /** Only a simulation scene owns an ECS world: a local one is not replicated, so no peer could agree with it. */
    readonly world?: never
  } & Clash<O>
) => Declared<ShapeOf<"local", O, V>>

/**
 * Mark a dependency that may be missing. Reads give `undefined` and sends are dropped.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function optional<C extends AnyContract>(scene: C): Optional<C> {
  return Object.freeze({ "~arcadekit/Optional": scene })
}

/**
 * Select a child of the same tier, from a logic and its placement.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function child<S extends Shape, U, B, R>(
  logic: Logic<S, U, B, R>,
  ...options: {} extends Placement<S> ? [options?: Placement<S>] : [options: Placement<S>]
): Pick_<Logic<S, U, B, R>> {
  const placement = (options[0] ?? {}) as { readonly key?: unknown; readonly props?: unknown }
  return Object.freeze({
    logic,
    mount: "tree" as const,
    ...(placement.key !== undefined && { key: placement.key }),
    ...(placement.props !== undefined && { props: placement.props })
  })
}

/**
 * Hold a collection whose members handlers add with `$.spawn` and end with `$.free`: shots, enemies, anything that comes
 * and goes because something happened. Its scenes are keyed by a number, which the kernel gives out once.
 *
 * `start` lists the props of the members it has from the beginning, such as the crates of a level. It counts once, when
 * the collection is first selected. From then on the list belongs to this scene's node, so it is saved, rolled back and
 * replayed with it. A child that the model decides, such as a boat for each player, is selected with `Scene.child`.
 *
 * @example
 * ```ts
 * import { Schema } from "effect"
 * import { Input, Scene } from "arcadekit"
 *
 * const Pad = Input.actions("Pad", { Fire: Input.button([Input.key("Space")]) })
 * const Shot = Scene.simulation({ name: "Shot", key: Schema.Int, model: Schema.Struct({ left: Schema.Int }) })
 * const ShotLogic = Shot.logic({
 *   init: () => ({ left: 60 }),
 *   step: $ => $.model.left > 0 ? $.evolve({ left: n => n - 1 }) : $.free()
 * })
 *
 * const Range = Scene.simulation({ name: "Range", input: Pad })
 * export const RangeLogic = Range.logic({
 *   uses: [Shot],
 *   children: () => ({ shots: Scene.many(ShotLogic) }),
 *   on: { Fire: $ => $.spawn(Shot) }
 * })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function many<S extends Shape & { readonly tier: "simulation"; readonly key: number }, U, B, R>(
  logic: Logic<S, U, B, R>, options: { readonly start?: readonly S["props"][] } = {}
): readonly Pick_<Logic<S, U, B, R>>[] {
  if (compiledOf(logic.contract)?.options.key === undefined) {
    throw new TypeError(`${logic.contract.name} needs a number for a key, such as Schema.Int, to be spawned`)
  }
  return Object.freeze([Object.freeze({ logic, mount: "tree" as const, many: true as const, start: options.start ?? [] })])
}
