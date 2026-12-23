/**
 * The typed surface over the kernel: a contract is a value other modules import, and one `logic` call implements it.
 *
 * `Scene.ts` re-exports what is public here. Everything in this file compiles down to the untyped `Record_` of
 * `records.ts`, so the types are the only place that knows about schemas, actions, messages and events.
 */
import type * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import type * as Stream from "effect/Stream"
import type * as Command from "../../commands/Command.js"
import type * as Event from "../../Event.js"
import type { Action, Buttons, Captures, Group, Value } from "../../input/actions.js"
import type * as Message from "../../Message.js"
import type * as World from "../world.js"
import { sync } from "../data.js"
import { Id as PlayerId } from "../../Player.js"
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
  readonly messages?: readonly Message.Any[]
  readonly events?: readonly Event.Any[]
  /** The actions this scene listens to, under the names its handlers use. */
  readonly input?: Group
  /** The actions nothing outside this scene's subtree receives while it exists. A modal is a scene that captures. */
  readonly captures?: Captures
  /**
   * An ECS world of this scene alone. It is saved, rolled back, replayed and fingerprinted with the node, and no
   * other scene can read it: `shares` projects the model and the props only.
   */
  readonly world?: World.Plan
}

type Decoded<O, K extends string, Otherwise> =
  O extends { readonly [P in K]: Schema.Constraint } ? O[K]["Type"] : Otherwise
type Events_<O> = O extends { readonly events: readonly Event.Any[] } ? O["events"][number]["Type"] : never
type Messages_<O> = O extends { readonly messages: readonly Message.Any[] } ? O["messages"][number]["Type"] : never
type PlayerMessages<O> = O extends { readonly messages: readonly Message.Any[] }
  ? Extract<O["messages"][number], { readonly source: "player" }>["Type"] : never
type AuthorityMessages<O> = O extends { readonly messages: readonly Message.Any[] }
  ? Extract<O["messages"][number], { readonly source: "authority" }>["Type"] : never

/** Everything the types need to know about a contract, already decoded. */
export interface Shape {
  readonly name: string
  readonly tier: Tier
  readonly key: unknown
  readonly props: unknown
  readonly model: unknown
  readonly message: unknown
  readonly submits: unknown
  readonly authorizes: unknown
  readonly event: unknown
  readonly input: unknown
  readonly shares: unknown
  /** What this scene's ECS world looks like to a reader, and `undefined` when it declared none. */
  readonly world: unknown
  /** The same world to a writer. */
  readonly writer: unknown
}

export interface ShapeOf<T extends Tier, O extends Options, V> {
  readonly name: O["name"]
  readonly tier: T
  readonly key: Decoded<O, "key", undefined>
  readonly props: Decoded<O, "props", {}>
  readonly model: Decoded<O, "model", {}>
  readonly message: Messages_<O>
  readonly submits: PlayerMessages<O>
  readonly authorizes: AuthorityMessages<O>
  readonly event: Events_<O>
  readonly input: O extends { readonly input: infer G } ? G : {}
  readonly shares: V
  readonly world: O extends { readonly world: World.Plan<infer R, unknown> } ? R : undefined
  readonly writer: O extends { readonly world: World.Plan<unknown, infer W> } ? W : undefined
}

type Published<O extends Options> = {
  readonly model: Decoded<O, "model", {}>
  readonly props: Decoded<O, "props", {}>
}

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
    } & P & Program<S, NoInfer<U>> & Exact<S, P>
  ) => Logic<
    S, U, B,
    Exclude<Requires<U>, Provided<B>> | Exclude<ChildrenRequire<B>, Provides<S, B>> | Services<P> | World.Needs<S["world"]>
  >
}

// ---------------------------------------------------------------------------------------------------------------------
// Dependencies: resolved by scope, not by wiring.
// ---------------------------------------------------------------------------------------------------------------------

/** Requirement for a tree that has this scene in scope. No Layer can satisfy it. */
export interface InScope<in out Name extends string> {
  readonly "~arcadekit/InScope": (_: Name) => Name
}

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
 * The scenes a view reads beyond its logic's own `uses`. A view never decides a tick, so the view of a simulation may
 * read a local scene here, such as the camera of the machine that draws it. The logic did not ask for them, so
 * nothing promises they are mounted, and each read may be `undefined`.
 */
export type Reading<U, Also> = Reader<U | { readonly [I in keyof Also]: Optional<Also[I]> }>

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
 *
 * A simulation scene has no `run`: every peer re-runs it, so it can only be told the result of an effect.
 */
export type Step<S extends Shape, U = readonly [], R = never> =
  & Transition<S, U, R>
  & (S["tier"] extends "local" ? Effectful<S, U, R> : unknown)
  & ([S["writer"]] extends [undefined] ? unknown : Writing<S, U, R>)

export interface Transition<S extends Shape, U = readonly [], R = never> {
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
  /**
   * Run an Effect or a command ticket outside the tick. Its result comes back as a message to this scene, in a later
   * frame of the seat the handler ran for. A ticket's schedule (`Command.latest` and the rest) is kept per scene.
   */
  readonly run: <A extends S["message"] | void, R2>(
    work: Effect.Effect<A, never, R2> | Command.Request<A, never, R2>
  ) => Step<S, U, R | Exclude<R2, Scope.Scope>>
  /**
   * Keep a stream of messages for this scene alive under a key: a timer, a socket, a store. A key that already runs
   * keeps its feed, so `step` may watch on every tick; a different key is a different feed. Unmounting the scene,
   * or `unwatch`, stops it. Include whatever the feed depends on in the key.
   */
  readonly watch: <A extends S["message"], R2>(key: string, stream: Stream.Stream<A, never, R2>) =>
    Step<S, U, R | Exclude<R2, Scope.Scope>>
  /** Stop the feed under this key. */
  readonly unwatch: (key: string) => Step<S, U, R>
}

/** Only a scene that declares a world can edit one. The edit runs once this transition is the one the handler keeps. */
interface Writing<S extends Shape, U, R> {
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

interface Own<S extends Shape> extends Common<S> {
  readonly model: S["model"]
  readonly tick: number
  readonly dt: number
  /** The value of each action after routing. Neutral while a scene elsewhere captures it. */
  readonly input: { readonly [K in keyof S["input"]]: Value<S["input"][K]> }
}

/** `$`: read-only state plus the transitions. Returning `$` itself keeps the model. */
export type Context<S extends Shape, U> =
  & Own<S>
  & Reader<U>
  & Step<S, U>
  & (S["tier"] extends "local" ? Saving : unknown)
  & ([S["world"]] extends [undefined] ? unknown : Worlded<S>)

/** Who pressed: a roster member inside the simulation, a seat outside it. */
type Pressed<S extends Shape> = S["tier"] extends "simulation"
  ? { readonly player: PlayerId } : { readonly seat: number }

/** A player message says who submitted it. A scene owned by one player only ever sees its owner's. */
type Submitted<S extends Shape, A> = [A] extends [S["submits"]] ? Pressed<S> : unknown

type Next<S extends Shape, U> = S["model"] | Step<S, U, unknown>
type Tagged<A> = A extends { readonly _tag: infer T extends string } ? T : never
type Handlers<A, $, N> = { readonly [T in Tagged<A>]: ($: $, value: Extract<A, { readonly _tag: T }>) => N }
type Emitters<C> = C extends AnyContract ? [ShapeIn<C>["event"]] extends [never] ? never : C : never

/** A scene keyed by player belongs to that player. Nothing can share it. */
type Shareable<S extends Shape> = S["tier"] extends "local" ? [S["key"]] extends [PlayerId] ? never : "shared" : never

interface Behavior<S extends Shape, U> {
  /**
   * A local scene belongs to the seat whose press or message opened it, and hears only that seat. `"shared"` lets every
   * seat operate it, which is right for a title screen and wrong for a dialog one player opened.
   */
  readonly owner?: Shareable<S>
  /** Handle a press. Every scene the press reaches handles it, because only `captures` excludes. */
  readonly press?: [Buttons<S["input"]>] extends [never] ? never
    : { readonly [K in Buttons<S["input"]>]?: ($: Context<S, U> & Pressed<S>) => Next<S, U> }
  /** Handle events of the scenes in `uses`, by scene name and event tag. `$.from` is the emitter's key. */
  readonly on?: [Emitters<Used<U>>] extends [never] ? never : {
    readonly [C in Emitters<Used<U>> as ShapeIn<C>["name"]]?: Partial<
      Handlers<ShapeIn<C>["event"], Context<S, U> & { readonly from: ShapeIn<C>["key"] }, Next<S, U>>
    >
  }
  /** Runs last on every tick. */
  readonly step?: ($: Context<S, U>) => Next<S, U>
}

/** Reject options and handlers that name nothing, which inferring `P` would otherwise let through. */
type Exact<S extends Shape, P> =
  & Record<Exclude<keyof P, "uses" | "children" | "owner" | "init" | "update" | "press" | "on" | "step">, never>
  & (P extends { readonly update: infer H }
    ? { readonly update: Record<Exclude<keyof H, Tagged<S["message"]>>, never> } : unknown)

/** What `init` may schedule: a timer due from the moment the node exists, since no handler of its own has run yet. */
interface Scheduling<S extends Shape> {
  /** Deliver a message to this scene in `ticks` ticks, counted from the commit that mounts it. At least one. */
  readonly after: (key: string, ticks: number, message: S["message"]) => void
}

/** `init` fills the world from nothing, so it is the one handler that sees the writer and reads no other scene. */
type Init<S extends Shape> = (
  $:
    & Common<S>
    & ([S["message"]] extends [never] ? unknown : Scheduling<S>)
    & ([S["writer"]] extends [undefined] ? unknown : { readonly world: S["writer"] })
) => S["model"]

export type Program<S extends Shape, U> = Behavior<S, U>
  & ({} extends S["model"] ? { readonly init?: Init<S> } : { readonly init: Init<S> })
  & ([S["message"]] extends [never] ? { readonly update?: never }
    : {
      readonly update: {
        readonly [T in Tagged<S["message"]>]: (
          $: Context<S, U> & Submitted<S, Extract<S["message"], { readonly _tag: T }>>,
          message: Extract<S["message"], { readonly _tag: T }>
        ) => Next<S, U>
      }
    })

// A program without handlers infers as its constraint, whose services are `unknown`: that means none.
type Returned<F> = F extends (...args: never[]) => infer N ? World.Needs<N> : never
type Deep<H> = H extends (...args: never[]) => unknown ? Returned<H>
  : H extends object ? { [K in keyof H]-?: Deep<H[K]> }[keyof H] : never
// `-?` keeps an omitted handler from adding `undefined` to what the logic requires.
type Services<P> = { [K in keyof P]-?: K extends "update" | "press" | "on" | "step" ? Deep<P[K]> : never }[keyof P]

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
type NameOf<R> = R extends InScope<infer Name> ? Name : never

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
export type Provides<S extends Shape, B> = InScope<S["name"]> | Provided<B>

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
  readonly messages: Readonly<Record<string, Message.Any>>
  /** Tags of the declared events. */
  readonly events: ReadonlySet<string>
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
      read = Schema.decodeUnknownSync(made)
      readers.set(tag, read)
    }
    return read(body)
  }
}

const tagsOf = (messages: readonly Message.Any[] | undefined, source: string) =>
  messages?.filter(message => (message as { readonly source?: string }).source === source).map(message => message.tag)

/** A timer brings back a message, so it can only carry one this scene handles. */
function scheduled(compiled: Compiled, message: { readonly _tag: string }) {
  if (message._tag in compiled.messages) return
  throw new TypeError(`${compiled.options.name} does not declare the message ${message._tag}`)
}

/**
 * The facade a handler sees: the kernel's turn, addressed by contract, event and message instead of by text.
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
    return (event: { readonly _tag: string }) => {
      const compiled = this.#compiled
      if (!compiled.events.has(event._tag)) throw new TypeError(`${compiled.options.name} does not declare the event ${event._tag}`)
      return new Facade(this.#core.emit(event._tag, event), compiled)
    }
  }
  get send() {
    return (scene: { readonly name: string }, message: { readonly _tag: string }, key?: string) =>
      new Facade(this.#core.send(scene.name, message._tag, message, key), this.#compiled)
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
  get unwatch() {
    return (key: string) => new Facade(this.#core.unwatch(key), this.#compiled)
  }
  get write() {
    return (change: (world: never) => undefined) => new Facade(this.#core.write(change), this.#compiled)
  }
}

/** What a handler starts from: the facade of its turn, with everything it may read. */
class Handled extends Facade {
  readonly #turn: Turn
  readonly #ids: Compiled["ids"]
  #input: Readonly<Record<string, unknown>> | undefined
  constructor(turn: Turn, compiled: Compiled) {
    super(turn, compiled)
    this.#turn = turn
    this.#ids = compiled.ids
  }
  get key() {
    return this.#turn.key ?? undefined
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
    return this.#turn.from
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
  get random() {
    return () => this.#turn.random()
  }
  get checkpoint() {
    return (name: string) => this.#turn.checkpoint(name)
  }
  get get() {
    return (scene: { readonly name: string }, key?: string) => this.#turn.get(scene.name, key)
  }
  get all() {
    return (scene: { readonly name: string }) => this.#turn.all(scene.name)
  }
  get input() {
    if (this.#input) return this.#input
    const input: Record<string, unknown> = {}
    for (const name of Object.keys(this.#ids)) {
      const { id, control } = this.#ids[name]!
      const value = this.#turn.input(id)
      input[name] = control._tag === "Axis" ? value : value !== 0
    }
    return this.#input = input
  }
}

type Loose = (...args: never[]) => unknown

/** Wrap a typed handler so that the kernel can call it with one untyped turn. */
const wrapped = (handler: Loose, compiled: Compiled): NonNullable<Record_["step"]> =>
  $ => {
    const next = (handler as (a: unknown, b: unknown) => unknown)(new Handled($, compiled), $.body)
    sync(next)
    return next
  }

const mapped = (handlers: Readonly<Record<string, Loose>> | undefined, compiled: Compiled, name = (tag: string) => tag) =>
  handlers === undefined ? undefined : Object.freeze(Object.fromEntries(
    Object.entries(handlers).map(([tag, handler]) => [name(tag), wrapped(handler, compiled)])
  ))

interface Program_ {
  readonly uses?: readonly unknown[]
  readonly children?: (state: unknown) => Readonly<Record<string, unknown>>
  readonly owner?: "shared"
  readonly init?: Loose
  readonly update?: Readonly<Record<string, Loose>>
  readonly press?: Readonly<Record<string, Loose>>
  readonly on?: Readonly<Record<string, Readonly<Record<string, Loose>>>>
  readonly step?: Loose
}

const nameOf = (dependency: unknown): string => {
  const used = (dependency as { readonly "~arcadekit/Optional"?: { readonly name: string } })["~arcadekit/Optional"]
  return (used ?? dependency as { readonly name: string }).name
}

/** Flatten the named children of one commit into the kernel's ordered list. */
function picked(selected: Readonly<Record<string, unknown>>): readonly Selection_[] {
  const children: Selection_[] = []
  for (const [name, entry] of Object.entries(selected)) {
    for (const one of Array.isArray(entry) ? entry : [entry]) {
      const child = one as {
        readonly logic?: unknown
        readonly key?: unknown
        readonly props?: Model
        readonly mount?: string
        readonly session?: unknown
      } | false | null
      if (!child || child.logic === undefined) continue
      const scene = recordOf(child.logic)
      if (scene === undefined) throw new TypeError("Select a child with Scene.child")
      children.push({
        // A session is a simulation of its own: the local tree keeps its place and nothing of its logic.
        scene: child.mount === "session" ? held(scene.name) : scene,
        name,
        ...(child.key !== undefined && { key: String(child.key) }),
        ...(child.props !== undefined && { props: child.props }),
        // The whole child, because only a host that opens the session needs its logic and its plan.
        ...(child.mount === "session" && { session: child })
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

const strict = { onExcessProperty: "error" } as const

function compile(compiled: Compiled, program: Program_): Record_ {
  const options = compiled.options as Options & Pick<Record_, "shares" | "invariants">
  const uses = program.uses?.map(nameOf)
  const captures = capturedIds(options.captures)
  const submits = tagsOf(options.messages, "player")
  const authorized = tagsOf(options.messages, "authority")
  const decode = decoderOf(options.messages)
  const input = Object.values(compiled.ids).map(action => action.id)
  // A world's systems may read only the actions the scene lists, and may send and emit only what it declares.
  const systemInput = options.world?.["~arcadekit/World"].scene({
    actions: input,
    events: (options.events ?? []).map(event => event.tag),
    messages: (options.messages ?? []).map(message => message.tag)
  })
  const press = mapped(program.press, compiled, name => compiled.ids[name]!.id)
  const on = program.on && Object.freeze(Object.fromEntries(
    Object.entries(program.on).flatMap(([scene, handlers]) =>
      Object.entries(handlers).map(([tag, handler]) => [`${scene}.${tag}`, wrapped(handler, compiled)]))
  ))
  return Object.freeze({
    name: options.name,
    ...(compiled.owned && { owned: true as const }),
    ...(program.owner && { owner: program.owner }),
    ...(uses && uses.length > 0 && { uses }),
    ...(input.length > 0 && { input }),
    ...(captures !== undefined && { captures }),
    ...(submits && submits.length > 0 && { submits }),
    ...(authorized && authorized.length > 0 && { authorized }),
    ...(decode && { decode }),
    ...(options.shares && { shares: options.shares }),
    ...(options.invariants && { invariants: options.invariants }),
    ...(options.world && { world: options.world }),
    ...(systemInput && systemInput.length > 0 && { systemInput }),
    ...(program.init && {
      init: ($: Pick<Turn, "key" | "props" | "random" | "world"> & {
        readonly after: (key: string, ticks: number, tag: string, body?: unknown) => void
      }) => {
        const model = (program.init as (a: unknown) => unknown)({
          ...$,
          key: $.key ?? undefined,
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
        picked(program.children!({ ...at, key: at.key ?? undefined, players: at.roster }))
    }),
    ...(program.update && { update: mapped(program.update, compiled) }),
    ...(press && { press }),
    ...(on && { on }),
    ...(program.step && { step: wrapped(program.step, compiled) }),
    checks: Object.freeze({
      ...(options.model && { model: Schema.decodeUnknownSync(Schema.toType(options.model), strict) }),
      ...(options.props && { props: Schema.decodeUnknownSync(Schema.toType(options.props), strict) })
    }),
    codecs: Object.freeze({
      ...(options.model && { model: options.model }),
      ...(options.messages && options.messages.length > 0 && { messages: compiled.messages })
    })
  }) as Record_
}

const behavior = ["uses", "children", "owner", "init", "update", "press", "on", "step"]

/** What the types already refuse, said by name to a caller who has none. */
function known(compiled: Compiled, program: Program_) {
  const { name } = compiled.options
  for (const option of Object.keys(program)) {
    if (!behavior.includes(option)) throw new TypeError(`${name} has an unknown logic option ${option}`)
  }
  for (const tag of Object.keys(compiled.messages)) {
    if (!program.update?.[tag]) throw new TypeError(`${name} does not handle its message ${tag}`)
  }
  for (const tag of Object.keys(program.update ?? {})) {
    if (!(tag in compiled.messages)) throw new TypeError(`${name} handles ${tag}, which it does not declare`)
  }
  for (const press of Object.keys(program.press ?? {})) {
    if (compiled.ids[press]?.control._tag !== "Button") throw new TypeError(`${name} has no button ${press}`)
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

const allowed = ["name", "key", "props", "model", "messages", "events", "input", "captures", "shares", "world", "invariants"]

const declare = <T extends Tier>(tier: T) => (options: Options & { readonly shares?: Loose; readonly invariants?: Loose }) => {
  for (const key of Object.keys(options)) {
    if (!allowed.includes(key)) throw new TypeError("Unknown scene option " + key)
  }
  if (tier === "local" && options.world !== undefined) {
    throw new TypeError("Only a simulation scene owns an ECS world")
  }
  if (!options.name.trim() || options.name.includes("/") || options.name.includes(":")) {
    throw new TypeError("A scene needs a name without a slash or a colon")
  }
  unique(options.name, options.messages)
  for (const message of options.messages ?? []) {
    // Only an engine in this scene's own world raises such a message, so a scene that declares one whose producer is
    // not in its plan would wait for it forever. The mistake is a typo in a plan, so it is caught at declaration.
    if (message.source !== "engine") continue
    if (!options.world?.["~arcadekit/World"].produces(message)) {
      throw new TypeError(`${options.name}: missing engine producer for ${message.tag}`)
    }
  }
  const compiled: Compiled = Object.freeze({
    options,
    tier,
    events: unique(options.name, options.events),
    owned: options.key === (PlayerId as unknown),
    ids: idsOf(options.input),
    messages: Object.freeze(Object.fromEntries((options.messages ?? []).map(message => [message.tag, message])))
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

/**
 * Declare a scene of the replicated, deterministic simulation.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const simulation = declare("simulation") as unknown as <const O extends Options, V = never>(
  options: { readonly [K in keyof O]: O[K] } & Record<Exclude<keyof O, keyof Options | "shares" | "invariants">, never> & {
    /** The public view of the model. Without it nobody can read the scene, only message it and handle its events. */
    readonly shares?: (state: Published<O>) => V
    /** Rules every commit of the scene keeps. */
    readonly invariants?: Invariants<O>
  }
) => Declared<ShapeOf<"simulation", O, V>>

/**
 * Declare a scene of this machine's presentation: shell, HUD, menus. The same primitives, and no checkpoint.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const local = declare("local") as unknown as <const O extends Options, V = never>(
  options: { readonly [K in keyof O]: O[K] } & Record<Exclude<keyof O, keyof Options | "shares" | "invariants">, never> & {
    /** The public view of the model. Without it nobody can read the scene, only message it and handle its events. */
    readonly shares?: (state: Published<O>) => V
    /** Rules every commit of the scene keeps. */
    readonly invariants?: Invariants<O>
    /** Only a simulation scene owns an ECS world: a local one is not replicated, so no peer could agree with it. */
    readonly world?: never
  }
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
