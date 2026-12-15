import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import * as Stream from "effect/Stream"
import type * as Game from "../Game.js"
import type * as Input from "../Input.js"
import type * as Policy from "../Policy.js"
import type * as Scene from "../Scene.js"
import { confirmation } from "../internal/confirmation.js"
import { Closed, PolicyBusy, TickFailed } from "../internal/errors.js"
import { observations } from "../internal/observations.js"
import { capacity } from "../internal/runtime.js"
import { Trace, type Probe, type Source } from "../internal/trace.js"
import type { Definition, Submission } from "./definition.js"
import { Conflict, Desync, InvalidPacket, NothingToConfirm, WindowExceeded } from "./errors.js"
import { timeline, type Prediction, type State, type Update } from "./timeline.js"
import { checkMatch, protocol, same, type Authority, type Choice } from "./wire.js"

export { define, type Definition, type Rules, type Sample, type Submission } from "./definition.js"
export { Conflict, Desync, InvalidPacket, NothingToConfirm, WindowExceeded } from "./errors.js"
export type { Prediction, Rollback, State, Update } from "./timeline.js"

export interface Options {
  /** Maximum unconfirmed lead and future packet distance from the confirmed tick. Defaults to 12. */
  readonly maxPrediction?: number
  readonly eventCapacity?: number
}

export interface HostOptions extends Options {
  /** Unique to this run. Never reuse an id across restarts. */
  readonly match: string
  readonly seed?: number
  readonly policyCapacity?: number
}

export type StepError = Closed | TickFailed | WindowExceeded
export type InputError = StepError | InvalidPacket | Conflict
export type ConfirmError = Closed | PolicyBusy | InvalidPacket | NothingToConfirm
export type Error = InputError | ConfirmError | Desync

export interface Session<D extends Scene.Spec, P extends string, E = never> extends Source {
  readonly match: string
  readonly read: <A>(select: (state: State<D, P>) => A) => Effect.Effect<A, Closed>
  readonly changes: <A>(select: (state: State<D, P>) => A) => Stream.Stream<A, Closed>
  /** Confirmed facts only. Corrections never send compensating events. */
  readonly events: Stream.Stream<Game.Confirmed<D>, Closed | Game.Lagged>
  /** All final frames in tick order, including rejected actions and ticks with no facts. */
  readonly frames: Stream.Stream<Scene.Frame<D>, Closed | Game.Lagged>
  /** Committed scene checkpoint for saves. Use a host snapshot to join the network session. */
  readonly checkpoint: Effect.Effect<string>
  readonly stop: Effect.Effect<void>
  readonly awaitExit: Effect.Effect<void, E | TickFailed>
}

export interface Host<D extends Scene.Spec, P extends string, E = never> extends Session<D, P, E> {
  /** Accept an input from the player assigned to this connection. */
  readonly receive: (player: P, packet: string) => Effect.Effect<Update, InputError>
  /** Advance one tick, predicting missing players. */
  readonly step: () => Effect.Effect<Prediction<D, P>, StepError>
  /** Commit the oldest prediction and return the frame to broadcast to every client. */
  readonly confirm: () => Effect.Effect<string, ConfirmError>
  /** Join or reconnect from the latest confirmation, including the last controls for each player. */
  readonly snapshot: Effect.Effect<string, Closed | InvalidPacket>
  /** Wait until all inputs already accepted for this player have been confirmed. */
  readonly awaitInputs: (player: P) => Effect.Effect<void, Closed>
}

export interface Spectator<D extends Scene.Spec, P extends string> extends Session<D, P> {
  /** Accept an authority frame. Later frames wait for gaps to be filled. */
  readonly receive: (packet: string) => Effect.Effect<Update, InputError | Desync>
}

export interface Client<D extends Scene.Spec, P extends string, L extends Input.Layout, C> extends Spectator<D, P> {
  readonly player: P
  readonly step: (data?: Submission<L, C>) =>
    Effect.Effect<Prediction<D, P> & { readonly packet: string }, StepError | InvalidPacket>
}

const invalid = (cause: unknown) => new InvalidPacket({ cause })
const clientStepError = (cause: unknown) => cause instanceof WindowExceeded || cause instanceof TickFailed ? cause : invalid(cause)
const inputError = (cause: unknown) => cause instanceof Conflict ? cause : clientStepError(cause)
const confirmError = (cause: unknown) =>
  cause instanceof PolicyBusy || cause instanceof NothingToConfirm ? cause : invalid(cause)

function start<D extends Scene.Spec, P extends string, L extends Input.Layout, C, E, R, E0 = never, R0 = never>(
  rules: Definition<D, P, L, C, E, R>, wire: ReturnType<typeof protocol<D, P, L, C, E, R>>,
  initial: Scene.State<D>, previous: readonly Choice<L, C>[], match: string,
  policies: readonly Policy.Policy<D, E0, R0>[], options: Options, clear: () => void
) {
  return Effect.gen(function*() {
    const history = timeline(
      rules, wire, initial, previous, capacity(options.maxPrediction ?? 12), (): Probe | undefined => commits.probe
    )
    type Item = { tick: number; index: number; frame: Scene.Frame<D> }
    const views = observations<State<D, P>, Item>(history.state, capacity(options.eventCapacity ?? 256))
    const { match: runtime, observers, commits, publish } = yield* confirmation(
      rules.game.scene, policies, initial, options, () => {
        history.clear()
        views.close()
        clear()
      }
    )
    commits.network.prediction = history.prediction
    const session: Session<D, P, E0> = {
      match,
      [Trace]: commits,
      events: observers.events,
      frames: Stream.map(views.events, item => item.frame),
      changes: views.changes,
      read: select => Effect.suspend(() => runtime.closed ? Effect.fail(new Closed()) : Effect.succeed(select(history.state()))),
      checkpoint: Effect.sync(commits.checkpoint),
      stop: runtime.stop,
      awaitExit: runtime.awaitExit
    }
    // No yields between validation, resimulation and publication, even with concurrent transport fibers.
    function operation<A, F>(run: () => A, failure: (cause: unknown) => F): Effect.Effect<A, Closed | F> {
      return Effect.try({
        try: () => {
          if (runtime.closed) throw new Closed()
          return run()
        },
        catch: cause => cause instanceof Closed ? cause : failure(cause)
      })
    }
    return {
      session, history, publish, operation,
      refresh: (frames: readonly Scene.Frame<D>[] = []) => views.publish(history.state(), () =>
        frames.map(frame => ({ tick: frame.state.tick, index: 0, frame }))),
      get busy() { return runtime.busy },
      get closed() { return runtime.closed }
    }
  })
}

/** Open the authority. Prediction and confirmation are separate so the host controls its latency budget. */
export function host<D extends Scene.Spec, P extends string, L extends Input.Layout, C, E, R>(
  rules: Definition<D, P, L, C, E, R>, props: Scene.Props<NoInfer<D>>, options: HostOptions
): Effect.Effect<Host<D, P, E>, InvalidPacket | TickFailed, Scope.Scope | R> {
  return Effect.gen(function*() {
    const { match, seed } = options
    const { scene, initialization, policies } = rules.game
    const wire = protocol(rules)
    yield* Effect.try({ try: () => checkMatch(match), catch: invalid })
    const initial = yield* Effect.try({
      try: () => {
        const args = [...initialization] as Scene.InitialArgs<D>
        if (seed !== undefined) args[0] = { ...args[0], seed }
        return scene.initial(props, ...args)
      },
      catch: cause => new TickFailed({ tick: 0, cause })
    })
    const queued = new Map<number, Map<P, Choice<L, C>>>()
    const live = yield* start(rules, wire, initial, wire.neutral(), match, policies, options, () => queued.clear())
    const { session, history, operation, publish, refresh } = live

    return {
      ...session,
      awaitInputs: (player: P) => Effect.suspend(() => {
        let through = history.pendingThrough(player)
        for (const [tick, batch] of queued) if (tick > through && batch.has(player)) through = tick
        if (live.closed) return Effect.fail(new Closed())
        if (through === history.base.state.tick) return Effect.void
        return session.changes(s => s.confirmed.tick).pipe(
          Stream.filter(tick => tick >= through), Stream.runHead,
          Effect.flatMap(result => result._tag === "None" ? Effect.fail(new Closed()) : Effect.void)
        )
      }),
      receive: (player: P, packet: string) => operation(() => {
        const { tick, choice } = wire.receiveInput(match, player, packet)
        if (tick <= history.base.state.tick) return history.update("Stale")
        history.check(tick)
        if (tick < history.next()) {
          const update = history.correct(tick, player, choice)
          if (update._tag === "Applied") refresh()
          return update
        }
        const batch = queued.get(tick) ?? new Map<P, Choice<L, C>>()
        const previous = batch.get(player)
        if (previous) {
          if (!same(previous, choice)) throw new Conflict({ tick, player })
          return history.update("Duplicate")
        }
        queued.set(tick, batch.set(player, choice))
        return history.update("Buffered")
      }, inputError),
      step: () => operation(() => {
        const tick = history.next()
        const result = history.append(queued.get(tick) ?? new Map())
        queued.delete(tick)
        refresh()
        return result
      }, cause => {
        if (cause instanceof WindowExceeded || cause instanceof TickFailed) return cause
        throw cause
      }),
      confirm: () => operation(() => {
        if (live.busy) throw new PolicyBusy()
        const { packet, frame } = history.confirm(match)
        publish(frame)
        refresh([frame])
        return packet
      }, confirmError),
      snapshot: Effect.try({
        try: () => {
          if (live.closed) throw new Closed()
          const { state, choices } = history.base
          return wire.snapshot(match, scene.checkpoint(state), choices)
        },
        catch: cause => cause instanceof Closed ? cause : invalid(cause)
      })
    }
  })
}

/** Join a trusted host snapshot. Client simulation never acquires or runs authority policies. */
export function client<D extends Scene.Spec, P extends string, L extends Input.Layout, C, E, R>(
  rules: Definition<D, P, L, C, E, R>, player: NoInfer<P>, snapshot: string, options: Options = {}
): Effect.Effect<Client<D, P, L, C>, InvalidPacket | Game.InvalidCheckpoint, Scope.Scope> {
  return Effect.gen(function*() {
    const wire = protocol(rules)
    const { match, checkpoint, previous } = yield* Effect.try({ try: () => wire.join(player, snapshot), catch: invalid })
    const initial = yield* rules.game.scene.restore(checkpoint)
    const buffered = new Map<number, Authority<L, C>>()
    const { session, history, operation, publish, refresh } = yield* start(
      rules, wire, initial, previous, match, [], options, () => buffered.clear()
    )
    return {
      ...session, player,
      step: (data: Submission<L, C> = {}) => operation(() => {
        const tick = history.next()
        history.check(tick)
        const { packet, choice } = wire.submit(match, player, tick, data)
        const prediction = history.append(new Map([[player, choice]]))
        refresh()
        return Object.freeze({ ...prediction, packet })
      }, clientStepError),
      receive: (packet: string) => operation(() => {
        const frame = wire.receiveFrame(match, packet)
        const { tick } = frame
        const first = history.base.state.tick + 1
        if (tick < first) return history.update("Stale")
        history.check(tick)
        if (tick > first) {
          const old = buffered.get(tick)
          if (old) {
            if (old.hash !== frame.hash || !old.players.every((c, i) => same(c, frame.players[i]!))) {
              throw new Conflict({ tick })
            }
            return history.update("Duplicate")
          }
          buffered.set(tick, frame)
          return history.update("Buffered")
        }
        const run = [frame]
        for (let i = first + 1; buffered.has(i); i++) run.push(buffered.get(i)!)
        let staged: ReturnType<typeof history.reconcile>
        try {
          staged = history.reconcile(run)
        } catch (cause) {
          // A bad future packet must not poison the gap forever. The sender can retransmit the run.
          for (const item of run) buffered.delete(item.tick)
          throw cause
        }
        for (const item of staged.confirmed) {
          buffered.delete(item.state.tick)
          publish(item)
        }
        refresh(staged.confirmed)
        return staged.result
      }, cause => cause instanceof Desync ? cause : inputError(cause))
    }
  })
}

/** Follow confirmed frames without a local input channel or a prediction driver. */
export function spectator<D extends Scene.Spec, P extends string, L extends Input.Layout, C, E, R>(
  rules: Definition<D, P, L, C, E, R>, snapshot: string, options: Options = {}
): Effect.Effect<Spectator<D, P>, InvalidPacket | Game.InvalidCheckpoint, Scope.Scope> {
  // The local player is only used when predicting inputs. Drop that capability entirely.
  return Effect.map(client(rules, rules.players[0]!, snapshot, options), ({ player: _, step: __, ...viewer }) => viewer)
}
