/**
 * The other end of a room: a machine that predicts the match and is corrected by what the room confirms.
 *
 * It paces itself: each `advance` steps zero, one or two ticks to hold the lead it measured from the ticks the room
 * reports hearing it up to, and never runs further ahead than the room lets it.
 */
import * as Cause from "effect/Cause"
import type * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import * as Semaphore from "effect/Semaphore"
import { type Frame, neutral } from "../input/frame.js"
import { Refused, type TickFailed } from "../internal/errors.js"
import { type Geometry, lackingIn, read } from "../internal/geometry.js"
import { compiledOf, decodeProps, type Game, type ServicesOf, type Shape, stepOf } from "../internal/kernel/game.js"
import type { Paused } from "../internal/kernel/records.js"
import { declare, open, type OpenOptions, type Running } from "../internal/kernel/session.js"
import { type Mine, receiveRefusal, sessionProtocol, type Wire } from "../internal/kernel/wire.js"
import { listen, say } from "../transport/connection.js"
import type * as Transport from "../transport/Transport.js"
import { deedsBefore } from "./deeds.js"
import { pacing } from "./pacing.js"
import { Taking } from "./parts.js"
import { wishes } from "./pause.js"

export interface Client<E = never, R = never, out S extends Shape = Shape> {
  readonly session: Running<E, R, S>
  readonly wire: Wire
  /** Whom this peer plays, by the seat of its machine. It is the same list until that changes. */
  readonly mine: Mine
  /**
   * Ask the host to pause the match for everybody, or let go of it. The next `advance` says so to the host, which
   * decides. A spectator asks for nothing.
   */
  readonly freeze: (frozen: boolean) => void
  /**
   * Say which seats of this machine shall play. The next `advance` asks the host for the players of new seats and gives
   * back those of the others. The host decides, and `mine` has the answer.
   */
  readonly play: (seats: readonly number[]) => void
  /** The pause that holds, from the moment the host announced it. */
  readonly paused: Paused | undefined
  /** Submit the frames of this peer for the next tick and predict it: one frame for each seat. */
  readonly tick: (frames?: readonly Frame[]) => Effect.Effect<void, Transport.Failure | TickFailed | E, R>
  /** Apply everything the authority has confirmed since the last call. */
  readonly settle: Effect.Effect<void, Transport.Failure | TickFailed | E, R>
  /**
   * One tick of the host's clock: take what the room confirmed, then predict zero, one or two ticks to hold the
   * measured lead. A tick it skips keeps its frame for the next one, where eight taps of a button at most stay apart, each
   * in a tick of its own. A tick it doubles repeats no press and no turn of the wheel. While the match stands still it
   * runs no tick and forgets what the player does.
   */
  readonly advance: (frames?: readonly Frame[]) => Effect.Effect<void, Transport.Failure | TickFailed | E, R>
  /** The lead this peer holds between its predicted and its confirmed tick, measured from the room's reports. */
  readonly lead: () => number
}

export interface JoinOptions<E = never, R = never> extends Omit<OpenOptions<E, R>, "role" | "checkpoint" | "maxPrediction" | "maxTold"> {
  readonly match: string
  /** Hears how many bytes of what this machine lacks have come, and which geometry is whole with them. */
  readonly loading?: (now: { readonly got: number; readonly of: number }, came: readonly Geometry[]) => void
}

/** A packet of text from the room, or a failure that has its reason when the room says that this machine is out. */
const heed = (packet: string): Effect.Effect<string, Refused> => Effect.suspend(() => {
  const no = receiveRefusal(packet)
  return no === undefined ? Effect.succeed(packet) : Effect.fail(no)
})
const hear = (connection: Transport.Connection): Effect.Effect<string, Transport.Failure | Refused> =>
  Effect.flatMap(listen(connection), heed)

/** How long a room may send nothing of what it said would come. */
const patience = "10 seconds"
const megabytes = (bytes: number) => (bytes / 1e6).toFixed(1)
const without = (detail: string) => new Refused({ reason: "geometry", detail })

/** Do something with the start of a match. It cannot be done when the start names geometry that this machine does not have. */
const equipped = <A>(work: () => A): Effect.Effect<A, Refused> => Effect.suspend(() => {
  try {
    return Effect.succeed(work())
  } catch (cause) {
    const lacking = lackingIn(cause)
    if (!lacking) throw cause
    return Effect.fail(without(lacking.message))
  }
})

/**
 * Join a match on a link that has greeted its room. The start has the checkpoint to go on from, and what this machine lacks
 * for that comes ahead of it. `geometry` is what it has, as its greeting said. The nodes of the game get `services`.
 */
export function join<E = never, R = never, S extends Shape = Shape, R2 = never>(
  game: Game<S, R2>, connection: Transport.Connection, services: Context.Context<ServicesOf<Game<S, R2>>>, options: JoinOptions<E, R>
): Effect.Effect<Client<E, R, S>, Transport.Failure | Refused, Scope.Scope> {
  return Effect.gen(function*() {
    const { match, loading, geometry: had = [], ...rest } = options
    const compiled = compiledOf(game), dt = stepOf(game, options.dt)
    const wire = sessionProtocol({
      game: game.name, rules: compiled.version, dt,
      ...(compiled.players !== undefined && { maxPlayers: compiled.players })
    })
    const taking = new Taking(), geometry = [...had]
    let packet = yield* connection.receive
    while (typeof packet !== "string") {
      const { got, of, whole } = taking.take(packet)
      const came = yield* Effect.forEach(whole, ({ name, bytes }) => Effect.try({
        try: () => read(name, bytes), catch: () => without(`The geometry ${name} arrived damaged`)
      }))
      geometry.push(...came)
      yield* say(connection, wire.got(match, got))
      loading?.({ got, of }, came)
      // The start is one packet, however large, and nobody can see how much of that has come.
      packet = yield* got === of ? connection.receive : Effect.timeoutOrElse(connection.receive, {
        duration: patience, orElse: () => Effect.fail(without(`${megabytes(got)} of ${megabytes(of)} MB arrived`))
      })
    }
    const first = yield* heed(packet)
    const start = yield* equipped(() => wire.receiveStart(match, first, geometry)), window = start.maxPrediction
    // It could predict past a pause that holds before the next packet arrives, so the start names that one too.
    const wish = wishes(Math.max(1, Math.round(1 / dt)))
    wish.hear({ asked: 0, mine: start.mine, pause: start.pause })
    const session = yield* equipped(() => open<E, R, S>(
      declare(game, "online", {
        room: match, props: decodeProps(compiled, start.props)
      }),
      services as Context.Context<never>,
      {
        ...rest, role: "client", checkpoint: start.checkpoint, geometry, maxPrediction: window
      }
    ))
    const rate = Math.max(1, Math.round(1 / dt))
    const pace = pacing(wish, rate, window), { measure } = pace, before = deedsBefore()
    let at = session.confirmed.tick

    const step = (sending: ReadonlyMap<string, Frame>) =>
      Effect.gen(function*() {
        at++
        const frames = Object.fromEntries(Array.from(pace.fitted(sending), ([player, frame]) => [player, session.outgoing(player, frame)]))
        if (sending.size > 0) {
          yield* say(connection, wire.input(match, at, frames, [], before(at, frames)))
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

    const beat = (given: readonly Frame[]) =>
      Effect.gen(function*() {
        yield* settle
        const ask = wish.beat()
        if (ask !== undefined) yield* say(connection, wire.ask(match, ask))
        const ticks = pace.take(given, session.progress())
        // What was pressed in a view while the match stands still must not happen when it goes on.
        if (ticks === undefined) for (const { player } of wish.mine) session.outgoing(player, neutral)
        for (const sending of ticks ?? []) yield* step(sending)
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
        return ++unattended > rate / 2 ? turn.withPermits(1)(beat([])) : Effect.void
      })))
    yield* Effect.forkScoped(Effect.catchCause(follow, cause =>
      Effect.sync(() => { broken = cause })) as Effect.Effect<void>)

    return {
      session,
      wire,
      get mine() { return wish.mine },
      freeze: wish.freeze,
      play: wish.play,
      get paused() { return wish.paused },
      lead: () => measure.value,
      tick: (frames = []) => attended(Effect.suspend(() => step(pace.sampled(frames)))),
      settle: attended(settle),
      advance: (frames = []) => attended(beat(frames))
    }
  })
}
