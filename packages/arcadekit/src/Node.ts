/**
 * Build a game as a tree of nodes. A node is an Effect service that is part of a tree, and a scene is a node that adds
 * other nodes.
 *
 * A class says what the node offers and how it is made. `make` runs when the node joins the tree. It declares the node's
 * state, adds its children and connects what it does on each tick and on each signal. What `make` returns is what other
 * nodes can use.
 *
 * `make` may run again for the same node, when a save is loaded, a player joins or a match goes back to an earlier tick.
 * So it cannot read or change the state of a node that it did not make itself, and fails with a {@link NodeStateError}.
 * Pass what was true at the spawn as a prop, and read what is true now in a handler.
 *
 * Inside a handler, `yield*` finds any node above: `yield* Match` in a car is the match the car is in. A game in which a
 * node asks for something that is not above it does not compile, and neither does one that lacks a Layer.
 *
 * State declared with `Node.state` is saved, rolled back and replayed. Nothing has to be written for it. For the same
 * reason handlers cannot wait. `Random` and `Clock` of Effect are those of the match in here, so they are the same on
 * every machine.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Session } from "arcadekit"
 *
 * class Health extends Node.Service<Health>()("Health", {
 *   make: Effect.fn(function*({ max }: { readonly max: number }) {
 *     const points = yield* Node.state(max)
 *     const died = yield* Node.signal()
 *     const damage = Effect.fn("Health.damage")(function*(amount: number) {
 *       const before = yield* points.get, after = Math.max(0, before - amount)
 *       yield* points.set(after)
 *       if (before > 0 && after === 0) yield* died.emit()
 *     })
 *     return { points: points.get, died, damage }
 *   })
 * }) {}
 *
 * class Barrel extends Node.Service<Barrel>()("Barrel", {
 *   make: Effect.gen(function*() {
 *     const health = yield* Health.add("Health", { max: 3 })
 *     yield* Node.every("1 second", health.damage(1))
 *     return { health: health.points }
 *   })
 * }) {}
 *
 * const Game = Node.simulation(Barrel)
 *
 * export const program = Effect.gen(function*() {
 *   const session = yield* Session.run(Game)
 *   yield* session.tick()
 *   return session.read(barrel => barrel.health)
 * })
 * ```
 */
import * as Cause from "effect/Cause"
import * as Context from "effect/Context"
import type * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Option from "effect/Option"
import type * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import type { Action, Group as Actions, IdsOf } from "./input/actions.js"
import { jsonOf } from "./internal/json.js"
import { type Game, gameOf, type InScope } from "./internal/kernel/game.js"
import { gather, offered } from "./internal/node/branches.js"
import { cellOf, type Heard, type Ref, refOf, type Signal, signalOf, type State } from "./internal/node/cell.js"
import {
  actor, adopt, pageOf, Channel, Countdown, Current, fill, heed, inPlace, Into, type Kind, type Live, Making, pathOf, reach, rest,
  Wiring, within
} from "./internal/node/tree.js"
import { Clock, deltaOf, paced, paceAt, ticksIn, timeAround, timed, timeIn, timeOf } from "./internal/node/time.js"
import { acquire, type Store } from "./assets/Asset.js"
import type { LoadError, Ref as AssetRef } from "./assets/reference.js"
import { ownTold } from "./internal/node/controls.js"
import { isFromPlayer } from "./internal/said.js"
import { followedBy, followedOf, isAbsent, type Shown } from "./internal/page/follow.js"
import { every as everyOf, first, guarded, hide, secretive } from "./internal/node/known.js"
import { modeOf } from "./internal/node/mode.js"
import { named } from "./internal/node/part.js"
import type { Match } from "./internal/page/match.js"
import { following } from "./internal/page/seats.js"
import type { Unknown, Who } from "./Known.js"
import type * as Message from "./Message.js"

export { NodeFailed, NodeStateError } from "./internal/errors.js"
export type { Heard, Ref, Signal, State } from "./internal/node/cell.js"
export type { View } from "./internal/node/tree.js"
export {
  /** The node whose code runs. Everything that acts on "this node" asks for it. */
  type Current,
  /** Only `make` has it. State, children and handlers are declared there and nowhere else. */
  type Making,
  /** `make` has it, and so does what a group does for each member. Handlers can be connected there. */
  type Wiring
}

// ---------------------------------------------------------------------------------------------------------------------
// What a node needs
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Something a handler asks for. A handler runs when the whole tree is there, so it may ask for a node above it. `make`
 * may not, because a node is made before the one that adds it is ready.
 */
export interface Later<in out R> {
  readonly "~arcadekit/Node/Later": (_: R) => R
}
/** What connecting a handler that needs `R` asks of `make`. */
export type Deferred<R> = R extends Current ? never : R extends Later<any> ? R : Later<R>
/**
 * What a group does for a member connects handlers. It runs again after a rollback, so what only `make` can declare belongs
 * in the class of the member.
 */
export type Connects<R> = Making extends R ? { readonly "~arcadekit/Missing": "Call this in the `make` of the member" } : unknown
type Inside = Current | Making | Wiring
/** What a node of this class, with all below it, still asks for. */
export type Open<Self, R> = Exclude<R, Inside | Later<Self>>
/** What is left at the root. A service is what the program has to provide, and anything else is a mistake by name. */
export type Settled<R> = R extends Later<infer A> ? Named<A> : Named<R>
/**
 * What the root of a page still asks for: services of the program, and by its id each action that something on it listens to,
 * which `Input.layer` provides.
 */
export type Paged<T> = T extends Class<infer Self, any, any, infer R, any, any>
  ? Settled<Exclude<Open<Self, R>, OnPage | Later<OnPage> | Later<InTick>>> : never
type Named<R> =
  R extends OnPage ? InScope<"Browser.run">
  : R extends { readonly "~arcadekit/Node": infer Id extends string } ? InScope<Id>
  : R extends Listens<infer Id> | Announces<infer Id> | Accepts<infer Id> ? InScope<Id>
  : R extends Making | Wiring ? InScope<"Node.Making"> : R

/** Asks the game to list an action in `input`, or a page to have it in a layer. */
export interface Listens<in out Id extends string> {
  readonly "~arcadekit/Node/Listens": (_: Id) => Id
}
/**
 * Asks for a page. What belongs to one machine, such as something that waits, a session or a click, cannot be part of a
 * game, which has to run the same way on every machine.
 */
export interface OnPage {
  readonly "~arcadekit/Node/OnPage": "Only a page can do this"
}
/**
 * Asks for a branch that belongs to somebody. `Player.each` and `Player.group` make those of a game, and all of a game
 * with `players: 1` is one. `Seat.each`, `Seat.follow` and `Seat.group` make those of a page.
 */
export interface Owned {
  readonly "~arcadekit/Node": "Player.each, Seat.each or players: 1"
}
/** Asks for a match around the node. Every game has one, and a page has none. */
export interface InMatch {
  readonly "~arcadekit/Node": "a match"
}
/** Asks for a tick that runs. A handler has one. `make` has none, because it may run again when the match has gone on. */
export interface InTick {
  readonly "~arcadekit/Node": "a handler"
}
/** Asks for a game that says that the server runs all of it. A room and a page know it before the match, and so does whoever reads the game. */
export interface ServerAuthority {
  readonly "~arcadekit/Node": "Node.simulation with `authority: \"server\"`"
}
/** Asks for a place that a node may be missing from, because whether a node with `Known.only` is there is hidden too. */
export interface Hides {
  readonly "~arcadekit/Node": "Node.group, Player.each or Player.group"
}
/**
 * Takes only a class with `Known.only`, by what its `make` asks for. `any` says nothing of it. Neither does a class that a
 * helper takes as a type parameter, so what the helper makes of it still asks for {@link Hides}.
 */
export type Hiding<R> = 0 extends 1 & R ? never : [Extract<R, Hides>] extends [never] ? never : unknown
/** Asks for a service that only the machine that runs all of the game needs, such as a loot table. */
export interface OnServer<out R> {
  readonly "~arcadekit/OnServer": R
}
/** What `make` asks for itself, and what its handlers ask for. */
export type Either<R> = R | (R extends unknown ? Later<R> : never)
/** Asks the game to list a message in `emits`. */
export interface Announces<in out Tag extends string> {
  readonly "~arcadekit/Node/Announces": (_: Tag) => Tag
}
/** Asks the game to list a message in `accepts`. */
export interface Accepts<in out Tag extends string> {
  readonly "~arcadekit/Node/Accepts": (_: Tag) => Tag
}
// A handler may choose between several messages, and then it asks for each one.
type EachAnnounces<Tag extends string> = Tag extends string ? Announces<Tag> : never

// ---------------------------------------------------------------------------------------------------------------------
// Node classes
// ---------------------------------------------------------------------------------------------------------------------

type Given<Props> = {} extends Props ? [props?: Props] : [props: Props]

/**
 * A class of nodes: the service it is, and how to make one. `Made` is all that `make` returns, which the node that adds
 * this one can use. The nodes below it see `Shape`, what its contract says.
 */
export interface Class<
  in out Self, in out Shape, in out Props, out R, out Id extends string = string, out Made extends Shape = Shape
>
  extends Context.Service<Self, Shape>
{
  new (_: never): { readonly "~arcadekit/Node": Id }
  readonly key: Id
  readonly make: (props: Props) => Effect.Effect<Made, never, R>
  /** The schema of the props, when it has one. */
  readonly props?: Schema.ConstraintCodec<Props, unknown>
  /** Add such a node, with everything below it, as a child of this one. */
  readonly add: (name: string, ...props: Given<Props>) => Effect.Effect<Made, never, Current | Making | Open<Self, R>>
}

/** What a node offers and nothing else. `implement` gives it a way to be made. */
export interface Contract<in out Self, in out Shape, out Id extends string = string> extends Context.Service<Self, Shape> {
  new (_: never): { readonly "~arcadekit/Node": Id }
  readonly key: Id
}

export interface Options<Shape, Props, R> {
  /** Runs once, when a node joins the tree. A node without props can give the Effect itself. */
  readonly make: Effect.Effect<Shape, never, R> | ((props: Props) => Effect.Effect<Shape, never, R>)
  /**
   * The schema of the props. A node that joins a group is saved with its props, so it needs one when they hold something
   * JSON does not, such as an `Option` or a class.
   */
  readonly props?: Schema.ConstraintCodec<Props, unknown>
}

/**
 * Say what a node offers without saying how it is made. Two nodes that know each other need one of these: a match adds
 * cars, and a car in it asks for the match.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node } from "arcadekit"
 *
 * class Match extends Node.Contract<Match, { readonly score: (points: number) => Effect.Effect<void> }>()("Match") {}
 *
 * class Coin extends Node.Service<Coin>()("Coin", {
 *   make: () => Node.after("2 seconds", Effect.flatMap(Match, match => match.score(1)))
 * }) {}
 *
 * export const MatchScene = Node.implement(Match, {
 *   make: Effect.gen(function*() {
 *     const points = yield* Node.state(0)
 *     yield* Coin.add("Coin")
 *     return { score: more => points.update(n => n + more) }
 *   })
 * })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const Contract = <Self, Shape>() => <const Id extends string>(id: Id): Contract<Self, Shape, Id> => {
  if (!id.trim()) throw new TypeError("A node needs a name")
  return Context.Service<Self, Shape>()(id) as unknown as Contract<Self, Shape, Id>
}

/**
 * Give a contract a way to be made. `make` may return more than the contract says, for the node that adds this one and
 * for the view of the game.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function implement<Self, Shape, Id extends string, Made extends Shape, R, Props = {}>(
  contract: Contract<Self, Shape, Id>, options: Options<Made, Props, R>
): Class<Self, Shape, Props, R, Id, Made> {
  const { make } = options
  const type = Object.assign(Context.Service<Self, Shape>()(contract.key) as object, {
    make: Effect.isEffect(make) ? () => make : make, ...(options.props && { props: options.props }),
    add: (name: string, props?: Props) => adopt(kindOf(type), name, props ?? {})
  }) as unknown as Class<Self, Shape, Props, R, Id, Made>
  return type
}

/**
 * Define a node: what it offers, which is what `make` returns, and how it is made.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const Service = <Self>() => <const Id extends string, Shape, R, Props = {}>(
  id: Id, options: Options<Shape, Props, R>
): Class<Self, Shape, Props, R, Id> => implement(Contract<Self, Shape>()(id), options)

const kindOf = (type: unknown) => type as Kind

// ---------------------------------------------------------------------------------------------------------------------
// State and signals
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Give this node a value of its own. It is part of every checkpoint, and a rollback puts it back. A plain variable
 * is not, so whatever a node remembers belongs in here.
 *
 * Values are plain, frozen data. One that JSON does not hold needs a `schema`.
 *
 * With `known`, only those players may know the value. Whoever reads it then says what happens where it is not known, as
 * `Known` explains.
 *
 * @category State
 * @since 1.0.0-alpha.3
 */
export function state<A, R = never>(
  initial: A, options: { readonly schema?: Schema.ConstraintCodec<NoInfer<A>, unknown>; readonly known: Who<R> }
): Effect.Effect<HiddenState<A>, never, Making | ServerAuthority | Deferred<R>>
export function state<A>(
  initial: A, options?: { readonly schema?: Schema.ConstraintCodec<NoInfer<A>, unknown> }
): Effect.Effect<State<A>, never, Making>
export function state(
  initial: unknown, { schema, known }: { readonly schema?: Schema.ConstraintCodec<any, unknown>; readonly known?: Who<any> } = {}
): Effect.Effect<any, never, any> {
  return Effect.map(Making, node => {
    const cell = cellOf(node, initial, schema && jsonOf(schema))
    if (!known) return cell
    hide(node, { cell: cell.at, who: known })
    const get = guarded(node, cell.at, cell.get)
    // A tool finds the name of the value by what reads it.
    node.reads[cell.at] = get
    return { ...cell, get }
  })
}

/** A value that some players may not know. The server always knows it. */
export interface HiddenState<in out A> extends Omit<State<A>, "get" | "update"> {
  readonly get: Effect.Effect<A, Unknown>
  readonly update: (change: (value: A) => A) => Effect.Effect<void, Unknown>
}

/**
 * Declare something other nodes can hear. The node that declares it does not know who listens.
 *
 * @category Signals
 * @since 1.0.0-alpha.3
 */
export const signal = <A = void>(): Effect.Effect<Signal<A>, never, Making> =>
  Effect.map(Making, node => signalOf<A>(new Channel({ node, at: node.signals++ })))

/**
 * Do something each time a signal is emitted, for as long as this node lives. The signal is that of a child, or an
 * Effect that finds one in a node above, such as `Effect.map(Match, match => match.ended)`.
 *
 * @category Signals
 * @since 1.0.0-alpha.3
 */
export const connect = <A, R, R2 = never>(
  signal: Heard<A> | Effect.Effect<Heard<A>, never, R2>, handler: (value: A) => Effect.Effect<unknown, never, R>
): Effect.Effect<void, never, Current | Wiring | Deferred<R> | Deferred<R2>> => Effect.gen(function*() {
  const node = yield* Current, { owner } = yield* Wiring
  const seq = node.tree.seq++
  const join = (to: Heard<A>) => {
    if (!owner.freed) owner.undo.push(to["~arcadekit/Node/Signal"].add({ node, owner, seq, hear: handler as never }))
  }
  if (!Effect.isEffect(signal)) return join(signal)
  yield* node.tree.later(() =>
    node.tree.connecting(null, within(node, () => Effect.map(signal as Effect.Effect<Heard<A>>, join))))
}) as never

// ---------------------------------------------------------------------------------------------------------------------
// Time
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Do something on every tick, except while a {@link timeScale} of 0 stops the node. A node runs before its children, and
 * children run in the order they were added.
 *
 * @category Time
 * @since 1.0.0-alpha.3
 */
export const process = <R>(effect: Effect.Effect<unknown, never, R>): Effect.Effect<void, never, Making | Deferred<R>> =>
  Effect.map(Making, node => void node.processes.push(paced(node, Effect.asVoid(effect)))) as never

/**
 * The number of this tick. The first one is 1. A page counts its own. It says where the match is, so no {@link timeScale}
 * changes it.
 *
 * @category Time
 * @since 1.0.0-alpha.3
 */
export const tick: Effect.Effect<number, never, Current> = Effect.map(Current, node => node.tree.tick)

/**
 * Seconds one tick stands for in this node. A {@link timeScale} changes it from tick to tick, so ask for it where it is
 * used. In `make` it is always that of a whole tick.
 *
 * @category Time
 * @since 1.0.0-alpha.3
 */
export const delta: Effect.Effect<number, never, Current> = Effect.map(Current, deltaOf)

/**
 * Say how fast time goes for this node and all below it: 1 is as in the match, 0.5 is half as fast, and at 0 it stands
 * still. {@link delta}, timers, timelines, tweens, abilities, behavior trees, animations and bodies all follow. A node that
 * stands still does not {@link process}, but it still hears signals, presses and messages.
 *
 * An Effect is asked at the start of each tick, and that tick goes at what it says. It only reads. Scales of nodes above
 * one another multiply, and so do several of one node. So a hit stop, a slow motion and a pause need not know of each other.
 *
 * What ends a stop must not stand still with it. Declare it in a node above, or in {@link unscaled}.
 *
 * It gives back how fast time goes here in this tick, with every scale above it. A page can go as fast as the game with it.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node } from "arcadekit"
 *
 * export class Fighter extends Node.Service<Fighter>()("Fighter", {
 *   make: Effect.gen(function*() {
 *     const stop = yield* Node.unscaled(Node.timer("100 millis"))
 *     yield* Node.timeScale(Effect.map(stop.left, left => left > 0 ? 0 : 1))
 *     const x = yield* Node.state(0)
 *     yield* Node.process(Effect.flatMap(Node.delta, dt => x.update(x => x + 60 * dt)))
 *     return { x: x.get, hit: stop.start() }
 *   })
 * }) {}
 * ```
 *
 * @category Time
 * @since 1.0.0-alpha.3
 */
export const timeScale = <R = never>(
  scale: number | Effect.Effect<number, never, R>
): Effect.Effect<Effect.Effect<number>, never, Making | Deferred<R>> => Effect.map(Making, node => {
  if (!Effect.isEffect(scale)) paceAt(1, scale)
  // It starts as the clock around it, so it makes no difference what the node declared before this, and it does not say
  // since when the node is there.
  const around = timeAround(node), time = timeOf(node)
  node.scaled ??= { cell: cellOf<Clock>(node, around.line, jsonOf(Clock)).at, scales: [] }
  node.scaled.scales.push(Effect.isEffect(scale) ? scale as Effect.Effect<number> : Effect.succeed(scale))
  node.shows[node.scaled.cell] = (clock: Clock) => clock.pace
  // A tool names a cell by what the node offers of it.
  const pace: Effect.Effect<number> = inPlace(node, Effect.sync(() => {
    reach(node, "Reading", pace)
    return time.pace
  }))
  return node.reads[node.scaled.cell] = pace
}) as never

/**
 * Declare something of this node that its own {@link timeScale} does not reach: a timer, a tween, a process or a child. It
 * goes with the time around the node, so a time scale further up still counts.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node } from "arcadekit"
 * import { Tween } from "arcadekit/timeline"
 *
 * export class World extends Node.Service<World>()("World", {
 *   make: Effect.gen(function*() {
 *     const speed = yield* Node.unscaled(Tween.make(1))
 *     yield* Node.timeScale(speed.get)
 *     return { slowDown: speed.to(0.2, "300 millis", "outCubic"), goOn: speed.to(1, "500 millis") }
 *   })
 * }) {}
 * ```
 *
 * @category Time
 * @since 1.0.0-alpha.3
 */
export const unscaled = <A, R>(declare: Effect.Effect<A, never, R>): Effect.Effect<A, never, Making | R> =>
  Effect.flatMap(Making, node => Effect.flatMap(Into, into => {
    if (into !== node) throw new TypeError(`${pathOf(node)} says Node.unscaled inside of a box. Say it around the box`)
    const before = node.apart
    node.apart = true
    return Effect.ensuring(declare, Effect.sync(() => { node.apart = before }))
  })) as never

/** A countdown in the time of the match. */
export interface Timer {
  /** Start it, or start it over. Without a time it takes the one it was declared with. */
  readonly start: (duration?: Duration.Input) => Effect.Effect<void>
  readonly stop: Effect.Effect<void>
  /** Seconds until it is due, and zero when it is stopped. */
  readonly left: Effect.Effect<number>
}
/** A countdown of which some players may not know how long it still takes. */
export interface HiddenTimer extends Omit<Timer, "left"> {
  readonly left: Effect.Effect<number, Unknown>
}

const countdown = <R>(effect: Effect.Effect<unknown, never, R>, given: {
  readonly duration?: Duration.Input
  readonly every?: boolean
  readonly started?: boolean
  readonly known?: Who<any> | undefined
}): Effect.Effect<Timer, never, Making | Deferred<R>> => Effect.map(Making, node => {
  const { tree } = node, { duration = 0, every = false, started = false, known } = given
  const from = (time: Duration.Input): Countdown => {
    const left = ticksIn(tree, time)
    return { left, every: every ? left : 0 }
  }
  const cell = cellOf<Countdown>(node, started ? from(duration) : null, jsonOf(Countdown))
  if (known) hide(node, { cell: cell.at, who: known })
  node.timers.push({ cell: cell.at, run: timed(node, Effect.asVoid(effect) as Effect.Effect<void>), time: timeIn(node) })
  return {
    start: (time = duration) => Effect.suspend(() => cell.set(from(time))),
    stop: cell.set(null),
    left: Effect.map(guarded(node, cell.at, cell.get), now => (now?.left ?? 0) * tree.dt)
  }
}) as never

/**
 * Do something once, this long after the node joined. The timer it returns can be stopped, or started again.
 *
 * @category Time
 * @since 1.0.0-alpha.3
 */
export const after = <R>(duration: Duration.Input, effect: Effect.Effect<unknown, never, R>) =>
  countdown(effect, { duration, started: true })

/**
 * Do something again and again, this long apart. The first time is one such stretch after the node joined.
 *
 * @category Time
 * @since 1.0.0-alpha.3
 */
export const every = <R>(duration: Duration.Input, effect: Effect.Effect<unknown, never, R>) =>
  countdown(effect, { duration, every: true, started: true })

/**
 * A timer that waits until it is started, such as the time before a weapon can fire again.
 *
 * With `known`, only those players may know how long it still takes. A shell that comes into sight should not say how old
 * it is, because its age times its speed is the way back to the gun.
 *
 * @category Time
 * @since 1.0.0-alpha.3
 */
export function timer<R, R2>(
  duration: Duration.Input, effect: Effect.Effect<unknown, never, R>, options: { readonly known: Who<R2> }
): Effect.Effect<HiddenTimer, never, Making | ServerAuthority | Deferred<R> | Deferred<R2>>
export function timer<R = never>(
  duration: Duration.Input, effect?: Effect.Effect<unknown, never, R>
): Effect.Effect<Timer, never, Making | Deferred<R>>
export function timer(
  duration: Duration.Input, effect: Effect.Effect<unknown, never, any> = Effect.void, { known }: { readonly known?: Who<any> } = {}
): Effect.Effect<any, never, any> {
  return countdown(effect, { duration, known })
}

// ---------------------------------------------------------------------------------------------------------------------
// The tree
// ---------------------------------------------------------------------------------------------------------------------

/** This node, for another one to remember. */
export const self: Effect.Effect<Ref, never, Current> = Effect.map(Current, node => refOf(actor(node)))

/**
 * End this node and everything below it. It hears nothing more, and it leaves the tree when the tick is over.
 *
 * @category Tree
 * @since 1.0.0-alpha.3
 */
export const free: Effect.Effect<void, never, Current> = Effect.map(Current, node => node.tree.free(actor(node)))

/** The first child of a node that is of this class. What is in a box is one of them, because the box belongs to the node. */
function childOf(node: Live, type: string): Live | undefined {
  for (const it of node.children) {
    if (!it.kind.box) {
      if (it.kind.key === type && it.tree.has(it)) return it
      continue
    }
    // One that is in the mode of the node comes before those behind it, also while it is not here.
    if (it.join) modeOf(it, type)
    const found = childOf(it, type)
    if (found) return found
  }
  return undefined
}

/**
 * The part of a node that is of this class: the node itself, or a child of it. This is how a shell finds out whether what
 * it hit has health.
 *
 * @category Tree
 * @since 1.0.0-alpha.3
 */
export const part = <Self, Shape>(
  ref: Ref, type: Context.Service<Self, Shape>
): Effect.Effect<Option.Option<Shape>, never, Current> => Effect.map(Current, asker => {
  const { key } = type, node = rest(asker).find(ref.node, key), found = node?.kind.key === key ? node : node && childOf(node, key)
  return found?.shape ? Option.some(found.shape.of as Shape) : Option.none()
})

/**
 * Every node of this class that this machine knows of, in tree order. The server knows all of them. A page may miss some
 * of a class with `Known.only`, so what it works out from this can differ until the server has answered.
 *
 * That is about who may know a node, and not about what takes longer to arrive. While a page waits for the mesh of one that
 * its player may know, a rule that runs ahead waits as well, and nothing is confirmed. What is drawn gets those that are here.
 *
 * @category Tree
 * @since 1.0.0-alpha.3
 */
export const known = <Self, Shape>(type: Context.Service<Self, Shape>): Effect.Effect<readonly Shape[], never, Current> =>
  Effect.map(Current, node => ofClass(node, type))

function ofClass<Self, Shape>(node: Live, type: Context.Service<Self, Shape>): readonly Shape[] {
  const tree = rest(node)
  tree.needs(type.key)
  const those = tree.nodes().filter(it => it.kind.key === type.key && !it.freed && it.shape)
  const guess = tree.page && those.find(it => it.guessed || followedOf(it))
  if (guess) heed(guess)
  return those.map(it => it.shape!.of as Shape)
}

/**
 * Every node of this class in the game, in tree order. On a page, one that is still being made is not in it.
 *
 * Of a class with `Known.only` a page cannot say that, so the answer may be `Unknown`. {@link known} gives those that it
 * knows of.
 *
 * @category Tree
 * @since 1.0.0-alpha.3
 */
export const all: {
  <Self, Shape, Props, R, Made extends Shape>(type: Class<Self, Shape, Props, R, string, Made> & Hiding<R>): Effect.Effect<readonly Shape[], Unknown, Current>
  <Self, Shape>(type: Context.Service<Self, Shape>): Effect.Effect<readonly Shape[], never, Current>
} = <Self, Shape>(type: Context.Service<Self, Shape>): Effect.Effect<readonly Shape[], never, Current> =>
  Effect.flatMap(Current, node => everyOf(node.tree, type.key, Effect.sync(() => ofClass(node, type)))) as never

/**
 * Put a part of this node into a box. `own` says what the box is, such as `Node2D.place`, `Draw2D.item` or
 * `Draw2D.layer`, and `inside` adds what goes into it. Gives what `inside` gives.
 *
 * The box only holds. All that `inside` declares is of the node that writes it: its state, its handlers and timers,
 * what it captures, and `Node.free`, which ends the whole node. Nobody needs a class for the box, or signals to get
 * something out of it.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Node2D } from "arcadekit"
 * import { Draw2D } from "arcadekit/browser"
 *
 * export class Tank extends Node.Service<Tank>()("Tank", {
 *   make: Effect.gen(function*() {
 *     const heat = yield* Node.state(1)
 *     yield* Draw2D.Rect.add("Hull", { x: -12, y: -8, width: 24, height: 16, fill: "olive" })
 *     yield* Node.box("Turret", Node2D.place({ x: 4, y: 0, angle: 0.3 }), Effect.gen(function*() {
 *       yield* Draw2D.Rect.add("Barrel", { x: 0, y: -2, width: 18, height: 4, fill: "gray" })
 *       yield* Draw2D.Circle.add("Glow", { x: 18, y: 0, radius: 3, fill: "red", opacity: heat.get })
 *       // A twentieth of the heat is left after a second.
 *       yield* Node.process(Effect.flatMap(Node.delta, dt => heat.update(n => n * 0.05 ** dt)))
 *     }))
 *   })
 * }) {}
 * ```
 *
 * @category Tree
 * @since 1.0.0-alpha.3
 */
export const box = <R, A, R2>(
  name: string, own: Effect.Effect<unknown, never, R>, inside: Effect.Effect<A, never, R2>
): Effect.Effect<A, never, Current | Making | Open<never, R> | R2> => fill(name, own as never, inside as never) as never

/** Nodes of one class that come and go. */
export interface Group<Props, Shape> {
  readonly spawn: (...props: Given<Props>) => Effect.Effect<Shape>
  /** The members, in the order they joined. */
  readonly all: Effect.Effect<readonly Shape[]>
  /** The first member whose props pass, such as the car of one player. */
  readonly find: (test: (props: Props) => boolean) => Effect.Effect<Option.Option<Shape>>
  /** End every member, or only those whose props pass. */
  readonly free: (test?: (props: Props) => boolean) => Effect.Effect<void>
}

/** Nodes of a class with `Known.only`. A page may know only some of them. */
export interface HiddenGroup<Props, Shape> extends Omit<Group<Props, Shape>, "all" | "find"> {
  /** The members that this machine knows of, in the order they joined, as {@link known} gives them. On the server that is all of them. */
  readonly known: Effect.Effect<readonly Shape[]>
  /** All of them, which a page cannot say. */
  readonly all: Effect.Effect<readonly Shape[], Unknown>
  /** The first member whose props pass. A page cannot say that there is none. */
  readonly find: (test: (props: Props) => boolean) => Effect.Effect<Option.Option<Shape>, Unknown>
}

/**
 * Add a child that holds nodes which come and go, such as the shells in the air or the cars of the players. `each` runs
 * for every member that joins, and connects to its signals. It runs again after a rollback, so it cannot read or change
 * the rest of the game.
 *
 * A member is there at once, and its `process` and timers run from the next tick on. What `spawn` returns is good for as
 * long as the member lives. To come back to it later, keep its {@link self} in a state and find it with {@link part}.
 *
 * @category Tree
 * @since 1.0.0-alpha.3
 */
export const group: {
  <Self, Offered, Shape extends Offered, Props, R, R2 = never>(
    name: string, type: Class<Self, Offered, Props, R, string, Shape> & Hiding<R>,
    each?: (member: Shape, props: Props) => Effect.Effect<void, never, R2> & Connects<R2>
  ): Effect.Effect<HiddenGroup<Props, Shape>, never, Current | Making | Wiring | Exclude<Open<Self, R>, Hides> | R2>
  <Self, Offered, Shape extends Offered, Props, R, R2 = never>(
    name: string, type: Class<Self, Offered, Props, R, string, Shape>,
    each?: (member: Shape, props: Props) => Effect.Effect<void, never, R2> & Connects<R2>
  ): Effect.Effect<Group<Props, Shape>, never, Current | Making | Wiring | Open<Self, R> | R2>
} = <Self, Shape, Props, R>(
  name: string, type: Class<Self, any, Props, R, string, any>, each?: (member: Shape, props: Props) => Effect.Effect<void, never, any>
) =>
  gather(name, `Group/${type.key}`, kindOf(type), each && (it => each(offered(it), it.props as Props)), (
    holder, { living, end }
  ): Group<Props, Shape> & Pick<HiddenGroup<Props, Shape>, "known"> => {
    const known = (members: readonly Live[]) => {
      const guess = members.find(it => it.guessed)
      if (guess) heed(guess)
      return members
    }
    const all = inPlace(holder, Effect.sync(() => known(living()).map(offered<Shape>)))
    return {
      spawn: (...[props]) => {
        const spawned = Effect.map(Effect.suspend(() => holder.join!(props ?? {}) as Effect.Effect<Live>), offered<Shape>)
        return holder.tree.making > 0 ? inPlace(holder, spawned, "Changing") : spawned
      },
      // The types say of a class that hides that these can fail.
      all: everyOf(holder.tree, type.key, all) as typeof all, known: all,
      find: test => first(holder.tree, type.key, Effect.sync(() =>
        Option.map(Option.fromUndefinedOr(known(living().filter(it => test(it.props as Props)))[0]), offered<Shape>))) as Effect.Effect<Option.Option<Shape>>,
      free: (test = () => true) => Effect.sync(() => end(it => test(it.props as Props)))
    }
  }) as never

// ---------------------------------------------------------------------------------------------------------------------
// What a game hears from outside and says to it
// ---------------------------------------------------------------------------------------------------------------------

const from = <A>(name: string): Effect.Effect<Signal<A>, never, Current> =>
  Effect.map(Current, node => signalOf<A>(node.tree.channel(name)))

/**
 * Somebody outside tells the game this, which lists it in `accepts`.
 *
 * A `Message.player` comes from the player whose branch this node is in. `Player.of` and `Player.anyone` hear those of
 * others. A `Message.authority` comes from the authority of the session, such as the answer of a policy, and any node can
 * hear it.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Message, Node, Player } from "arcadekit"
 *
 * class Bid extends Message.player("Auction.Bid", { coins: Schema.Int }) {}
 *
 * class Purse extends Node.Service<Purse>()("Purse", {
 *   make: Effect.gen(function*() {
 *     const coins = yield* Node.state(100)
 *     yield* Node.connect(Node.told(Bid), bid => coins.update(all => all - bid.coins))
 *     return { coins: coins.get }
 *   })
 * }) {}
 *
 * class Auction extends Node.Service<Auction>()("Auction", { make: Player.each("Purses", Purse) }) {}
 *
 * export const Game = Node.simulation(Auction, { accepts: [Bid] })
 * ```
 *
 * @category Players
 * @since 1.0.0-alpha.3
 */
export function told<const T extends string, A extends { readonly _tag: T }>(
  message: Message.FromPlayer & { readonly tag: T; readonly Type: A }
): Effect.Effect<Heard<A>, never, Current | Owned | Accepts<T>>
export function told<const T extends string, A extends { readonly _tag: T }>(
  message: Message.FromAuthority & { readonly tag: T; readonly Type: A }
): Effect.Effect<Signal<A>, never, Current | Accepts<T>>
export function told(message: Message.FromPlayer | Message.FromAuthority): Effect.Effect<Heard<any>, never, any> {
  return isFromPlayer(message) ? ownTold(message) : from(`told/${message.tag}`)
}

/**
 * Tell everything outside the game that something happened: the page that plays a sound for it, or a policy on the
 * server. Each announcement leaves once, when the tick is confirmed.
 *
 * With `known`, it is only for the pages of those players. The machine that runs all of the game always hears it.
 *
 * @category Players
 * @since 1.0.0-alpha.3
 */
export const announce = <T extends string, O extends { readonly known: Who<any> } = never>(
  message: { readonly _tag: T }, options?: O
): Effect.Effect<void, never, Current | EachAnnounces<T> | Told<O>> => Effect.flatMap(Current, node => {
  const { beat } = rest(node), by = node.id
  if (!beat) throw new TypeError("A game announces something only while it ticks")
  if (!options?.known) return Effect.sync(() => beat.announce(message, { by }))
  secretive(node)
  return Effect.map(named(node, options.known), known => beat.announce(message, { by, known }))
}) as never
/** What it asks for to tell only some players. */
type Told<O> = [O] extends [never] ? never : O extends { readonly known: Who<infer R> } ? ServerAuthority | R : never

// ---------------------------------------------------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Run something that takes time, such as loading a picture or listening to a stream, beside the page. It sees the
 * services of the program and every node above, and it is interrupted when this node ends.
 *
 * Handlers of a page run at once, like those of a game. This is the one way to wait. It exists on pages only, because a
 * rollback cannot take back what happened outside.
 *
 * @example
 * ```ts
 * import { Effect, Option } from "effect"
 * import { Node } from "arcadekit"
 *
 * export class News extends Node.Service<News>()("News", {
 *   make: Effect.fn(function*({ load }: { readonly load: Effect.Effect<string> }) {
 *     const text = yield* Node.state(Option.none<string>())
 *     yield* Node.fork(Effect.flatMap(load, news => text.set(Option.some(news))))
 *     return { text: text.get }
 *   })
 * }) {}
 * ```
 *
 * @category Pages
 * @since 1.0.0-alpha.3
 */
export const fork = <R>(
  effect: Effect.Effect<unknown, never, R>
): Effect.Effect<void, never, Current | OnPage | Forked<R>> =>
  Effect.map(Current, node => pageOf(node).fork(node, effect)) as never
type Forked<R> = R extends OnPage | Scope.Scope ? never : Deferred<R>

/**
 * Load an asset, and keep it for as long as this node lives. What it gives is undefined until the asset is there, and a
 * shape that is bound to it is not drawn before. Nodes that load the same asset share it.
 *
 * Asking for one that could not be loaded stops the page. When it is asked for in a drawing, `Browser.run` fails with the
 * `Asset.LoadError`. To do something else then, load it with `Asset.acquire` in {@link fork}.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node } from "arcadekit"
 * import { Asset } from "arcadekit/assets"
 *
 * export class Credits extends Node.Service<Credits>()("Credits", {
 *   make: Effect.gen(function*() {
 *     const text = yield* Node.load(Asset.text("credits.txt"))
 *     return { text: Effect.map(text, text => text ?? "Loading…") }
 *   })
 * }) {}
 * ```
 *
 * @category Pages
 * @since 1.0.0-alpha.3
 */
export const load = <A>(ref: AssetRef<A>): Effect.Effect<Effect.Effect<A | undefined>, never, Making | OnPage | Deferred<Store>> =>
  Effect.map(Making, node => {
    let loaded: Exit.Exit<A, LoadError> | undefined
    pageOf(node).fork(node, Effect.flatMap(Effect.exit(acquire(ref)), exit => {
      loaded = exit
      return Exit.isSuccess(exit) ? Effect.never : Effect.void
    }))
    return Effect.suspend(() => loaded ? Effect.orDie(loaded) : Effect.undefined)
  }) as never

/** Whether a value has nodes in it, which could be told to change. */
type HasNodes<A> = A extends string | number | boolean | bigint ? never // A branded one is an object to the types.
  : A extends Option.Option<infer B> ? HasNodes<B>
  : A extends readonly (infer B)[] ? HasNodes<B>
  : A extends object ? { readonly [K in keyof A]-?: [NonNullable<A[K]>] extends [never] ? never : NonNullable<A[K]> extends Effect.Effect<any, any, any> | ((...args: any) => any) ? true : never }[keyof A]
  : never
type Sight<V> = V extends Heard<infer A> ? Shown<A>
  : V extends Effect.Effect<infer A, infer E, any> ? [void] extends [A] ? never : [HasNodes<A>] extends [never] ? Effect.Effect<A, E> : never
  : V extends (...args: any) => any ? never
  : V extends string | number | boolean | null | undefined | bigint | readonly any[] | Option.Option<any> ? V
  : V extends object ? Sights<V> : V
/** What a page sees of a node that offers this. */
export type Sights<Shape> = { readonly [K in keyof Shape as [Sight<Shape[K]>] extends [never] ? never : K]: Sight<Shape[K]> }

/**
 * What a page sees of a node of a game: `Node.Observed<typeof Tank>`. It has the data the node offers, the Effects that
 * answer with data, and the signals. What could change the game is not there: functions, and Effects without an answer.
 *
 * Neither is an Effect whose answer has functions in it, such as the view of an ECS world. Offer the rows of it instead:
 * `bodies: Effect.map(world.view, view => view.rows(moving))`.
 */
export type Observed<T> = T extends Class<any, any, any, any, any, infer Made> ? Sights<Made>
  : T extends Context.Service<any, infer Shape> ? Sights<Shape> : never

/**
 * Add a child whose members follow the nodes of a game that are of one class. A member is made when its game node comes,
 * and ends when that one is gone. It is an ordinary node of the page, so it holds state, plays and waits as any other.
 * Its props are what the page sees of the game node.
 *
 * It looks below the game node that this node follows itself, or, with `in`, in a whole match. What is drawn for the
 * members is in front of what this node added before, and behind what it adds after.
 *
 * A rollback does not make a member again. It stays as long as its game node is the same one.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Node2D, Session } from "arcadekit"
 *
 * class Buoy extends Node.Service<Buoy>()("Buoy", {
 *   make: Effect.gen(function*() {
 *     const rung = yield* Node.signal()
 *     yield* Node2D.place({ x: 90, y: 100 })
 *     yield* Node.every("1 second", rung.emit())
 *     return { rung }
 *   })
 * }) {}
 *
 * class BuoyView extends Node.Service<BuoyView>()("BuoyView", {
 *   make: Effect.fn(function*(buoy: Node.Observed<typeof Buoy>) {
 *     const rings = yield* Node.state(0)
 *     yield* Node.connect(buoy.rung, () => rings.update(n => n + 1))
 *     return { rings: rings.get }
 *   })
 * }) {}
 *
 * export class Page extends Node.Service<Page>()("Page", {
 *   make: Effect.gen(function*() {
 *     const match = yield* Session.add("Match", Node.simulation(Buoy))
 *     yield* Node.follow(Buoy, BuoyView, { in: match })
 *   })
 * }) {}
 * ```
 *
 * @category Pages
 * @since 1.0.0-alpha.3
 */
export const follow = <T extends Context.Service<any, any>, Self, Offered, Shape extends Offered, R>(
  type: T, view: Class<Self, Offered, Observed<T>, R, string, Shape>, options: { readonly in?: Pick<Match<any>, "~arcadekit/Match" | "read"> } = {}
): Effect.Effect<void, never, Making | OnPage | Exclude<Open<Self, R>, OnPage>> =>
  following(type.key, kindOf(view), options.in?.["~arcadekit/Match"], false) as never

/**
 * Keep one child of this node for each item of a list, such as the rows of a table or the rooms of a lobby. A child stays
 * for as long as an item with its key is there, reads the newest one from its props, and stands where the list has it. The
 * list is read again on every tick.
 *
 * For what is in a game, use {@link follow}. For what a node adds and ends itself, use {@link group}.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node } from "arcadekit"
 * import { UI } from "arcadekit/ui"
 *
 * interface Room { readonly id: string; readonly players: number }
 *
 * class RoomRow extends Node.Service<RoomRow>()("RoomRow", {
 *   make: (room: Node.Reading<Room>) =>
 *     UI.Label.add("Text", { text: Effect.map(room, ({ id, players }) => `${id}: ${players} of 4`) })
 * }) {}
 *
 * export class Rooms extends Node.Service<Rooms>()("Rooms", {
 *   make: Effect.gen(function*() {
 *     const rooms = yield* Node.state<readonly Room[]>([])
 *     yield* UI.column({ gap: 4 })
 *     yield* Node.each("Room", RoomRow, rooms.get, room => room.id)
 *     return { rooms }
 *   })
 * }) {}
 * ```
 *
 * @category Pages
 * @since 1.0.0-alpha.3
 */
export const each = <A, Self, Offered, Shape extends Offered, R, R2 = never>(
  name: string, type: Class<Self, Offered, Reading<A>, R, string, Shape>,
  items: Effect.Effect<readonly A[], never, R2>, key: (item: A) => string
): Effect.Effect<void, never, Current | Making | OnPage | Exclude<Open<Self, R>, OnPage> | Deferred<R2>> => Effect.flatMap(Making, parent => {
  pageOf(parent)
  const kind = kindOf(type), { tree } = parent
  interface Member { item: A; live: Live | undefined }
  const make = () => Effect.flatMap(Making, holder => {
    const members = new Map<string, Member>()
    let last: readonly A[] | undefined
    /** Whether the list was a prediction when it was read. */
    let guess = false
    const compare: Effect.Effect<void, never, any> = Effect.flatMap(within(parent, () => items as Effect.Effect<readonly A[]>), all => {
      guess = tree.learned
      if (!all || all === last) return Effect.void
      if (guess) tree.guess = true
      last = all
      const order = new Map<string, number>()
      for (const item of all) {
        const own = key(item)
        if (order.has(own)) throw new TypeError(`Two items of ${JSON.stringify(name)} have the key ${JSON.stringify(own)}`)
        order.set(own, order.size)
      }
      for (const [own, { live }] of members) if (!order.has(own)) {
        members.delete(own)
        if (live) tree.free(live)
      }
      return Effect.andThen(Effect.forEach(all, item => {
        const own = key(item), known = members.get(own)
        if (known) {
          known.item = item
          return Effect.void
        }
        const member: Member = { item, live: undefined }
        members.set(own, member)
        return Effect.map(holder.join!(Effect.sync(() => {
          if (guess) heed(holder)
          return member.item
        })), live => { member.live = live })
      }, { discard: true }), Effect.sync(() => {
        const at = new Map([...members].map(([own, { live }]) => [live, order.get(own)!])), place = (node: Live) => at.get(node) ?? -1
        if (holder.children.some((node, i) => i > 0 && place(holder.children[i - 1]!) > place(node))) {
          tree.arrange(holder, (a, b) => place(a) - place(b))
        }
      }))
    })
    holder.join = props => tree.mount(kind, "#", props, holder)
    holder.processes.push(compare)
    // The node that has the list is ready then.
    return tree.later(() => Effect.asVoid(within(holder, () => compare)))
  })
  return adopt<void>({ key: `Each/${type.key}`, make, of: kind }, name, {})
}) as never

/**
 * What this node still does when the game node it follows is gone, such as playing an explosion. It ends when that is
 * done. When a rollback brings the game node back, this is interrupted, and the node goes on as if nothing had happened.
 *
 * What follows a part of that game node stays until then too.
 *
 * @category Pages
 * @since 1.0.0-alpha.3
 */
export const ending = <R>(effect: Effect.Effect<unknown, never, R>): Effect.Effect<void, never, Making | OnPage | Forked<R>> =>
  Effect.map(Making, node => {
    pageOf(node)
    if (node.kind.mode) throw new TypeError(`${pathOf(node)} is a mode, and Node.ending is for when the whole node goes. Declare it outside`)
    node.ending = Effect.asVoid(effect) as Effect.Effect<void>
  }) as never

/**
 * Whether the game node that this one follows is gone, so that this one plays its {@link ending}. In {@link confirmed} it
 * is false until every machine agrees on that.
 */
export const leaving: Effect.Effect<boolean, never, Current> = Effect.map(Current, node => {
  const followed = followedBy(node), { tree } = node
  if (!followed) return false
  if (tree.agreed) {
    // It gives no answer without the game node, and one that the confirmed tick still has is not gone, whatever is shown.
    followed.agreed()
    return false
  }
  tree.suspect()
  return followed.last() !== undefined
})

/**
 * Do something before each frame of the display, with the seconds since the last one, such as moving sparks. The seconds
 * are those of this node, and while its time stands still there are no frames. What the page shows in HTML follows with the
 * next tick.
 *
 * @category Pages
 * @since 1.0.0-alpha.3
 */
export const frame = <R>(
  effect: (seconds: number) => Effect.Effect<unknown, never, R>
): Effect.Effect<void, never, Making | OnPage | Deferred<R>> => Effect.map(Making, node => {
  pageOf(node)
  const time = timeIn(node)
  node.frames.push(seconds => Effect.suspend(() => time.pace === 0 ? Effect.void : Effect.asVoid(effect(seconds * time.pace)) as Effect.Effect<void>))
}) as never

/**
 * An Effect that a node asks for a value, such as `Node.between(car.speed)`, `Node2D.pose` or what a state gives with
 * `get`. It is the type of a prop that a node hands to one below it, which then sees the value of the moment.
 *
 * `Renderer.Bound` also takes a value that never changes.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node } from "arcadekit"
 * import { Draw2D } from "arcadekit/browser"
 *
 * export class Needle extends Node.Service<Needle>()("Needle", {
 *   make: Effect.fn(function*({ speed }: { readonly speed: Node.Reading<number> }) {
 *     yield* Draw2D.Rect.add("Bar", { x: 0, y: 0, height: 4, width: Effect.map(speed, speed => speed * 10), fill: "red" })
 *   })
 * }) {}
 * ```
 *
 * @category Pages
 * @since 1.0.0-alpha.3
 */
export type Reading<A> = Effect.Effect<A, never, Current>

const numbers = (from: number, to: number, t: number) => from + (to - from) * t

/**
 * A value as the display shows it, on its way from the last tick to this one, such as the speed of a car in the game or
 * the state of a node of the page.
 * Without a function that mixes two values it is a number. Where a node is needs none of this: what follows it already
 * moves with the display.
 *
 * What a match is asked blends as well. Say first what it is without a match:
 * `Node.between(Effect.map(match.predicted(race => race.speed), Option.getOrElse(() => 0)))`. For what moves, ask
 * `match.predicted` and not `match.read` or `match.model`, because an online match confirms several ticks at once.
 *
 * It gives the value of this tick outside of a drawing and for a node that was not there at the last tick. State of a page
 * that is set between two ticks, as by a click or in {@link frame}, is there at once. On a page, {@link tick} and the items
 * of {@link each} are no state, so they have the value of the tick.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node } from "arcadekit"
 *
 * class Car extends Node.Service<Car>()("Car", {
 *   make: Effect.gen(function*() {
 *     const speed = yield* Node.state(0)
 *     yield* Node.process(Effect.flatMap(Node.delta, dt => speed.update(n => n + 60 * dt)))
 *     return { speed: speed.get }
 *   })
 * }) {}
 *
 * export class Dial extends Node.Service<Dial>()("Dial", {
 *   make: Effect.fn(function*(car: Node.Observed<typeof Car>) {
 *     yield* Effect.void
 *     return { angle: Effect.map(Node.between(car.speed), speed => speed / 100) }
 *   })
 * }) {}
 * ```
 *
 * @category Pages
 * @since 1.0.0-alpha.3
 */
export const between: {
  <R, E extends Unknown = never>(value: Effect.Effect<number, E, R>): Effect.Effect<number, E, R | Current>
  <A, R, E extends Unknown = never>(value: Effect.Effect<A, E, R>, mix: (from: A, to: A, t: number) => A): Effect.Effect<A, E, R | Current>
} = <A, R, E extends Unknown>(value: Effect.Effect<A, E, R>, mix: (from: A, to: A, t: number) => A = numbers as never) =>
  Effect.flatMap(Current, ({ tree }) => Effect.flatMap(value, now => {
    const { alpha, earlier } = tree
    if (alpha === 1 || earlier) return Effect.succeed(now)
    tree.earlier = true
    // What was not known at the last tick comes as it is now, like a node that was not there.
    const then = Effect.catch(value, () => Effect.succeed(now))
    return Effect.map(Effect.ensuring(then, Effect.sync(() => { tree.earlier = false })), then => mix(then, now, alpha))
  }))

/**
 * A value of the game node that this one follows, as of the last tick that every machine agrees on. What a page draws is
 * predicted, which a rollback may still change, so use this for what must not be taken back, such as who has the flag.
 *
 * It gives nothing while the game node is not in that tick. That is so for one that has just come, and for one that is
 * gone for good. With `authority: "server"` it also gives nothing while the value needs a mesh or ground that is on its way
 * to this machine. With {@link between} inside, a value goes smoothly from what was confirmed a tick before.
 *
 * What the page keeps itself has no confirmed value when it was set because of a prediction: by a handler of `flag.taken`,
 * by a process that reads `flag.owner`, or in anything that follows from them. This fails then and names the node. Set it
 * from `flag.taken.confirmed` or from this instead.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node } from "arcadekit"
 * import { Draw2D } from "arcadekit/browser"
 *
 * class Flag extends Node.Service<Flag>()("Flag", {
 *   make: Effect.gen(function*() {
 *     const owner = yield* Node.state("nobody")
 *     return { owner: owner.get }
 *   })
 * }) {}
 *
 * export class FlagView extends Node.Service<FlagView>()("FlagView", {
 *   make: Effect.fn(function*(flag: Node.Observed<typeof Flag>) {
 *     const owner = Effect.map(Node.confirmed(flag.owner), owner => owner ?? "nobody")
 *     yield* Draw2D.Text.add("Owner", { x: 0, y: 0, value: owner, font: "16px sans-serif", fill: "white" })
 *   })
 * }) {}
 * ```
 *
 * @category Pages
 * @since 1.0.0-alpha.3
 */
export const confirmed = <A, R, E extends Unknown = never>(value: Effect.Effect<A, E, R>): Effect.Effect<A | undefined, E, R | Current> =>
  Effect.flatMap(Current, ({ tree }): Effect.Effect<A | undefined, E, R> => {
    if (tree.agreed) return value
    tree.agreed = true
    return value.pipe(
      Effect.catchCause(cause => isAbsent(Cause.squash(cause)) ? Effect.undefined : Effect.failCause(cause)),
      Effect.ensuring(Effect.sync(() => { tree.agreed = false }))
    )
  })

// ---------------------------------------------------------------------------------------------------------------------
// Running a tree
// ---------------------------------------------------------------------------------------------------------------------

type TypeOf<M> = M extends readonly { readonly Type: infer A }[] ? A : never
type Tagged<A> = A extends { readonly _tag: infer T extends string } ? T : never

type Provided<Sent, Told> =
  | { readonly [T in Tagged<Sent>]: Later<Announces<T>> }[Tagged<Sent>]
  | { readonly [T in Tagged<Told>]: Later<Accepts<T>> }[Tagged<Told>]
export type Asks<G extends readonly Actions[]> = {
  readonly [I in keyof G]: { readonly [K in keyof G[I]]: G[I][K] extends Action<infer Id> ? Later<Listens<Id>> : never }[keyof G[I]]
}[number]

/** What somebody outside can tell a game. */
type FromOutside = Message.FromAuthority | Message.FromPlayer
/** Those of a list that this source sends. */
type By<A extends readonly unknown[], S> = { readonly [K in keyof A]: A[K] extends infer M extends S & { readonly Type: unknown } ? M["Type"] : never }[number]

export interface SimulationOptions<
  Shape, Model, G extends readonly Actions[], E extends readonly Message.Any[], A extends readonly FromOutside[],
  N extends number = number, X extends "server" = "server"
> {
  /** Every group of actions a node of this game reads. */
  readonly input?: G
  /** Every message a node of this game announces. */
  readonly emits?: E
  /** Every `Message.player` and `Message.authority` that a node of this game hears. */
  readonly accepts?: A
  /**
   * What the rest of the program sees of the game, such as a menu or a score in HTML. It is read
   * after each tick and has a schema, so that a tool can read it as well.
   */
  readonly shows?: {
    readonly model: Schema.ConstraintCodec<Model, unknown>
    readonly read: (root: Shape) => Effect.Effect<Model>
  }
  /**
   * How many players fit. Slots go from 0 to one below it. A host opens this many places by default, and nothing seats
   * more. Without it, a match has places for those it opens with.
   *
   * With 1 the whole game belongs to that player, so any node can use `Input.read` and `Input.pressed`.
   */
  readonly players?: N
  /**
   * Ticks a second. A session, a host and a test then run at it, and a page has to beat at it, with
   * `clock: Tick.fixed(rate)`. Without it, whoever opens the game decides, and 60 is the default.
   */
  readonly rate?: number
  /**
   * Raise it when rules or content change. A machine that runs another version is refused when it joins, and told so. So
   * is a checkpoint or a recording of another version. 1 by default.
   */
  readonly version?: number
  /**
   * Who runs all of this game. Without it every machine of a match does. With `"server"` only the server does, and a page
   * is told the part that its players may know and runs ahead on that. Choose it for many players, and use `Known.only` to
   * keep what is far away out of the part of each page.
   *
   * It also lets a game hide something. One that does so with `Known` does not compile without it. The random numbers and
   * the ids of the nodes come from a secret of the match then, so what a player sees says nothing about the rest.
   */
  readonly authority?: X
  /**
   * The groups of `input` by which players steer. Who knows all branches of a player, and all nodes that ask for these, is
   * told how that player holds them. So their page can show where that player is now, and not where they were a moment ago.
   * It is never told what was pressed, nor a message. Nobody is told when a node asks that is in no branch of the player.
   * Only a game with `authority: "server"` needs it.
   */
  readonly shares?: [X] extends [never] ? readonly [] : readonly G[number][]
}

/** The types of the game a class of nodes makes. */
export interface Simulated<Shape, Props, Model, Sent, Heard, Plays, Listens extends string = string> {
  readonly root: Shape
  readonly props: Props
  readonly model: Model
  readonly sent: Sent & { readonly _tag: string }
  readonly heard: Heard & { readonly _tag: string }
  readonly plays: Plays & { readonly _tag: string }
  readonly listens: Listens
}

/**
 * Make a tree of nodes the simulation of a session. Give the result to `Session.add`, `Session.run`,
 * `Room.open` or `Story.simulate`.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function simulation<
  Self, Offered, Shape extends Offered, Props, R, Id extends string, Model = undefined,
  const G extends readonly Actions[] = readonly [], const E extends readonly Message.Any[] = readonly [],
  const A extends readonly FromOutside[] = readonly [], const N extends number = number, const X extends "server" = never
>(
  type: Class<Self, Offered, Props, R, Id, Shape>, options: SimulationOptions<Shape, Model, G, E, A, N, X> = {}
): Game<
  Simulated<Shape, Props, Model, TypeOf<E>, By<A, Message.FromAuthority>, By<A, Message.FromPlayer>, IdsOf<G[number]>>,
  Settled<Exclude<Open<Self, R>, Asks<G> | Provided<TypeOf<E>, TypeOf<A>> | Later<InMatch> | Later<InTick>
    | ([N] extends [1] ? Either<Owned> : never) | ([X] extends [never] ? never : Either<ServerAuthority>)>>
> {
  return gameOf(kindOf(type), options as never) as never
}
