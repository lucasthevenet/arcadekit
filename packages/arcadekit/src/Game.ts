import type { Ticket } from "./Action.js"
import type * as Player from "./Player.js"
import { local } from "./internal/dispatch.js"
import * as Effect from "effect/Effect"
import * as Pipeable from "effect/Pipeable"
import type * as Scope from "effect/Scope"
import type * as Stream from "effect/Stream"
import type * as Policy from "./Policy.js"
import type * as Scene from "./Scene.js"
import { restore as restoreStack } from "./internal/checkpoint.js"
import { openMatch } from "./internal/match.js"
import { Composition, type Match } from "./Composition.js"
import { capacity, inbox } from "./internal/runtime.js"
import { confirmation } from "./internal/confirmation.js"
import { Closed, InputFull, InvalidCheckpoint, Lagged, PolicyBusy, TickFailed } from "./internal/errors.js"
import type { Confirmed } from "./internal/observations.js"
import { measured, Trace, type Source } from "./internal/trace.js"

export { Closed, InputFull, InvalidCheckpoint, Lagged, PolicyBusy, TickFailed, type Confirmed }
export * from "./Composition.js"

export class Game<D extends Scene.Spec, E = never, R = never> extends Pipeable.Class {
  readonly initialization: Scene.InitialArgs<D>
  constructor(
    readonly scene: Scene.Scene<D>,
    readonly policies: readonly Policy.Policy<D, E, R>[],
    ...options: Scene.InitialArgs<D>
  ) {
    super()
    this.initialization = options
  }
}

/**
 * Turn a scene into a game definition for a single simulation. Install policies on this definition before opening a session.
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function fromScene<D extends Scene.Spec>(scene: Scene.Scene<D>, ...options: Scene.InitialArgs<D>): Game<D> {
  return new Game(scene, [], ...options)
}

type Installed<G, E, R> =
  G extends Game<infer D, infer E0, infer R0> ? Game<D, E0 | E, R0 | R> :
  G extends Composition<infer S, infer I, infer E0, infer R0, infer P> ? Composition<S, I, E0 | E, R0 | R, P> :
  never

export function withPolicy<D extends Scene.Spec, E, R>(policy: Policy.Policy<D, E, R>) {
  return <G extends Game<D, unknown, unknown> | Composition<Scene.Any, Scene.Any, unknown, unknown, unknown>>(
    game: G & (G extends { readonly definition: { readonly scenes: readonly (infer S)[] } }
      ? Scene.Scene<D> extends S ? unknown : never : unknown)
  ): Installed<G, E, R> => {
    if (game instanceof Composition) {
      return new Composition(game.definition, [...game.policies, policy], game.preparations) as Installed<G, E, R>
    }
    if (game.scene !== policy.scene) throw new TypeError("Policy belongs to a different scene")
    return new Game(game.scene, [...game.policies, policy], ...game.initialization) as Installed<G, E, R>
  }
}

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

/**
 * Start a locally authoritative session or a composed match. The caller advances it with `step`. Closing the Effect scope stops the session and releases its resources.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Game, Scene, Tick } from "arcadekit"
 *
 * const Counter = Scene.define({
 *   name: "Counter", clock: Tick.fixed(60), model: Schema.Int
 * }).logic({ init: () => 0, step: $ => $.set($.model + 1) })
 *
 * export const first = Effect.scoped(Effect.gen(function*() {
 *   const session = yield* Game.open(Game.fromScene(Counter), {})
 *   return (yield* session.step()).state.model
 * }))
 * ```
 *
 * @category Lifecycle
 * @since 1.0.0-alpha.0
 */
export function open<S extends Scene.Any, I extends S, E, R, P>(
  game: Composition<S, I, E, R, P>, props: Scene.Props<I["spec"]>, options?: Options
): Effect.Effect<Match<S, E, P>, P, R | Scope.Scope>
export function open<D extends Scene.Spec, E, R>(
  game: Game<D, E, R>, props: Scene.Props<D>, options?: Options
): Effect.Effect<Session<D, E>, never, R | Scope.Scope>
export function open<S extends Scene.Any, I extends S, D extends Scene.Spec, E, R, P>(
  game: Composition<S, I, E, R, P> | Game<D, E, R>,
  props: Scene.Props<I["spec"]> | Scene.Props<D>,
  options: Options = {}
) {
  return game instanceof Composition
    ? openMatch(game, { props: props as Scene.Props<I["spec"]>, seed: options.seed ?? 0 }, options)
    : openScene(game, { props: props as Scene.Props<D> }, options)
}

/** Start a fresh scoped runtime from committed simulation data, without re-running init or replaying effects. */
export function restore<S extends Scene.Any, I extends S, E, R, P>(
  game: Composition<S, I, E, R, P>, checkpoint: string, options?: RestoreOptions
): Effect.Effect<Match<S, E, P>, InvalidCheckpoint | P, R | Scope.Scope>
export function restore<D extends Scene.Spec, E, R>(
  game: Game<D, E, R>, checkpoint: string, options?: RestoreOptions
): Effect.Effect<Session<D, E>, InvalidCheckpoint, R | Scope.Scope>
export function restore<S extends Scene.Any, I extends S, D extends Scene.Spec, E, R, P>(
  game: Composition<S, I, E, R, P> | Game<D, E, R>, checkpoint: string, options: RestoreOptions = {}
) {
  return game instanceof Composition
    ? Effect.flatMap(restoreStack(game.definition, checkpoint), start => openMatch(game, start, options))
    : Effect.flatMap(game.scene.restore(checkpoint), state => openScene(game, { state }, options))
}

function openScene<D extends Scene.Spec, E, R>(
  game: Game<D, E, R>,
  start: { readonly props: Scene.Props<D> } | { readonly state: Scene.State<D> },
  options: Options
): Effect.Effect<Session<D, E>, never, R | Scope.Scope> {
  return Effect.gen(function*() {
    const { scene, policies } = game
    const initial = [...game.initialization] as Scene.InitialArgs<D>
    initial[0] = { ...initial[0], ...options }
    const state = "state" in start ? start.state : scene.initial(start.props, ...initial)
    const bind = local(scene)
    const input = inbox<Scene.Dispatch<D>, Outcome<D>>(capacity(options.inputCapacity ?? 256))
    const confirmed = yield* confirmation(scene, policies, state, options, input.close)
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
        return Effect.succeed(frame)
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
