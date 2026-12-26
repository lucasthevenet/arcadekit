/** The other end of a hosted match: a machine that predicts it and is corrected by what the host confirms. */
import * as Cause from "effect/Cause"
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import * as Semaphore from "effect/Semaphore"
import { type Frame, merge, neutral, predict } from "../input/frame.js"
import type { Refused, TickFailed } from "../internal/errors.js"
import { fit } from "../internal/input.js"
import { compiledOf, decodeProps, type Game, type ServicesOf, type Shape, stepOf } from "../internal/kernel/game.js"
import type { Paused } from "../internal/kernel/records.js"
import { declare, open, type OpenOptions, type Running } from "../internal/kernel/session.js"
import { type Mine, receiveRefusal, sessionProtocol, type Wire } from "../internal/kernel/wire.js"
import { say } from "../transport/connection.js"
import type * as Transport from "../transport/Transport.js"
import { lead } from "./lead.js"
import { wishes } from "./pause.js"

export interface Client<E = never, R = never, out S extends Shape = Shape> {
  readonly session: Running<E, R, S>
  readonly wire: Wire
  /** The first player of this peer, or null while it only watches. */
  readonly player: string | null
  /** Whom this peer plays, by the seat of its machine. It is the same list until that changes. */
  readonly mine: Mine
  /**
   * Ask the host to pause the match for everybody, or let go of it. The next `advance` says so to the host, which
   * decides. A spectator asks for nothing.
   */
  readonly freeze: (frozen: boolean) => void
  /**
   * Say which seats of this machine shall play. The next `advance` asks the host for the players of new seats and gives
   * back those of the others. The host decides, and `mine` has the answer. A host that attached the link with `serve` has
   * settled the player already and keeps it.
   */
  readonly play: (seats: readonly number[]) => void
  /** The pause that holds, from the moment the host announced it. */
  readonly paused: Paused | undefined
  /** Submit the frames of this peer for the next tick and predict it: one frame for each seat, or that of its only player. */
  readonly tick: (frames?: Frame | readonly Frame[]) => Effect.Effect<void, Transport.Failure | TickFailed | E, R>
  /** Apply everything the authority has confirmed since the last call. */
  readonly settle: Effect.Effect<void, Transport.Failure | TickFailed | E, R>
  /**
   * One tick of the host's clock: take what the room confirmed, then predict zero, one or two ticks to hold the
   * measured lead. A tick it skips keeps its frame for the next one, and a tick it doubles repeats no press and no
   * turn of the wheel. While the match stands still it runs no tick and forgets what the player does.
   */
  readonly advance: (frames?: Frame | readonly Frame[]) => Effect.Effect<void, Transport.Failure | TickFailed | E, R>
  /** The lead this peer holds between its predicted and its confirmed tick, measured from the room's reports. */
  readonly lead: () => number
}

export interface JoinOptions<E = never, R = never> extends Omit<OpenOptions<E, R>, "role" | "checkpoint"> {
  readonly match: string
  /** The one the host names, when it names one. */
  readonly signature?: string
  /**
   * The member this peer plays, or null for a spectator. A start that names another one is refused. Without it the peer
   * plays whom the host gives it.
   */
  readonly player?: string | null
  readonly maxPlayers?: number
  /** That of the host, which says it. A peer that states another one is refused. */
  readonly maxPrediction?: number
}

/** One packet of the room, or a failure that has its reason when the room says that this machine is out. */
const hear = (connection: Transport.Connection): Effect.Effect<string, Transport.Failure | Refused> =>
  Effect.flatMap(connection.receive, packet => Effect.suspend(() => {
    const no = receiveRefusal(packet)
    return no === undefined ? Effect.succeed(packet) : Effect.fail(no)
  }))

/**
 * Join a hosted session. The first packet is the start, which carries the checkpoint this peer resumes from.
 *
 * @category Sessions
 * @since 1.0.0-alpha.3
 */
export function join<E = never, R = never, S extends Shape = Shape, R2 = never>(
  game: Game<S, R2>, connection: Transport.Connection, options: JoinOptions<E, R>
): Effect.Effect<Client<E, R, S>, Transport.Failure | Refused, ServicesOf<Game<S, R2>> | Scope.Scope> {
  return Effect.gen(function*() {
    const { match, signature, player, maxPlayers, maxPrediction, ...rest } = options
    const first = yield* hear(connection)
    const compiled = compiledOf(game), places = maxPlayers ?? compiled.players, dt = stepOf(game, options.dt)
    const wire = sessionProtocol({
      game: game.name, rules: compiled.version, dt,
      ...(signature !== undefined && { signature }),
      ...(places !== undefined && { maxPlayers: places }),
      ...(maxPrediction !== undefined && { maxPrediction })
    })
    const start = wire.receiveStart(match, first, player), window = start.maxPrediction
    // It could predict past a pause that holds before the next packet arrives, so the start names that one too.
    const wish = wishes(Math.max(1, Math.round(1 / dt)), start.mine)
    wish.hear({ asked: 0, mine: start.mine, pause: start.pause })
    const session = open<E, R, S>(
      declare(game, "online", {
        room: match, props: decodeProps(compiled, start.props)
      }),
      yield* Effect.context<never>(),
      {
        ...rest, role: "client", checkpoint: start.checkpoint, maxPrediction: window
      }
    )
    const rate = Math.max(1, Math.round(1 / dt))
    const measure = lead(rate, window)
    let at = session.confirmed.tick
    /** The frame of each player for a tick the pacer did not take, folded into the next one it does. */
    let carried: ReadonlyMap<string, Frame> = new Map()
    /** What a wheel turned beyond the full step an axis moves in one tick. The next tick takes it in. */
    let over: ReadonlyMap<string, Frame> = new Map()

    /** The frame of each player of this machine, with what is still to be taken in of an earlier one. */
    const sampled = (given: Frame | readonly Frame[], before: ReadonlyMap<string, Frame>): ReadonlyMap<string, Frame> =>
      new Map(wish.mine.map(({ seat, player }, i) => {
        const frame = (Array.isArray(given) ? given[seat] as Frame | undefined : i === 0 ? given as Frame : undefined) ?? neutral
        const kept = before.get(player)
        return [player, kept === undefined ? frame : merge(kept, frame)]
      }))

    const step = (sending: ReadonlyMap<string, Frame>) =>
      Effect.gen(function*() {
        at++
        const left = new Map<string, Frame>(), frames: Record<string, Frame> = {}
        for (const [player, frame] of sending) {
          const kept = over.get(player)
          const [now, more] = fit(kept === undefined ? frame : merge(kept, frame))
          if (more !== undefined) left.set(player, more)
          frames[player] = session.outgoing(player, now)
        }
        over = left
        if (sending.size > 0) {
          yield* say(connection, wire.input(match, at, frames))
          for (const [player, frame] of Object.entries(frames)) session.line.submit(at, player, frame)
          measure.stepped(at, session.confirmed.tick)
        }
        session.line.advance()
      })

    /** What the room has said and this peer has not applied yet, and why the link ended once it has. */
    const inbox: string[] = []
    let broken: Cause.Cause<unknown> | undefined
    /** Commits that arrived since the caller last ran a tick. */
    let unattended = 0

    // Everything the room has already said is applied before the game runs. A link that ended is a failure only after
    // what it delivered has been applied, because a confirmed tick stays confirmed.
    const settle = Effect.gen(function*() {
      while (inbox.length > 0) {
        const packet = inbox.shift()!
        const said = wire.receiveLink(match, packet)
        if (said !== undefined) {
          wish.hear(said)
          continue
        }
        const commit = wire.receiveCommit(match, packet)
        if (commit.players) session.line.enroll(commit.tick, commit.players)
        if (commit.told) session.line.tell(commit.tick, commit.told)
        for (const [member, frame] of Object.entries(commit.frames)) {
          session.line.submit(commit.tick, member, frame)
        }
        yield* session.confirm(commit.tick)
        if (commit.hash !== undefined) session.line.verify(commit.tick, commit.hash)
        // The frames of this machine travel together, so whichever of its players the host names speaks for all.
        const heard = wish.mine.flatMap(({ player }) => commit.heard?.[player] ?? [])[0]
        if (heard !== undefined) measure.heard(commit.tick, heard)
        if (commit.tick > at) at = commit.tick
      }
      if (broken !== undefined) return yield* Effect.failCause(broken as Cause.Cause<Transport.Failure>)
    })

    const pace = (given: Frame | readonly Frame[]) =>
      Effect.gen(function*() {
        yield* settle
        const ask = wish.beat()
        if (ask !== undefined) yield* say(connection, wire.ask(match, ask))
        const { confirmed, predicted } = session.progress()
        const room = wish.at - predicted
        if (room <= 0) {
          // The match stands still here. What the player does meanwhile must not happen when it goes on.
          carried = new Map()
          for (const { player } of wish.mine) session.outgoing(player, neutral)
          return
        }
        carried = sampled(given, carried)
        const ahead = predicted - confirmed
        const want = measure.value
        // A one-tick deadband keeps the local cadence steady when confirmations arrive in bunches.
        const steps = Math.max(0, Math.min(window - ahead, room, ahead < want - 2 ? 2 : ahead > want ? 0 : 1))
        if (steps === 0) return
        let sending = carried
        carried = new Map()
        for (let i = 0; i < steps; i++) {
          yield* step(sending)
          // The device was sampled once, so every further tick of this host tick repeats the hold and nothing done once.
          sending = new Map(Array.from(sending, ([player, frame]) => [player, predict(frame)]))
        }
      })

    /** One caller at a time moves the session: its host's clock, or the reader below while that clock is stopped. */
    const turn = yield* Semaphore.make(1)
    const attended = <A, F, S>(work: Effect.Effect<A, F, S>) =>
      turn.withPermits(1)(Effect.suspend(() => {
        unattended = 0
        return work
      }))

    // A browser stops the clock of a hidden page while the room goes on. After half a second without a tick this peer
    // follows the room by itself, one tick per commit with nothing held down, so the link does not overflow and the
    // match is current when the player returns. Policies are the authority's, so none of this needs `R`.
    const follow = Effect.forever(Effect.flatMap(hear(connection), packet =>
      Effect.suspend(() => {
        inbox.push(packet)
        return ++unattended > rate / 2 ? turn.withPermits(1)(pace(neutral)) : Effect.void
      })))
    yield* Effect.forkScoped(Effect.catchCause(follow, cause =>
      Effect.sync(() => { broken = cause })) as Effect.Effect<void>)

    return {
      session,
      wire,
      get player() { return wish.mine[0]?.player ?? null },
      get mine() { return wish.mine },
      freeze: wish.freeze,
      play: wish.play,
      get paused() { return wish.paused },
      lead: () => measure.value,
      tick: (frames = neutral) => attended(Effect.suspend(() => step(sampled(frames, new Map())))),
      settle: attended(settle),
      advance: (frames = neutral) => attended(pace(frames))
    }
  })
}
