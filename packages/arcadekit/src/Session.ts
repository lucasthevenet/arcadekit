import * as Context from "effect/Context"
import type { Connection, Failure } from "./transport/connection.js"
import { empty, prepare, resources, settings } from "./internal/settings.js"
import * as Exit from "effect/Exit"
import type { Policy } from "./Policy.js"
import { commands, Offline } from "./internal/commands.js"
import type { Ticket } from "./Message.js"
import type * as Player from "./Player.js"
import { local as bindPlayer } from "./internal/dispatch.js"
import { reads, type Address, type Reads, type ShapeIn } from "./internal/kernel/reading.js"
import type { State } from "./internal/kernel/records.js"
import * as Kernel from "./internal/kernel/session.js"
import type { Command, Received, Shown } from "./replication/model.js"
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import { drive } from "./internal/drive.js"
import type * as Tick from "./Tick.js"
import * as Scope from "effect/Scope"
import type * as Stream from "effect/Stream"
import * as Scene from "./Scene.js"
import { openMatch } from "./internal/match.js"
import type { Inputs, Match, MatchFrame, Snapshot } from "./Composition.js"
import { capacity, inbox } from "./internal/runtime.js"
import { confirmation } from "./internal/confirmation.js"
import { Closed, InputFull, InvalidCheckpoint, Lagged, PolicyBusy, TickFailed } from "./internal/errors.js"
import type { Confirmed } from "./internal/observations.js"
import { measured, Trace, type Source } from "./internal/trace.js"

export { TickFailed, Closed, InputFull, InvalidCheckpoint, Lagged, PolicyBusy, type Confirmed }
export {
  Inactive, TransitionFailed, type Inputs, type Instance, type Match, type MatchEvent,
  type MatchFrame, type Snapshot
} from "./Composition.js"

export interface RestoreOptions {
  readonly inputCapacity?: number
  readonly policyCapacity?: number
  readonly eventCapacity?: number
}

export interface Options extends RestoreOptions {
  readonly players?: number
  readonly seed?: number
}

type Outcome<D extends Scene.Spec> = Scene.Receipt<Scene.Messages<D>>
type For<D extends Scene.Spec, A extends Scene.Intent<D>> =
  Scene.Receipt<Extract<Scene.Messages<D>, { readonly tag: A["_tag"] }>>

export interface Session<D extends Scene.Spec, E = never> extends Source {
  readonly scene: Scene.Scene<D>
  readonly players: readonly Player.Player<D>[]
  readonly player: Player.Player<D>
  readonly send: <A extends Scene.Intent<D>>(message: A) => Effect.Effect<Ticket<For<D, A>>, Closed | InputFull>
  readonly step: (input?: Partial<Scene.Controls<D>> | Scene.Batch<D>["players"]) => Effect.Effect<Scene.Frame<D>, Closed | PolicyBusy | TickFailed>
  readonly read: <A>(select: (state: Scene.State<D>) => A) => Effect.Effect<A, Closed>
  readonly changes: <A>(select: (state: Scene.State<D>) => A) => Stream.Stream<A, Closed>
  readonly events: Stream.Stream<Confirmed<D>, Closed | Lagged>
  /** The last committed state remains available for diagnostics after a failure. */
  readonly checkpoint: Effect.Effect<string>
  readonly awaitExit: Effect.Effect<void, E | TickFailed>
  readonly stop: Effect.Effect<void>
}

type RootInput<S extends Scene.Any> = Partial<Scene.Controls<S["spec"]>> | Scene.Batch<S["spec"]>["players"]
type Input<S extends Scene.Any> = S extends Scene.WithChildren ? Inputs<Scene.Members<S>> | RootInput<S> : RootInput<S>

type Composed<S extends Scene.Any, E, P, M extends Scene.Any = Scene.Members<S>> =
  Pick<Session<S["spec"], E>, "scene" | "players" | "player" | "send"> & {
    readonly read: <A>(select: (state: Scene.State<S["spec"]> & Snapshot<M, P>) => A) => Effect.Effect<A, Closed>
    readonly changes: <A>(select: (state: Scene.State<S["spec"]> & Snapshot<M, P>) => A) => Stream.Stream<A, Closed>
    readonly step: (input?: Input<S>) =>
      Effect.Effect<Scene.Frame<S["spec"]> & MatchFrame<M, P>, Closed | PolicyBusy | TickFailed>
  } & Match<M, E, P>

export type Handle<S extends Scene.Any, E = Scene.Failure<S>, P = Scene.LoadError<S>> = S extends Scene.WithChildren
  ? Composed<S, E, P> : Session<S["spec"], E>

// A root keeps the same player, send, step and read API when it gains children.
// The session additionally supports addressing a specific instance and reading its frame.
function composed<D extends Scene.Spec>(
  scene: Scene.Scene<D>, source: { readonly props: Scene.Props<D> } | { readonly checkpoint: string }, options: Options
) {
  return Effect.gen(function*() {
    const match = yield* openMatch<Scene.Any, Scene.Scene<D>, unknown, unknown, unknown>(scene, source, options)
    const root = yield* match.read(s => s.scenes[0]!).pipe(Effect.orDie)
    const players = root.state.players.map(({ slot }) => match.player(scene, { instance: root.id, slot }))
    const player = Object.assign(match.player, players[0])
    players[0] = player
    return {
      ...match, scene, player, players: Object.freeze(players),
      send: (target: Scene.Any | Scene.Intent<D>, message?: never, address?: { instance: number }) =>
        message === undefined
          ? match.send(scene, target as never, { instance: root.id })
          : match.send(target as Scene.Any, message, address),
      step: (input?: Input<Scene.Any>) => {
        const controls = scene.spec.input?.controls
        const direct = Array.isArray(input) || (controls && Object.keys(input ?? {}).some(key => Object.hasOwn(controls, key)))
        return match.step((direct ? { [scene.spec.name]: input } : input) as Inputs<Scene.Any>).pipe(
          Effect.map(frame => Object.freeze({ ...frame.frames.at(-1)!.frame, ...frame }))
        )
      }
    }
  })
}

/**
 * Start a locally authoritative session or a composed match. The caller advances it with `step`. Closing the Effect scope stops the session and releases its resources.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Session, Scene, Tick } from "arcadekit"
 *
 * const Counter = Scene.define({
 *   name: "Counter", clock: Tick.fixed(60), model: Schema.Int
 * }).logic({ init: () => 0, step: $ => $.set($.model + 1) })
 *
 * export const first = Effect.scoped(Effect.gen(function*() {
 *   const session = yield* Session.open(Counter, {})
 *   return (yield* session.step()).state.model
 * }))
 * ```
 *
 * @category Lifecycle
 * @since 1.0.0-alpha.0
 */
export function open<T extends Scene.Any>(
  scene: T & Scene.Runnable<T>, props: Scene.Props<NoInfer<T>["spec"]>, options?: Options
): Effect.Effect<Handle<T>, Scene.LoadError<T>, Scope.Scope | Scene.Requirements<T>>
export function open<D extends Scene.Spec>(scene: Scene.Scene<D>, props: Scene.Props<D>, options: Options = {}): unknown {
  return Scene.hasChildren(scene)
    ? composed(scene, { props }, options)
    : openScene(scene, { props }, options)
}

/** Start a fresh scoped runtime from committed simulation data, without re-running init or replaying effects. */
export function restore<T extends Scene.Any>(
  scene: T & Scene.Runnable<T>, checkpoint: string, options?: RestoreOptions
): Effect.Effect<Handle<T>, InvalidCheckpoint | Scene.LoadError<T>, Scope.Scope | Scene.Requirements<T>>
export function restore<D extends Scene.Spec>(scene: Scene.Scene<D>, checkpoint: string, options: RestoreOptions = {}): unknown {
  if (Scene.hasChildren(scene)) return composed(scene, { checkpoint }, options)
  return Effect.flatMap(scene.restore(checkpoint), state => openScene(scene, { state }, options))
}

function openScene<D extends Scene.Spec, E, R>(
  scene: Scene.Scene<D>,
  start: { readonly props: Scene.Props<D> } | { readonly state: Scene.State<D> },
  options: Options
): Effect.Effect<Session<D, E>, unknown, unknown> {
  return Effect.gen(function*() {
    const config = (yield* Offline) ? empty : settings(scene)
    const policies = config.policies as readonly Policy<D, E, R>[]
    const scope = yield* Scope.fork(yield* Effect.scope)
    const state = yield* Effect.gen(function*() {
      let value: Scene.State<D>
      if ("state" in start) value = start.state
      else {
        const initial = [scene.spec.prepared
          ? { ...options, prepared: yield* prepare(scene, config, start.props, 0) }
          : options] as Scene.InitialArgs<D>
        value = scene.initial(start.props, ...initial)
      }
      yield* resources(scene, config, value, 0)
      return value
    }).pipe(Scope.provide(scope), Effect.onError(cause => Scope.close(scope, Exit.failCause(cause))))
    const bind = bindPlayer(scene)
    const input = inbox<Scene.Dispatch<D>, Outcome<D>>(capacity(options.inputCapacity ?? 256))
    const owner = yield* commands(scene, message => input.deliver(message as Scene.Intent<D>))
    const confirmed = yield* confirmation(scene, policies, state, options, () => {
      owner.detach()
      input.close()
    }, Effect.ensuring(owner.close, Scope.close(scope, Exit.void)))
    yield* owner.commit(state)
    const { match, observers, commits } = confirmed

    function send<A extends Scene.Intent<D>>(message: A, playerOnly = false, slot = 0) {
      return Effect.suspend<Ticket<For<D, A>>, Closed | InputFull, never>(() => {
        if (match.closed) return Effect.fail(new Closed())
        // A committed frame has exactly one receipt per intent, in enqueue order.
        return input.enqueue(bind(message, playerOnly, slot)) as Effect.Effect<Ticket<For<D, A>>, InputFull>
      })
    }

    const step: Session<D, E>["step"] = (controls = {}) =>
      Effect.suspend<Scene.Frame<D>, Closed | PolicyBusy | TickFailed, never>(() => {
        if (match.closed) return Effect.fail(new Closed())
        if (match.busy) return Effect.fail(new PolicyBusy())
        let frame: Scene.Frame<D>
        try {
          const batch: Scene.Batch<D> = Array.isArray(controls)
            ? { messages: input.messages, players: controls }
            : { messages: input.messages, input: controls as Partial<Scene.Controls<D>> }
          frame = commits.probe ? measured(commits.probe, scene.step, confirmed.state, batch) : scene.step(confirmed.state, batch)
        } catch (cause) {
          return match.fail(confirmed.state.tick + 1, cause)
        }
        confirmed.publish(frame)
        input.commit(frame.receipts)
        return Effect.matchCauseEffect(owner.commit(frame.state, frame), {
          onFailure: cause => match.fail(frame.state.tick, cause),
          onSuccess: () => Effect.succeed(frame)
        })
      })

    const players = Object.freeze(state.players.map(({ slot }): Player.Player<D> =>
      Object.freeze<Player.Player<D>>({ slot, send: message => send(message, true, slot) })))
    return {
      scene, players, player: players[0]!,
      send: message => send(message),
      step,
      changes: observers.changes,
      events: observers.events,
      read: <A>(select: (state: Scene.State<D>) => A) =>
        Effect.suspend(() => match.closed ? Effect.fail(new Closed()) : Effect.succeed(select(confirmed.state))),
      [Trace]: commits,
      checkpoint: Effect.sync(commits.checkpoint),
      awaitExit: match.awaitExit,
      stop: match.stop
    }
  })
}

export interface StartOptions<I, F = never, R = never> extends Options, Tick.Options {
  /** Sample once per new tick. A backpressured tick retains its sample. */
  readonly input?: Effect.Effect<I, F, R>
}

interface Lifetime {
  readonly awaitExit: Effect.Effect<void, unknown>
  readonly stop: Effect.Effect<void>
}

export type Managed<H extends Lifetime, F = never> = Omit<H, "step" | "awaitExit"> & {
  readonly awaitExit: Effect.Effect<void, Effect.Error<H["awaitExit"]> | F>
}

/** Run a scene or scene tree at its fixed rate until stopped, failed or released by its scope. */
export function start<T extends Scene.Any, F = never, A = never>(
  scene: T & Scene.Runnable<T>, props: Scene.Props<NoInfer<T>["spec"]>, options?: StartOptions<Input<T>, F, A>
): Effect.Effect<Managed<Handle<T>, F>, Scene.LoadError<T>, Scope.Scope | Scene.Requirements<T> | A>
export function start<T extends Scene.Any, F, A>(
  scene: T & Scene.Runnable<T>, props: Scene.Props<T["spec"]>, options: StartOptions<Input<T>, F, A> = {}
): unknown {
  return Effect.gen(function*() {
    const session = yield* open<T>(scene, props, options)
    const { step, ...handle } = session
    // Handle<T> and Input<T> select the same branch of the scene type.
    const advanceStep = step as (input?: Input<T>) => Effect.Effect<unknown, Closed | PolicyBusy | TickFailed>
    let pending: Input<T> | undefined
    const advance = Effect.gen(function*() {
      if (pending === undefined && options.input) pending = yield* options.input
      const result = yield* Effect.result(advanceStep(pending))
      if (result._tag === "Failure") {
        if (result.failure instanceof PolicyBusy) return false
        if (result.failure instanceof Closed) return yield* Effect.never // awaitExit carries the reason
        return yield* Effect.fail(result.failure)
      }
      pending = undefined
      return true
    })
    const loop = yield* Effect.forkScoped(
      Effect.raceFirst(session.awaitExit, drive(scene.spec.clock, options, advance)).pipe(Effect.ensuring(session.stop))
    )
    const stop = Effect.andThen(session.stop, Effect.asVoid(Fiber.await(loop)))
    yield* Effect.addFinalizer(() => stop)
    return { ...handle, stop, awaitExit: Fiber.join(loop) }
  })
}

// ---------------------------------------------------------------------------------------------------------------------
// Kernel sessions. A simulation of the new kernel, behind a clock, a seed, a roster and a checkpoint of its own.
// ---------------------------------------------------------------------------------------------------------------------

export type { Plan, Child, OpenOptions } from "./internal/kernel/session.js"
export type { Reads } from "./internal/kernel/reading.js"

type Root = Scene.Shape & { readonly tier: "simulation" }

/**
 * A session a host drives itself. `model` and `world` read the predicted commit.
 *
 * @category Sessions
 * @since 1.0.0-alpha.3
 */
export interface Running<E = never, R = never> extends Omit<Kernel.Running<E, R>, "send"> {
  /** Queue a player's message for the next tick. It is dropped unless the scene accepts it from this player. */
  readonly send: {
    <C extends Scene.AnyContract>(
      player: string, scene: C, message: ShapeIn<C>["submits"] | ShapeIn<C>["authorizes"], ...key: Address<C>
    ): void
    /** The same for a host that relays messages and knows the scene only by name. */
    (player: string, scene: string, message: { readonly _tag: string }, key?: string): void
  }
}

/**
 * Read one commit of a session by contract. `session.model` reads the prediction, which is what a game draws. Use this
 * for the commit every peer agrees on.
 *
 * @example
 * ```ts
 * import { Scene, Session } from "arcadekit"
 * import { Effect, Schema } from "effect"
 *
 * const Counter = Scene.simulation({ name: "Counter", model: Schema.Struct({ ticks: Schema.Int }) })
 * const CounterLogic = Counter.logic({ init: () => ({ ticks: 0 }), step: $ => $.evolve({ ticks: n => n + 1 }) })
 *
 * const program = Effect.gen(function*() {
 *   const session = Session.run(Session.local(CounterLogic))
 *   yield* session.tick()
 *   return Session.at(session.confirmed).model(Counter)?.ticks
 * })
 * ```
 *
 * @category Sessions
 * @since 1.0.0-alpha.3
 */
export const at = (commit: State): Reads => reads(() => commit)

export interface LocalOptions {
  /** Seat n plays roster slot n. The option is live: raising it admits a player, lowering it lets one leave. */
  readonly seats?: number
  readonly seed?: number
  /** Stop the clock. Only a local session has this: nobody may stop a simulation others share. */
  readonly frozen?: boolean
  /**
   * A format 5 checkpoint to resume from instead of running `init`. The seed, the roster and the tick come from it,
   * so `seed` is ignored. A checkpoint that does not follow from this logic leaves the subtree unmounted and the
   * link `rejected`; the tree reads the reason through `h.links`.
   */
  readonly resume?: string
}

export interface OnlineOptions {
  readonly room: string
  readonly seats?: number
}

/**
 * Mount a simulation under a local scene. The session owns the clock, the seed, the roster, the player frames and
 * the checkpoint of that subtree. Removing the child or changing its key ends the session.
 *
 * @example
 * ```ts
 * import { Scene, Session } from "arcadekit"
 * import { Schema } from "effect"
 *
 * const Counter = Scene.simulation({ name: "Counter", model: Schema.Struct({ ticks: Schema.Int }) })
 * const CounterLogic = Counter.logic({ init: () => ({ ticks: 0 }), step: $ => $.evolve({ ticks: n => n + 1 }) })
 *
 * export const game = Session.local(CounterLogic, { seats: 2, seed: 7 })
 * ```
 *
 * @category Sessions
 * @since 1.0.0-alpha.3
 */
export function local<S extends Root, U, B, R>(
  logic: Scene.Logic<S, U, B, R> & Scene.Closed<R>,
  ...options: {} extends Scene.Placement<S> ? [options?: Scene.Placement<S> & LocalOptions]
    : [options: Scene.Placement<S> & LocalOptions]
): Kernel.Child<Scene.Logic<S, U, B, R>> {
  return Kernel.declare(logic as Scene.AnyLogic, "local", (options[0] ?? {}) as never) as
    Kernel.Child<Scene.Logic<S, U, B, R>>
}

/**
 * What a room gave one machine: the link it speaks on and the roster member it plays.
 *
 * @category Sessions
 * @since 1.0.0-alpha.3
 */
export interface Joined {
  /** A reliable, ordered link to whoever hosts the match. */
  readonly connection: Connection
  /** The roster member this machine plays, or `null` to watch the match without a station in it. */
  readonly member: string | null
  /** Which station of this machine plays that member. Seat 0 by default. */
  readonly seat?: number
  /** The build signature both ends must agree on, when the room knows it. */
  readonly signature?: string
  /** How many members the match holds, when the room knows before the host says. */
  readonly maxPlayers?: number
}

/**
 * Joins a room and exchanges player frames. Provided by a Layer: a WebSocket, WebRTC or a test network.
 *
 * A tree with a `Session.online` child asks for the room the child named. Until the room answers, the session's
 * subtree is not mounted and `h.links` reports it as `connecting`. A link that is lost or disagrees with its peers
 * unmounts the subtree again and leaves the reason on the link.
 *
 * @category Sessions
 * @since 1.0.0-alpha.3
 */
export class Transport extends Context.Service<Transport, {
  readonly join: (
    room: string, options: { readonly seats: number }
  ) => Effect.Effect<Joined, Failure, Scope.Scope>
}>()("arcadekit/Session/Transport") {}

/**
 * The same simulation, predicted here and corrected by rollback when remote frames arrive.
 *
 * @category Sessions
 * @since 1.0.0-alpha.3
 */
export function online<S extends Root, U, B, R>(
  logic: Scene.Logic<S, U, B, R> & Scene.Closed<R>,
  options: Scene.Placement<S> & OnlineOptions
): Kernel.Child<Scene.Logic<S, U, B, R | Transport>> {
  return Kernel.declare(logic as Scene.AnyLogic, "online", options as never) as
    Kernel.Child<Scene.Logic<S, U, B, R | Transport>>
}

export interface ReplicaOptions {
  readonly room: string
  /** Stations of this machine, as `Session.online` counts them. Zero asks the room to be shown the match only. */
  readonly seats?: number
  /**
   * How far ahead of the newest view received this peer sends its frames, so they reach the authority before it
   * confirms those ticks. Eight by default. A slower link wants more.
   */
  readonly lead?: number
  /** Tells two children of one parent apart. Changing it closes the link and asks the room again. */
  readonly key?: string | number
}

/**
 * Show a match this machine is not allowed to simulate. The authority projects its committed tree for this member
 * alone, and the node this mounts holds the newest view received, drawn by a view like any other node. The frames of
 * this machine still travel to the authority, through the same wire and the same seat a `Session.online` child uses.
 *
 * It is the one session a peer never runs: without the checkpoint, the seed and the private models of the other
 * members there is nothing here to predict from, which is exactly the point.
 *
 * @example
 * ```ts
 * import { Schema } from "effect"
 * import { Session } from "arcadekit"
 * import { Replica } from "arcadekit/replication"
 *
 * const Standings = Replica.define({ name: "Standings", version: 1, shared: Schema.Int })
 *
 * export const watching = Session.replica(Standings.scene, { room: "harbor" })
 * ```
 *
 * @category Sessions
 * @since 1.0.0-alpha.3
 */
export function replica<S, V, O, M extends readonly Command[] = readonly []>(
  scene: Received<S, V, O, M>, options: ReplicaOptions
): Kernel.Child<Scene.Logic<Shown<S, V, O, M>, readonly [], {}, Transport>> {
  return Kernel.declare(scene as Scene.AnyLogic, "replica", options) as
    Kernel.Child<Scene.Logic<Shown<S, V, O, M>, readonly [], {}, Transport>>
}

/**
 * Run a session headless. Phase 4 of `design/rendering-api/PLAN.md` opens the same session from a local scene's
 * commit, so this is the whole seam between a session and whatever hosts it.
 *
 * @category Sessions
 * @since 1.0.0-alpha.3
 */
export function run<L extends Scene.AnyLogic, E = never, R = never>(
  child: Kernel.Child<L>, options: Kernel.OpenOptions<E, R> = {}
): Running<E, R> {
  return Kernel.open<E, R>(child as Kernel.Child<Scene.AnyLogic>, options) as Running<E, R>
}
