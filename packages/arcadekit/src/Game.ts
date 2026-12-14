import * as Effect from "effect/Effect"
import * as Pipeable from "effect/Pipeable"
import type * as Scope from "effect/Scope"
import type * as Stream from "effect/Stream"
import type * as Policy from "./Policy.js"
import type * as Scene from "./Scene.js"
import { restore as restoreStack } from "./internal/checkpoint.js"
import { openMatch } from "./internal/match.js"
import { Composition, type Match } from "./Composition.js"
import { capacity, inbox, runtime } from "./internal/runtime.js"
import { Closed, InputFull, InvalidCheckpoint, Lagged, PolicyBusy, TickFailed } from "./internal/errors.js"
import { observations, type Confirmed } from "./internal/observations.js"
import { trace, Trace, type Source } from "./internal/trace.js"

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

export interface Ticket<A> {
  readonly awaitConfirmed: Effect.Effect<A, Closed>
}

export interface Session<D extends Scene.Spec, E = never> extends Source {
  readonly scene: Scene.Scene<D>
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

/** Open a locally authoritative session. The caller drives ticks and owns the scope. */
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
    let state = "state" in start ? start.state : scene.initial(start.props, ...initial)
    const input = inbox<Scene.Intent<D>, Outcome<D>>(capacity(options.inputCapacity ?? 256))
    const observers = observations<Scene.State<D>, Confirmed<D>>(() => state, capacity(options.eventCapacity ?? 256))
    const match = yield* runtime<E, R>(options.policyCapacity ?? 64, () => {
      observers.close()
      input.close()
    })
    const tags = new Set(policies.map(p => p.tag))
    const commits = trace(() => scene.checkpoint(state), () => {
      const saved = state
      const current = { id: 0, scene, name: scene.spec.name, status: "active" as const, state: saved }
      return {
        name: scene.spec.name, tick: saved.tick, current, scenes: [current], pending: undefined,
        checkpoint: () => scene.checkpoint(saved)
      }
    })

    function send<A extends Scene.Intent<D>>(action: A) {
      return Effect.suspend<Ticket<For<D, A>>, Closed | InputFull, never>(() => {
        if (match.closed) return Effect.fail(new Closed())
        // A committed frame has exactly one receipt per intent, in enqueue order.
        return input.enqueue(action) as Effect.Effect<Ticket<For<D, A>>, InputFull>
      })
    }

    const step: Session<D, E>["step"] = (controls = {}) =>
      Effect.suspend<Scene.Frame<D>, Closed | PolicyBusy | TickFailed, never>(() => {
        if (match.closed) return Effect.fail(new Closed())
        if (match.busy) return Effect.fail(new PolicyBusy())
        let frame: Scene.Frame<D>
        try {
          frame = scene.step(state, { actions: input.actions, input: controls })
        } catch (cause) {
          return match.fail(state.tick + 1, cause)
        }
        state = frame.state
        if (commits.active) commits.publish({ tick: state.tick, frames: [{ slot: { scene, id: 0, state }, frame }] })
        observers.publish(state, () => frame.events.map((event, index) => Object.freeze({ tick: state.tick, index, event })))
        if (frame.events.some(event => tags.has(event._tag))) {
          match.offer(Effect.gen(function*() {
            for (const [index, event] of frame.events.entries()) {
              const confirmation = Object.freeze({ instance: 0, tick: frame.state.tick, index })
              for (const policy of policies) {
                if (policy.tag === event._tag) yield* policy.run(frame.state, event, confirmation)
              }
            }
          }))
        }
        input.commit(frame.receipts)
        return Effect.succeed(frame)
      })

    return {
      scene,
      send,
      step,
      changes: observers.changes,
      events: observers.events,
      read: <A>(select: (state: Scene.State<D>) => A) =>
        Effect.suspend(() => match.closed ? Effect.fail(new Closed()) : Effect.succeed(select(state))),
      [Trace]: commits,
      checkpoint: Effect.sync(commits.checkpoint),
      awaitExit: match.awaitExit,
      stop: match.stop
    }
  })
}
