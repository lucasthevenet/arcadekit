import { empty, prepare, resources, settings } from "./internal/settings.js"
import * as Exit from "effect/Exit"
import type { Policy } from "./Policy.js"
import { commands, Offline } from "./internal/commands.js"
import type { Ticket } from "./Action.js"
import type * as Player from "./Player.js"
import { local } from "./internal/dispatch.js"
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import { drive } from "./internal/drive.js"
import type * as Tick from "./Tick.js"
import { Simulation } from "./Simulation.js"
import * as Scope from "effect/Scope"
import type * as Stream from "effect/Stream"
import * as Scene from "./Scene.js"
import { restore as restoreStack } from "./internal/checkpoint.js"
import { openMatch } from "./internal/match.js"
import { compose, Composition, type Inputs, type Match } from "./Composition.js"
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
  readonly seed?: number
}

type Outcome<D extends Scene.Spec> = Scene.Receipt<Scene.Actions<D>>
type For<D extends Scene.Spec, A extends Scene.Intent<D>> =
  Scene.Receipt<Extract<Scene.Actions<D>, { readonly tag: A["_tag"] }>>

export interface Session<D extends Scene.Spec, E = never> extends Source {
  readonly scene: Scene.Scene<D>
  readonly player: Player.Player<D>
  readonly send: <A extends Scene.Intent<D>>(action: A) => Effect.Effect<Ticket<For<D, A>>, Closed | InputFull>
  readonly step: (input?: Partial<Scene.Controls<D>>) => Effect.Effect<Scene.Frame<D>, Closed | PolicyBusy | TickFailed>
  readonly read: <A>(select: (state: Scene.State<D>) => A) => Effect.Effect<A, Closed>
  readonly changes: <A>(select: (state: Scene.State<D>) => A) => Stream.Stream<A, Closed>
  readonly events: Stream.Stream<Confirmed<D>, Closed | Lagged>
  /** The last committed state remains available for diagnostics after a failure. */
  readonly checkpoint: Effect.Effect<string>
  readonly awaitExit: Effect.Effect<void, E | TickFailed>
  readonly stop: Effect.Effect<void>
}

export type Handle<S extends Scene.Any> = S extends Scene.Tree
  ? Match<Scene.Members<S>, Scene.Failure<S>, Scene.LoadError<S>>
  : Session<S["spec"], Scene.Failure<S>>
type Input<S extends Scene.Any> = S extends Scene.Tree ? Inputs<Scene.Members<S>> : Partial<Scene.Controls<S["spec"]>>
type Direct<D extends Scene.Spec> = Scene.Scene<D>

function normalize<D extends Scene.Spec, E, R>(source: Direct<D> | Simulation<D, E, R>): Simulation<D, E, R> {
  if (source instanceof Simulation) return source
  return new Simulation<D, E, R>(source, [], ...([] as unknown as Scene.InitialArgs<D>))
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
  game: T & Scene.Runnable<T>, props: Scene.Props<NoInfer<T>["spec"]>, options?: Options
): Effect.Effect<Handle<T>, Scene.LoadError<T>, Scope.Scope | Scene.Requirements<T>>
export function open<S extends Scene.Any, I extends S, E, R, P>(
  game: Composition<S, I, E, R, P>, props: Scene.Props<I["spec"]>, options?: Options
): Effect.Effect<Match<S, E, P>, P, R | Scope.Scope>
export function open<D extends Scene.Spec, E, R>(
  game: Simulation<D, E, R>, props: Scene.Props<D>, options?: Options
): Effect.Effect<Session<D, E>, never, R | Scope.Scope>
export function open<S extends Scene.Any, I extends S, D extends Scene.Spec, E, R, P>(
  game: Composition<S, I, E, R, P> | Simulation<D, E, R> | Direct<D>,
  props: Scene.Props<I["spec"]> | Scene.Props<D>,
  options: Options = {}
): unknown {
  if (!(game instanceof Composition || game instanceof Simulation) && Scene.isTree(game)) game = compose(game) as unknown as Composition<S, I, E, R, P>
  return game instanceof Composition
    ? openMatch(game, { props: props as Scene.Props<I["spec"]>, seed: options.seed ?? 0 }, options)
    : openScene(normalize(game), { props: props as Scene.Props<D> }, options)
}

/** Start a fresh scoped runtime from committed simulation data, without re-running init or replaying effects. */
export function restore<T extends Scene.Any>(
  game: T & Scene.Runnable<T>, checkpoint: string, options?: RestoreOptions
): Effect.Effect<Handle<T>, InvalidCheckpoint | Scene.LoadError<T>, Scope.Scope | Scene.Requirements<T>>
export function restore<S extends Scene.Any, I extends S, E, R, P>(
  game: Composition<S, I, E, R, P>, checkpoint: string, options?: RestoreOptions
): Effect.Effect<Match<S, E, P>, InvalidCheckpoint | P, R | Scope.Scope>
export function restore<D extends Scene.Spec, E, R>(
  game: Simulation<D, E, R>, checkpoint: string, options?: RestoreOptions
): Effect.Effect<Session<D, E>, InvalidCheckpoint, R | Scope.Scope>
export function restore<S extends Scene.Any, I extends S, D extends Scene.Spec, E, R, P>(
  game: Composition<S, I, E, R, P> | Simulation<D, E, R> | Direct<D>, checkpoint: string, options: RestoreOptions = {}
): unknown {
  if (!(game instanceof Composition || game instanceof Simulation) && Scene.isTree(game)) game = compose(game) as unknown as Composition<S, I, E, R, P>
  if (game instanceof Composition) {
    return Effect.flatMap(restoreStack(game.definition, checkpoint), start => openMatch(game, start, options))
  }
  const simulation = normalize(game)
  return Effect.flatMap(simulation.scene.restore(checkpoint), state => openScene(simulation, { state }, options))
}

function openScene<D extends Scene.Spec, E, R>(
  game: Simulation<D, E, R>,
  start: { readonly props: Scene.Props<D> } | { readonly state: Scene.State<D> },
  options: Options
): Effect.Effect<Session<D, E>, unknown, unknown> {
  return Effect.gen(function*() {
    const { scene } = game
    const config = (yield* Offline) ? empty : settings(scene, { policies: game.policies, preparations: [] })
    const policies = config.policies as readonly Policy<D, E, R>[]
    const scope = yield* Scope.fork(yield* Effect.scope)
    const state = yield* Effect.gen(function*() {
      let value: Scene.State<D>
      if ("state" in start) value = start.state
      else {
        const initial = [...game.initialization] as Scene.InitialArgs<D>
        initial[0] = { ...initial[0], ...options }
        if (scene.spec.prepared && !("prepared" in initial[0]!)) {
          const prepared = yield* prepare(scene, config, start.props, 0)
          Object.assign(initial[0]!, { prepared })
        }
        value = scene.initial(start.props, ...initial)
      }
      yield* resources(scene, config, value, 0)
      return value
    }).pipe(Scope.provide(scope), Effect.onError(cause => Scope.close(scope, Exit.failCause(cause))))
    const bind = local(scene)
    const input = inbox<Scene.Dispatch<D>, Outcome<D>>(capacity(options.inputCapacity ?? 256))
    const owner = yield* commands(scene, action => input.deliver(action as Scene.Intent<D>))
    const confirmed = yield* confirmation(scene, policies, state, options, () => {
      owner.detach()
      input.close()
    }, Effect.ensuring(owner.close, Scope.close(scope, Exit.void)))
    yield* owner.commit(state)
    const { match, observers, commits } = confirmed

    function send<A extends Scene.Intent<D>>(action: A, playerOnly = false) {
      return Effect.suspend<Ticket<For<D, A>>, Closed | InputFull, never>(() => {
        if (match.closed) return Effect.fail(new Closed())
        // A committed frame has exactly one receipt per intent, in enqueue order.
        return input.enqueue(bind(action, playerOnly)) as Effect.Effect<Ticket<For<D, A>>, InputFull>
      })
    }

    const step: Session<D, E>["step"] = (controls = {}) =>
      Effect.suspend<Scene.Frame<D>, Closed | PolicyBusy | TickFailed, never>(() => {
        if (match.closed) return Effect.fail(new Closed())
        if (match.busy) return Effect.fail(new PolicyBusy())
        let frame: Scene.Frame<D>
        try {
          const batch = { actions: input.actions, input: controls }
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

    return {
      scene,
      player: { slot: 0, send: action => send(action, true) },
      send: action => send(action),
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

/** Run a scene or composition at its fixed rate until stopped, failed or released by its scope. */
export function start<T extends Scene.Any, F = never, A = never>(
  game: T & Scene.Runnable<T>, props: Scene.Props<NoInfer<T>["spec"]>, options?: StartOptions<Input<T>, F, A>
): Effect.Effect<Managed<Handle<T>, F>, Scene.LoadError<T>, Scope.Scope | Scene.Requirements<T> | A>
export function start<S extends Scene.Any, I extends S, E, R, P, F = never, A = never>(
  game: Composition<S, I, E, R, P>, props: Scene.Props<I["spec"]>, options?: StartOptions<Inputs<S>, F, A>
): Effect.Effect<Managed<Match<S, E, P>, F>, P, Scope.Scope | R | A>
export function start<D extends Scene.Spec, E, R, F = never, A = never>(
  game: Simulation<D, E, R>, props: Scene.Props<D>, options?: StartOptions<Partial<Scene.Controls<D>>, F, A>
): Effect.Effect<Managed<Session<D, E>, F>, never, Scope.Scope | R | A>
export function start<S extends Scene.Any, I extends S, D extends Scene.Spec, E, R, P, F, A>(
  game: Composition<S, I, E, R, P> | Simulation<D, E, R> | Direct<D>,
  props: Scene.Props<I["spec"]> | Scene.Props<D>,
  options: StartOptions<Inputs<S> | Partial<Scene.Controls<D>>, F, A> = {}
): unknown {
  if (!(game instanceof Composition || game instanceof Simulation) && Scene.isTree(game)) game = compose(game) as unknown as Composition<S, I, E, R, P>
  if (game instanceof Composition) {
    return Effect.flatMap(open(game, props as Scene.Props<I["spec"]>, options), session =>
      manage(session, game.definition.initial.spec.clock, options as StartOptions<Inputs<S>, F, A>))
  }
  const simulation = normalize(game)
  return Effect.flatMap(open(simulation, props as Scene.Props<D>, options), session =>
    manage(session, simulation.scene.spec.clock, options as StartOptions<Partial<Scene.Controls<D>>, F, A>))
}

function manage<I, E, F, R, H extends Lifetime>(session: H & {
  readonly step: (controls?: I) => Effect.Effect<unknown, Closed | PolicyBusy | TickFailed>
  readonly awaitExit: Effect.Effect<void, E>
}, clock: Tick.Fixed, options: StartOptions<I, F, R>) {
  return Effect.gen(function*() {
    const { step, ...handle } = session
    let pending: I | undefined
    const advance = Effect.gen(function*() {
      if (pending === undefined && options.input) pending = yield* options.input
      const result = yield* Effect.result(step(pending))
      if (result._tag === "Failure") {
        if (result.failure instanceof PolicyBusy) return false
        if (result.failure instanceof Closed) return yield* Effect.never // awaitExit carries the reason
        return yield* Effect.fail(result.failure)
      }
      pending = undefined
      return true
    })
    const loop = yield* Effect.forkScoped(
      Effect.raceFirst(session.awaitExit, drive(clock, options, advance)).pipe(Effect.ensuring(session.stop))
    )
    const stop = Effect.andThen(session.stop, Effect.asVoid(Fiber.await(loop)))
    yield* Effect.addFinalizer(() => stop)
    return { ...handle, stop, awaitExit: Fiber.join(loop) }
  })
}
