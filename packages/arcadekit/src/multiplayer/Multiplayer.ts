import { sameScene, settings } from "../internal/settings.js"
import type * as Message from "../Message.js"
import type * as Player from "../Player.js"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import * as Stream from "effect/Stream"
import type * as Runtime from "../Session.js"
import type * as Input from "../Input.js"
import type * as Policy from "../Policy.js"
import type * as Scene from "../Scene.js"
import { authority } from "./commit.js"
import * as Semaphore from "effect/Semaphore"
import { confirmation } from "../internal/confirmation.js"
import { Closed, InputFull, PolicyBusy, TickFailed } from "../internal/errors.js"
import { observations } from "../internal/observations.js"
import { capacity } from "../internal/runtime.js"
import { rosterSource, sameRoster } from "../internal/roster.js"
import { Trace, type Probe, type Source } from "../internal/trace.js"
import type { Bound } from "./definition.js"
import { Conflict, Desync, Expired, InvalidPacket, NothingToConfirm, WindowExceeded } from "./errors.js"
import { lead } from "./lead.js"
import { timeline, type Prediction, type State, type Update } from "./timeline.js"
import { checkMatch, protocol, same, sameCommand, type Authority, type Choice, type Command, type Queued } from "./wire.js"

export { bind, define, define as rollback, type Bound, type Definition, type Rules, type Protocol } from "./definition.js"
export { Conflict, Desync, Expired, InvalidPacket, NothingToConfirm, WindowExceeded } from "./errors.js"
export type { Prediction, Rollback, State, Update } from "./timeline.js"
/**
 * Wire version 8 and the rollback of a kernel session, beside the version 7 host and client above. A peer tells the
 * two apart by the `version` field of every packet. Phase 6 of `design/rendering-api/PLAN.md` deletes version 7.
 */
export {
  protocol as sessionProtocol, type Commit, type ProtocolOptions, type Start, type Protocol as Wire
} from "../internal/kernel/wire.js"
export { timeline as sessionTimeline, type Confirmed, type Progress, type Timeline } from "../internal/kernel/timeline.js"

export interface Options {
  /** Maximum unconfirmed lead and future packet distance from the confirmed tick. Defaults to 12. */
  readonly maxPrediction?: number
  readonly eventCapacity?: number
  /** Unconfirmed commands a client holds before `send` fails with InputFull. Defaults to 32. */
  readonly commandCapacity?: number
}

export interface HostOptions extends Options {
  /** Unique to this run. Never reuse an id across restarts. */
  readonly match: string
  readonly seed?: number
  readonly policyCapacity?: number
}

export type StepError = Closed | TickFailed | WindowExceeded
export type InputError = StepError | InvalidPacket | Conflict
export type ConfirmError = TickFailed | Closed | PolicyBusy | InvalidPacket | NothingToConfirm
export type Error = InputError | ConfirmError | Desync

export interface Session<D extends Scene.Spec, P extends string, E = never> extends Source {
  readonly match: string
  readonly read: <A>(select: (state: State<D, P>) => A) => Effect.Effect<A, Closed>
  readonly changes: <A>(select: (state: State<D, P>) => A) => Stream.Stream<A, Closed>
  /** Confirmed facts only. Corrections never send compensating events. */
  readonly events: Stream.Stream<Runtime.Confirmed<D>, Closed | Runtime.Lagged>
  /** All final frames in tick order, including ticks with no facts. */
  readonly frames: Stream.Stream<Scene.Frame<D>, Closed | Runtime.Lagged>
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
  /** Issue a new admission for this seat. A spectator snapshot never displaces a player. */
  readonly snapshot: (player?: P) => Effect.Effect<string, Closed | InvalidPacket>
  /** Rotate the input generation when a projected client connects without a checkpoint. */
  readonly admit: (player: P) => Effect.Effect<number, Closed | InvalidPacket>
  /** Wait until all inputs and commands already accepted for this player have been confirmed. */
  readonly awaitInputs: (player: P) => Effect.Effect<void, Closed>
  /** The highest command id accepted from this player, including commands that are not confirmed yet. */
  readonly accepted: (player: P) => Effect.Effect<number, Closed>
}

export interface Spectator<D extends Scene.Spec, P extends string> extends Session<D, P> {
  /** Accept an authority frame. Later frames wait for gaps to be filled. */
  readonly receive: (packet: string) => Effect.Effect<Update, InputError | Desync>
}

export interface Ticket<A> extends Message.Ticket<A, Expired> {
  readonly id: number
}

export interface RemotePlayer<D extends Scene.Spec, P extends string> extends Player.Player<D, InvalidPacket, Expired> {
  readonly id: P
  /** Submit a discrete message. The optional deadline starts with its first predicted tick. */
  readonly send: <A extends Player.Intent<D>>(message: A, options?: { readonly within?: number }) =>
    Effect.Effect<Ticket<Player.Receipt<D, A>>, Closed | InputFull | InvalidPacket>
}

export interface Client<D extends Scene.Spec, P extends string, L extends Input.Layout> extends Spectator<D, P> {
  readonly player: RemotePlayer<D, P>
  /** Predict one tick with this control sample. Send the packet to the host. */
  readonly step: (input?: Partial<Input.State<L>>) =>
    Effect.Effect<Prediction<D, P> & { readonly packet: string }, StepError | InvalidPacket>
  /** Ticks to keep between `predicted` and `confirmed` so input arrives before its tick is confirmed. */
  readonly lead: Effect.Effect<number, Closed>
}

const invalid = (cause: unknown) => new InvalidPacket({ cause })
const clientStepError = (cause: unknown) => cause instanceof WindowExceeded || cause instanceof TickFailed ? cause : invalid(cause)
const inputError = (cause: unknown) => cause instanceof Conflict ? cause : clientStepError(cause)
const confirmError = (cause: unknown) =>
  cause instanceof PolicyBusy || cause instanceof NothingToConfirm ? cause : invalid(cause)

function start<D extends Scene.Spec, P extends string, L extends Input.Layout, E, R, E0 = never, R0 = never>(
  rules: Bound<D, P, L, E, R>, wire: ReturnType<typeof protocol<P, L, Player.Intent<D>>>,
  initial: Scene.State<D>, previous: readonly Choice<L, Player.Intent<D>>[], match: string,
  policies: readonly Policy.Policy<D, E0, R0>[], options: Options, clear: () => void, owner?: { readonly close: Effect.Effect<void> }
) {
  return Effect.gen(function*() {
    const history = timeline(
      rules, wire, initial, previous, capacity(options.maxPrediction ?? 12), (): Probe | undefined => commits.probe, !!owner && "children" in rules.scene.spec
    )
    type Item = { tick: number; index: number; frame: Scene.Frame<D> }
    const views = observations<State<D, P>, Item>(history.state, capacity(options.eventCapacity ?? 256))
    const { match: runtime, observers, commits, publish } = yield* confirmation(
      rules.scene, policies, initial, options, () => {
        history.clear()
        views.close()
        clear()
      }, owner?.close
    )
    commits.network.prediction = history.prediction
    const open = <A>(read: () => A) =>
      Effect.suspend(() => runtime.closed ? Effect.fail(new Closed()) : Effect.succeed(read()))
    const session: Session<D, P, E0> = {
      match,
      [Trace]: commits,
      events: observers.events,
      frames: Stream.map(views.events, item => item.frame),
      changes: views.changes,
      read: select => open(() => select(history.state())),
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
      session, history, publish, operation, open, fail: runtime.fail,
      refresh: (frames: readonly Scene.Frame<D>[] = []) => views.publish(history.state(), () =>
        frames.map(frame => ({ tick: frame.state.tick, index: 0, frame }))),
      get busy() { return runtime.busy },
      get closed() { return runtime.closed }
    }
  })
}

/** Open the authority. Prediction and confirmation are separate so the host controls its latency budget. */
export function host<D extends Scene.Spec, P extends string, L extends Input.Layout, E, R>(
  rules: Bound<D, P, L, E, R>, props: Scene.Props<NoInfer<D>>, options: HostOptions
): Effect.Effect<Host<D, P, E>, InvalidPacket | TickFailed, Scope.Scope | R> {
  return Effect.gen(function*() {
    const { match, seed } = options
    const { scene } = rules
    const config = settings(scene)
    const policies = config.policies.filter(policy => sameScene(policy.scene, scene)) as unknown as readonly Policy.Policy<D, E, R>[]
    const wire = protocol(rules, options.maxPrediction)
    const membership = rosterSource(options)
    let roster = membership?.()
    yield* Effect.try({ try: () => checkMatch(match), catch: invalid })
    const initial = yield* Effect.try({
      try: () => {
        if (roster && roster.length !== rules.players.length) throw new RangeError("Invalid room capacity")
        const args = [{ seed, prepared: config.prepared, players: roster ?? rules.players.length }] as Scene.InitialArgs<D>
        return scene.initial(props, ...args)
      },
      catch: cause => new TickFailed({ tick: 0, cause })
    })
    const owner = yield* authority<E, R>(scene, config)
    const live = yield* start(rules, wire, initial, wire.neutral(), match, policies, options, () => {}, owner)
    const { session, history, operation, publish, refresh, open } = live
    const lock = Semaphore.makeUnsafe(1)
    const apply = (tick: number, effect: Effect.Effect<void, unknown>) =>
      Effect.catchCause(effect, cause => live.fail(tick, cause))
    yield* apply(initial.tick, owner.commit(initial).apply)
    const order = rules.players
    // Per roster seat: the last command id accepted, and the newest input tick heard, stale packets included.
    const accepted = order.map(() => 0)
    const heard = order.map(() => 0)
    const generations = order.map(() => 0)
    const barriers = order.map(() => 0)
    function admit(player: P) {
      const seat = order.indexOf(player)
      if (seat < 0) throw new TypeError("Unknown player")
      const confirmed = history.base.state.players[seat]!
      if (!confirmed.present || (roster && (!roster[seat]!.present || roster[seat]!.member !== confirmed.member))) {
        throw new TypeError("Inactive player")
      }
      // A new connection can submit immediately, but may not overwrite or pass pending work.
      barriers[seat] = history.pendingThrough(player)
      heard[seat] = 0
      return generations[seat] = generations[seat]! + 1
    }

    return {
      ...session,
      admit: player => operation(() => admit(player), invalid),
      accepted: (player: P) => open(() => accepted[order.indexOf(player)]!),
      awaitInputs: (player: P) => Effect.suspend(() => {
        const through = history.pendingThrough(player)
        if (live.closed) return Effect.fail(new Closed())
        if (through === history.base.state.tick) return Effect.void
        return session.changes(s => s.confirmed.tick).pipe(
          Stream.filter(tick => tick >= through), Stream.runHead,
          Effect.flatMap(result => result._tag === "None" ? Effect.fail(new Closed()) : Effect.void)
        )
      }),
      receive: (player: P, packet: string) => operation(() => {
        const { tick, input, commands, generation } = wire.receiveInput(match, player, packet)
        const seat = order.indexOf(player)
        if (generation !== generations[seat] || (roster && !roster[seat]!.present)) return history.update("Stale")
        history.check(tick)
        const confirmed = history.base.state.tick
        // A late command applies at the earliest open tick. Its deadline only gets further out of reach.
        const floor = Math.max(confirmed + 1, barriers[seat]!)
        const stale = tick <= confirmed || tick <= barriers[seat]!
        const at = Math.max(tick, floor)
        const fresh: Queued<Player.Intent<D>>[] = []
        let cursor = accepted[seat]!
        for (const command of commands) {
          if (command.id <= cursor) continue
          // A retry's packet tick can overtake a deadline while a legal tick is still open.
          if (command.until === undefined || floor <= command.until) fresh.push(command)
          cursor = command.id
        }
        const result = stale && !fresh.length
          ? history.update("Stale")
          : history.contribute(at, player, stale ? undefined : input, fresh)
        accepted[seat] = cursor
        heard[seat] = Math.max(heard[seat]!, tick)
        if (result._tag === "Applied") refresh()
        return result
      }, inputError),
      step: () => operation(() => {
        const next = membership?.()
        const result = history.append(undefined, next === roster ? undefined : next)
        // A handoff invalidates future packets and held controls. Past ticks keep their own roster.
        if (result.frame.roster && roster) {
          for (const [seat, current] of result.frame.roster.entries()) {
            const previous = roster[seat]!
            if (previous.member === current.member && previous.present === current.present) continue
            history.discardQueued(order[seat]!)
            generations[seat] = generations[seat]! + 1
            heard[seat] = 0
            if (previous.member !== current.member) accepted[seat] = 0
          }
        }
        roster = next
        refresh()
        return result
      }, cause => {
        if (cause instanceof WindowExceeded || cause instanceof TickFailed) return cause
        throw cause
      }),
      confirm: () => lock.withPermit(Effect.uninterruptible(operation(() => {
        if (live.busy) throw new PolicyBusy()
        const { packet, frame, completed } = history.confirm(match, heard)
        const work = owner.commit(frame.state, frame, completed)
        publish(frame, work.policies)
        refresh([frame])
        return { packet, frame, work }
      }, confirmError).pipe(Effect.flatMap(({ packet, frame, work }) =>
        Effect.as(apply(frame.state.tick, work.apply), packet))))),
      snapshot: player => Effect.try({
        try: () => {
          if (live.closed) throw new Closed()
          const { state, choices } = history.base
          const checkpoint = scene.checkpoint(state)
          return player === undefined
            ? wire.snapshot(match, checkpoint, choices, null, 0, 0)
            : wire.snapshot(match, checkpoint, choices, player, admit(player), accepted[order.indexOf(player)]!)
        },
        catch: cause => cause instanceof Closed ? cause : invalid(cause)
      })
    }
  })
}

interface Entry<D extends Scene.Spec, C> {
  readonly command: Command<C>
  readonly within: number | undefined
  readonly ticket: Deferred.Deferred<Scene.Receipt<Scene.Messages<D>>, Closed | Expired>
  /** The last tick the authority may apply it at, fixed when the command is first predicted. */
  until: number | undefined
  /** The tick it is predicted at, or undefined until the next step places it. */
  at: number | undefined
}

/** Join a trusted host snapshot. Client simulation never acquires or runs authority policies. */
function connect<D extends Scene.Spec, P extends string, L extends Input.Layout, E, R>(
  rules: Bound<D, P, L, E, R>, player: NoInfer<P> | null, snapshot: string, options: Options = {}
): Effect.Effect<Client<D, P, L>, InvalidPacket | Runtime.InvalidCheckpoint, Scope.Scope> {
  type C = Player.Intent<D>
  return Effect.gen(function*() {
    const wire = protocol(rules, options.maxPrediction)
    const joined = yield* Effect.try({ try: () => wire.join(player, snapshot), catch: invalid })
    const { match } = joined
    const initial = yield* rules.scene.restore(joined.checkpoint)
    if (initial.players.length !== rules.players.length || (player !== null && !initial.players[rules.players.indexOf(player)]?.present)) {
      return yield* Effect.fail(invalid(new TypeError("Invalid snapshot roster")))
    }
    const room = capacity(options.commandCapacity ?? 32)
    const measure = lead(rules.scene.spec.clock.hz, capacity(options.maxPrediction ?? 12))
    const seat = player === null ? -1 : rules.players.indexOf(player)
    const buffered = new Map<number, Authority<L, C>>()
    // Commands not confirmed yet, in id order. The authority hands out the floor so ids never repeat a match.
    const outbox = new Map<number, Entry<D, C>>()
    let cursor = joined.accepted
    const live = yield* start(rules, wire, initial, joined.previous, match, [], options, () => {
      buffered.clear()
      const entries = Array.from(outbox.values())
      outbox.clear()
      for (const entry of entries) Deferred.doneUnsafe(entry.ticket, Effect.fail(new Closed()))
    })
    const { session, history, operation, publish, refresh, open } = live

    function settle(run: readonly Authority<L, C>[]) {
      const through = run.at(-1)!.tick
      // The receipt for a command sits at its index among every command of its tick.
      const resolved: { readonly entry: Entry<D, C>; readonly frame: number; readonly index: number }[] = []
      for (const [frame, data] of run.entries()) {
        let index = 0
        for (const [j, choice] of data.players.entries()) {
          for (const command of choice.commands) {
            const entry = j === seat && command.generation === joined.generation ? outbox.get(command.id) : undefined
            if (entry && !sameCommand(entry.command, command)) throw new TypeError("Receipt mismatch")
            if (entry) resolved.push({ entry, frame, index })
            index++
          }
        }
      }
      const waiting = Array.from(outbox.values()).filter(entry => !resolved.some(r => r.entry === entry))
      const expired = waiting.filter(entry => entry.until !== undefined && entry.until <= through)
      const missed = waiting.filter(entry => !expired.includes(entry) && entry.at !== undefined && entry.at <= through)
      return { resolved, expired, missed }
    }

    function send(value: C, { within }: { readonly within?: number } = {}) {
      return Effect.suspend((): Effect.Effect<Ticket<Scene.Receipt<Scene.Messages<D>>>, Closed | InputFull | InvalidPacket> => {
        if (within !== undefined && (!Number.isSafeInteger(within) || within < 1)) {
          throw new RangeError("Expected a deadline of at least one tick")
        }
        if (live.closed) return Effect.fail(new Closed())
        if (outbox.size >= room) return Effect.fail(new InputFull())
        let command: Command<C>
        try {
          command = wire.command(joined.generation, cursor + 1, value)
          const queue = [...Array.from(outbox.values(), entry => entry.command), command]
          if (!wire.fits(match, player!, queue)) throw new RangeError("Unconfirmed commands exceed one packet")
        } catch (cause) {
          return Effect.fail(invalid(cause))
        }
        cursor = command.id
        const ticket = Deferred.makeUnsafe<Scene.Receipt<Scene.Messages<D>>, Closed | Expired>()
        outbox.set(command.id, { command, within, ticket, until: undefined, at: undefined })
        return Effect.succeed({ id: command.id, awaitConfirmed: Deferred.await(ticket) })
      })
    }

    return {
      ...session,
      // The queue uses the scene union. A matching generation, id and encoded message
      // are checked before resolving each ticket with its corresponding receipt.
      player: { id: player!, slot: seat, send: send as RemotePlayer<D, P>["send"] },
      lead: open(() => measure.value),
      step: (input: Partial<Input.State<L>> = {}) => operation(() => {
        const tick = history.next()
        history.check(tick)
        const entries = Array.from(outbox.values())
        const deadline = (entry: Entry<D, C>) =>
          entry.until ?? (entry.within === undefined ? undefined : tick + entry.within - 1)
        const sent = wire.submit(match, player!, joined.generation, tick, input, entries.map(entry =>
          ({ ...entry.command, until: deadline(entry) })))
        const placed = entries.filter(entry => entry.at === undefined)
        const local = { input: sent.input, commands: placed.map(entry => entry.command) }
        const prediction = history.append(new Map([[player!, local]]))
        for (const entry of placed) {
          entry.until = deadline(entry)
          entry.at = tick
        }
        measure.stepped(tick, history.base.state.tick)
        refresh()
        return Object.freeze({ ...prediction, packet: sent.packet })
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
            if (old.hash !== frame.hash || !sameRoster(old.roster, frame.roster) || !old.players.every((c, i) => same(c, frame.players[i]!))) {
              throw new Conflict({ tick })
            }
            return history.update("Duplicate")
          }
          buffered.set(tick, frame)
          return history.update("Buffered")
        }
        const run = [frame]
        for (let i = first + 1; buffered.has(i); i++) run.push(buffered.get(i)!)
        // Plan against the outbox, then change it only once the run has verified.
        const { resolved, expired, missed } = settle(run)
        let staged: ReturnType<typeof history.reconcile>
        try {
          staged = history.reconcile(run, player ?? undefined, missed.map(entry => entry.command))
        } catch (cause) {
          // A bad future packet must not poison the gap forever. The sender can retransmit the run.
          for (const item of run) buffered.delete(item.tick)
          throw cause
        }
        for (const item of staged.confirmed) {
          buffered.delete(item.state.tick)
          publish(item)
        }
        for (const data of run) measure.heard(data.tick, data.heard[seat]!)
        const through = history.base.state.tick
        const landing = history.next() > through + 1 ? through + 1 : undefined
        for (const entry of missed) entry.at = landing
        for (const { entry, frame, index } of resolved) {
          outbox.delete(entry.command.id)
          Deferred.doneUnsafe(entry.ticket, Effect.succeed(staged.confirmed[frame]!.receipts[index]!))
        }
        for (const entry of expired) {
          outbox.delete(entry.command.id)
          Deferred.doneUnsafe(entry.ticket, Effect.fail(new Expired({ id: entry.command.id, tick: entry.until! })))
        }
        refresh(staged.confirmed)
        return staged.result
      }, cause => cause instanceof Desync ? cause : inputError(cause))
    }
  })
}

/** Join using a fresh snapshot issued for this player. */
export function client<D extends Scene.Spec, P extends string, L extends Input.Layout, E, R>(
  rules: Bound<D, P, L, E, R>, player: NoInfer<P>, snapshot: string, options: Options = {}
) {
  return connect(rules, player, snapshot, options)
}

/** Follow confirmed frames without a local input channel or a prediction driver. */
export function spectator<D extends Scene.Spec, P extends string, L extends Input.Layout, E, R>(
  rules: Bound<D, P, L, E, R>, snapshot: string, options: Options = {}
): Effect.Effect<Spectator<D, P>, InvalidPacket | Runtime.InvalidCheckpoint, Scope.Scope> {
  // The local player is only used when predicting inputs. Drop that capability entirely.
  return Effect.map(connect(rules, null, snapshot, options),
    ({ player: _, step: __, lead: ___, ...viewer }) => viewer)
}
