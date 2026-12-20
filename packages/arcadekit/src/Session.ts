import { empty, prepare, resources, settings } from "./internal/settings.js"
import * as Exit from "effect/Exit"
import type { Policy } from "./Policy.js"
import { commands, Offline } from "./internal/commands.js"
import type { Ticket } from "./Message.js"
import type * as Player from "./Player.js"
import { local } from "./internal/dispatch.js"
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
    const bind = local(scene)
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
