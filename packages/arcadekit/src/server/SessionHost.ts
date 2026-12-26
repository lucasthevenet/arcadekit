/**
 * Serve and join a session over a transport: frames in, confirmed commits out.
 *
 * Rooms authenticate a connection before it gets here, and a worker hands its `MessagePort` over as a
 * `Transport.Connection`, so a server, a room and a worker share this one path.
 *
 * The authority confirms a tick as soon as every member's frame is in, and after `confirmationDelay` ticks it
 * confirms anyway with what it predicted, so one stalled or departed peer never freezes the match. A member with no
 * live connection is neutral rather than predicted, so a player who drops while holding a button does not sail on.
 *
 * One link can speak for several players, one for each seat of its machine that plays. The machine says which seats those
 * are and may change its mind during the match. `link` gives it players and takes them back, and `serve` ties a link to
 * one player for good.
 *
 * A host that sets `pause` lets its members stop the match for everybody. It names a tick that every machine still has
 * ahead of it, runs no tick past that one while the pause holds, and gives each member a share of time, so that nobody
 * can hold the match for ever.
 *
 * A client paces itself: each `advance` steps zero, one or two ticks to hold the lead it measured from the ticks the
 * authority reports hearing it up to, and never runs further ahead than `maxPrediction`.
 */
import * as Cause from "effect/Cause"
import * as Data from "effect/Data"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import * as Queue from "effect/Queue"
import type * as Scope from "effect/Scope"
import * as Semaphore from "effect/Semaphore"
import { type Entry, type Frame, merge, neutral, predict } from "../input/frame.js"
import { drive } from "../internal/drive.js"
import { fit, isChosen, isPress, turnedIn } from "../internal/input.js"
import { lead } from "./lead.js"
import { pauses, wishes } from "./pause.js"
import * as Tick from "../Tick.js"
import type { Paused, State } from "../internal/kernel/records.js"
import type { Child, OpenOptions, Running } from "../internal/kernel/session.js"
import { declare, defaultWindow, open } from "../internal/kernel/session.js"
import { type Ask, type Mine, sessionProtocol, type Wire } from "../internal/kernel/wire.js"
import {
  compiledOf, crowd, decodeProps, encodeProps, type Game, type ServicesOf, type Shape, stepOf
} from "../internal/kernel/game.js"
import { alike, type Member as Present, members } from "../internal/kernel/players.js"
import type { Publisher } from "../replication/model.js"
import { streamOf } from "../replication/wire.js"
import type { Transport as Rooms } from "../Session.js"
import type { Projector } from "../replication/session.js"
import { closed, pressure } from "../transport/connection.js"
import * as Transport from "../transport/Transport.js"
import { TickFailed } from "../internal/errors.js"

export { sessionProtocol, type Wire } from "../internal/kernel/wire.js"

export interface Options<E = never, R = never, G = Game> extends Omit<OpenOptions<E, R>, "role" | "checkpoint"> {
  /** The match every packet names. A packet for another match is rejected. */
  readonly match: string
  /** Which build this is, when the `version` of the game does not tell. Two that disagree never share a session. */
  readonly signature?: string
  /**
   * How many players the match has places for. The `players` of the game by default, and else those it opens with. It
   * cannot be more than the game has places for.
   */
  readonly maxPlayers?: number
  readonly maxPrediction?: number
  /** Packets that may wait for one peer before the host gives its link up. 64 by default. */
  readonly sendCapacity?: number
  /**
   * Packets one peer may send between two ticks of the host. A peer cannot predict past the window, so an honest one
   * never comes near it. 32 by default, or twice the window when that is more.
   */
  readonly inputBudget?: number
  /**
   * Let members pause the match for everybody, as `frozen` on `Session.add` and `Session.watch` asks. `seconds` is how
   * long each member may do so over the whole match, however often they ask, leave and come back. Without it no
   * request has any effect.
   */
  readonly pause?: { readonly seconds: number }
  /**
   * Project the committed game per member instead of broadcasting its input. Every peer of this host then receives
   * snapshots and deltas of the view its own member may know, and none of them is ever given the checkpoint, the
   * seed or what is private to another member. Their inputs still arrive as ordinary frames, through the same seats.
   */
  readonly replication?: Projector<NoInfer<G>>
}

export interface Peer {
  /** The first player this link speaks for, or null for a spectator. */
  readonly player: string | null
  /** Everybody it speaks for, in the order of their seats. */
  readonly players: readonly string[]
  readonly sent: number
  readonly received: number
  /** The newest tick this peer has sent a frame for. Zero while it has sent none. */
  readonly heard: number
  /** False once the link broke. The match goes on without it, and its member plays neutral. */
  readonly live: boolean
  /** Packets that wait for this peer's link to take them. */
  readonly queued: number
}

/** Why a room would not seat a caller. */
export class SeatRejected extends Data.TaggedError("SeatRejected")<{
  readonly reason: "full" | "occupied" | "denied"
}> {}

/** One member of the match, and whether a link is speaking for it right now. */
export interface Member {
  readonly player: string
  readonly present: boolean
  /** A seat is held for it, so nobody else may take it even while no link speaks. */
  readonly held: boolean
}

/**
 * A member a room has given one caller. It is a capability: the public member id alone attaches no connection, and
 * the seat outlives the link, so a peer that drops reconnects by serving a new one.
 */
export interface Seat {
  readonly player: string
  /** Attach an authenticated link for this member. Serving again after one drops is a reconnect. */
  readonly serve: (connection: Transport.Connection) => Effect.Effect<void, Transport.Failure, Scope.Scope>
}

export interface LinkOptions {
  /** How many players this link may have at once. Zero lets it watch, whatever it asks for. */
  readonly players: number
  /** The seats that the machine said will play, so that they have players at once. It can ask for them later as well. */
  readonly playing?: readonly number[]
}

export interface AdmitOptions<in S extends Shape = Shape> {
  /** Take this member. Without one, the lowest free member of the match, or a new one while the room has space. */
  readonly player?: string
  /** Checked against the confirmed state as the seat is handed out, so a room can close a match to late joiners. */
  readonly when?: (confirmed: State<S["root"], S["model"]>) => boolean
}

export interface Host<E = never, R = never, out S extends Shape = Shape> {
  readonly session: Running<E, R, S>
  readonly wire: Wire
  /** Ticks a second the match runs at, which is the rate every peer is held to. */
  readonly rate: number
  readonly peers: readonly Peer[]
  /** The match's roster as the authority means to enrol it, with the links that speak for it. */
  readonly members: readonly Member[]
  /** The pause that holds, from the moment it is announced. */
  readonly paused: Paused | undefined
  /**
   * Hold a member for as long as the scope lives. The members the session started with are the match's own and stay
   * in its roster whoever holds them; a member admitted beyond them joins the roster here and leaves it when its
   * scope closes, which is how a room of many players grows and shrinks.
   */
  readonly admit: (options?: AdmitOptions<S>) => Effect.Effect<Seat, SeatRejected, Scope.Scope>
  /**
   * Attach an authenticated connection. It receives the session's start packet, then every confirmed tick. A
   * connection with a player submits that player's frames; a spectator submits nothing. The host closes the connection
   * when it gives the link up, when the match ends and when the scope closes, so the other end always learns that the
   * match let go of it. A match that has ended closes the connection at once and fails.
   */
  readonly serve: (player: string | null, connection: Transport.Connection) =>
    Effect.Effect<void, Transport.Failure, Scope.Scope>
  /**
   * Attach an authenticated connection that gets its players here: one for each seat of the machine that plays, as many
   * as `players` allows and the match has places for. The machine says which seats those are, and may change it while the
   * match runs. A player whose seat stops playing leaves in the next tick, and all of them leave with the link. Otherwise
   * it is like `serve`.
   */
  readonly link: (connection: Transport.Connection, options: LinkOptions) =>
    Effect.Effect<void, Transport.Failure, Scope.Scope>
  /**
   * One tick of the authority's own frames, then one commit per tick it confirmed. While the match stands still it runs
   * no tick and drops the frames. A failure ends the match: every link is closed, and each later call fails the same way.
   */
  readonly advance: (frames?: Readonly<Record<string, Frame>>) =>
    Effect.Effect<void, Transport.Failure | TickFailed | E, R>
}

/** One player that a link speaks for. */
interface Voice {
  /** The seat of that machine. */
  readonly seat: number
  readonly player: string
  /** The newest tick that was settled for this player when the link got it. It speaks for no tick up to there. */
  readonly since: number
  /**
   * The first tick that the link had a frame for. The host takes the ticks before it as empty and waits for none of
   * them. A player who was there before the link is waited for from the start.
   */
  from: number | undefined
  /** The recent ticks a frame arrived for, so that a repeated packet does nothing twice. */
  readonly ticks: Set<number>
  /** What this player did in ticks that were confirmed before the frame arrived, oldest first. */
  readonly late: Frame[]
}

/** What one player of a link, or its spectator, is shown when the host projects. */
interface Sight {
  readonly publisher: Publisher<State>
  /** The tick of the newest view that was sent. */
  shown: number | undefined
}

interface Attached {
  /** What this link is called among those who pause. */
  readonly name: string
  /** Whom it speaks for, in the order of their seats. */
  voices: readonly Voice[]
  /** How many players it may have, when it gets them here. */
  readonly places: number | undefined
  readonly connection: Transport.Connection
  /** What this peer has still to be sent. Its own writer empties it, so a slow link holds nobody else up. */
  readonly outbox: Queue.Queue<string>
  /** Done once the link is given up, which ends its reader and its writer. */
  readonly over: Deferred.Deferred<void>
  /** Packets that arrived since the last tick. */
  burst: number
  /** The encoders of this peer, by player, when the host projects. Such a peer is never sent a commit. */
  readonly sights: Map<string | null, Sight>
  sent: number
  received: number
  /** The newest tick a frame of this peer arrived for, which is what tells it how much lead to hold. */
  heard: number
  /** The newest ask that arrived. A link that drops takes it along. */
  ask: Ask
  /** Whether there is something to say to this peer alone: it asked, or it has other players now. */
  news: boolean
  live: boolean
}

/** What a frame does once: its presses, their groups and its choices, without anything it holds. */
function once({ actions, groups }: Frame): Frame | undefined {
  const done = Object.entries(actions).flatMap(([action, value]): readonly (readonly [string, Entry])[] =>
    isPress(value) && value.pressed ? [[action, { held: false, pressed: true }]] : isChosen(value) ? [[action, value]] : [])
  return done.length === 0 ? undefined : { actions: Object.fromEntries(done), groups }
}

/** How many ticks late a player's press or choice may arrive and still count. */
const lateness = 600

/**
 * Host a session. The caller owns the clock and calls `advance` once per tick.
 *
 * @category Sessions
 * @since 1.0.0-alpha.3
 */
export function host<E = never, R = never, S extends Shape = Shape, R2 = never>(
  child: Child<S, R2>, options: Options<E, R, Game<S, R2>>
): Effect.Effect<Host<E, R, S>, never, Exclude<ServicesOf<Game<S, R2>>, Rooms> | Scope.Scope> {
  return Effect.gen(function*() {
    const {
      match, signature, maxPlayers, maxPrediction, sendCapacity = 64, inputBudget, pause, replication, ...rest
    } = options
    if (maxPlayers !== undefined) crowd(child.game, maxPlayers)
    const compiled = compiledOf(child.game), places = maxPlayers ?? compiled.players, dt = stepOf(child.game, options.dt)
    const home = yield* Effect.scope
    const session = open<E, R, S>(child, yield* Effect.context<never>(), {
      ...rest, role: "authority", ...(maxPrediction !== undefined && { maxPrediction })
    })
    const listed = new Set(session.program.compiled.actions.keys())
    const wire = sessionProtocol({
      game: session.program.name, rules: compiled.version, dt,
      ...(signature !== undefined && { signature }),
      ...(places !== undefined && { maxPlayers: places }),
      ...(maxPrediction !== undefined && { maxPrediction })
    })
    const rate = Math.round(1 / dt)
    const window = maxPrediction ?? defaultWindow
    const budget = inputBudget ?? Math.max(32, window * 2)
    for (const limit of [sendCapacity, budget]) {
      if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("Expected a positive packet limit")
    }
    const allowance = pause === undefined ? 0 : Math.ceil(pause.seconds * rate)
    if (pause !== undefined && (!Number.isSafeInteger(allowance) || allowance < 1)) {
      throw new RangeError("Expected a pause of a positive number of seconds")
    }
    /** Without the option nobody has any time to pause, so nothing ever holds. */
    const holding = pauses(allowance, rate, window)
    // A projection belongs to the game it was written for: pointed at another game it would read the wrong nodes.
    if (replication !== undefined && replication.game !== child.game) {
      throw new TypeError("The projection belongs to another game")
    }
    const projection = replication?.bind(signature ?? "")
    const attached: Attached[] = []
    let links = 0
    let broadcast = session.confirmed.tick
    /** The members the session was opened with. They are the match's own: a seat of one is held, never created. */
    const own = session.confirmed.roster
    /**
     * Members admitted beyond the match's own, in the order they were admitted, each with the newest tick that had run
     * by then. What a commit up to there holds of the member is that of whoever was it before.
     */
    const extra = new Map<string, number>()
    /** The next number to name somebody by. It only goes up, so nobody is ever taken for a player who left. */
    let unused = own.length
    /** Keep the numbers clear of a name that a caller chose. One this long is out of their reach. */
    const claim = (player: string) => {
      if (/^(0|[1-9]\d{0,8})$/.test(player)) unused = Math.max(unused, Number(player) + 1)
      extra.set(player, session.state.tick)
    }
    /** Admitted members whose seat closed since the last tick. */
    const leaving = new Set<string>()
    /** Members a seat is held for. */
    const held = new Set<string>()
    const room = Math.max(places ?? own.length, own.length)
    const roster = () => [...own, ...extra.keys()]
    /** Who is in the match and who of them is here, as of the newest tick, so a change is enrolled once. */
    let enrolled: readonly Present[] = members(session.confirmed.players)
    /** The same, as the peers were told it last. */
    let announced = enrolled
    /** Why the match ended. Its next tick can never run, so nobody is left waiting for one. */
    let ended: Cause.Cause<Transport.Failure | TickFailed | E> | undefined

    /**
     * Hold one member. A caller that names none takes a free member of the match, and when every one of them is
     * held it takes a new member while the room has space for it.
     */
    const free = () => {
      let found = roster().find(member => !held.has(member))
      if (found === undefined) {
        if (roster().length >= room) return undefined
        claim(found = String(unused))
      }
      held.add(found)
      return found
    }
    const take = (options: AdmitOptions<S>) =>
      Effect.suspend(() => {
        if (options.when && !options.when(session.confirmed)) {
          return Effect.fail(new SeatRejected({ reason: "denied" }))
        }
        const named = options.player
        if (named === undefined) {
          const found = free()
          return found === undefined ? Effect.fail(new SeatRejected({ reason: "full" })) : Effect.succeed(found)
        }
        if (held.has(named)) return Effect.fail(new SeatRejected({ reason: "occupied" }))
        if (!roster().includes(named)) {
          if (roster().length >= room) return Effect.fail(new SeatRejected({ reason: "full" }))
          claim(named)
        }
        held.add(named)
        return Effect.succeed(named)
      })

    /** Let go of a member. One that a seat had made leaves the match. */
    const release = (player: string) => {
      held.delete(player)
      if (extra.delete(player)) leaving.add(player)
    }

    /** Forget what a link sent ahead for a member, unless another link already speaks for it. */
    const hush = (player: string) => {
      if (!linked(player)) session.line.withdraw(player)
    }

    /** Give a link the players for the seats it wants, as far as there are places, and take back the others. */
    const seat = (peer: Attached) => {
      const { places, voices } = peer
      if (places === undefined || !peer.live) return
      const wanted = [...new Set(peer.ask.seats)].slice(0, places)
      const gone = voices.filter(({ seat }) => !wanted.includes(seat))
      const kept = voices.filter(voice => !gone.includes(voice))
      for (const { player } of gone) release(player)
      const came: Voice[] = []
      for (const seat of wanted) {
        if (kept.some(voice => voice.seat === seat)) continue
        const player = free()
        if (player === undefined) break
        came.push({ seat, player, since: session.state.tick, from: undefined, ticks: new Set(), late: [] })
      }
      if (gone.length + came.length === 0) return
      peer.voices = [...kept, ...came].sort((a, b) => a.seat - b.seat)
      peer.news = true
      for (const { player } of gone) hush(player)
    }

    const mineOf = ({ voices }: Attached): Mine => voices.map(({ seat, player }) => ({ seat, player }))

    /**
     * A broken link stops being spoken to, and is closed so that the other end learns of it and can come back. Only
     * the scope that served it takes the peer off the list. What it sent ahead goes with it, unless another link
     * already speaks for the same member.
     */
    const drop = (peer: Attached) =>
      Effect.suspend(() => {
        if (!peer.live) return Effect.void
        peer.live = false
        Deferred.doneUnsafe(peer.over, Effect.void)
        for (const { player } of peer.voices) {
          // Nobody can come back for a player that this link was given here.
          if (peer.places !== undefined) release(player)
          hush(player)
        }
        return peer.connection.close
      })

    /**
     * Take the frames of a peer for one tick. A frame submitted for somebody else is dropped: the authority checks last.
     * So is one of a player who has left. So is one for a tick no honest peer has reached, because its prediction stays
     * within a window of a tick confirmed here, and a frame that was kept would hold memory until the match got there.
     */
    const absorb = (peer: Attached, packet: string) => {
      peer.received++
      if (++peer.burst > budget) throw pressure("inbound")
      const ask = wire.receiveAsk(match, packet)
      if (ask !== undefined) {
        if (ask.order > peer.ask.order) {
          peer.ask = { ...ask, ...(peer.places !== undefined && { seats: ask.seats ?? peer.ask.seats ?? [] }) }
        }
        peer.news = true
        return
      }
      // An acknowledgement or a refresh request of a projected peer is not a frame. It names the stream it is about, and
      // one of a player who has left is about nothing any more.
      const stream = projection && streamOf(packet)
      if (stream !== undefined) {
        for (const { publisher } of peer.sights.values()) if (publisher.stream === stream) publisher.control(packet)
        return
      }
      const { tick, frames } = wire.receiveInput(match, packet, peer.places ?? 1)
      const { confirmed } = session
      if (tick > confirmed.tick + window || tick <= confirmed.tick - lateness) return
      const speaking = peer.voices.filter(({ player, since }) => tick > since && Object.hasOwn(frames, player))
      if (speaking.length > 0) peer.heard = Math.max(peer.heard, tick)
      for (const voice of speaking) hear(peer, voice, tick, frames[voice.player]!)
    }

    const hear = (peer: Attached, voice: Voice, tick: number, sent: Frame) => {
      // A peer spreads what its wheel turned over its frames, so whatever one frame claims beyond a full step is dropped.
      const [frame] = fit(sent)
      const { confirmed } = session, { player: from } = voice
      voice.from = Math.min(voice.from ?? tick, tick)
      const again = voice.ticks.has(tick)
      voice.ticks.add(tick)
      if (tick > confirmed.tick) return session.line.submit(tick, from, frame)
      if (again) return
      // Its tick is settled and stays as it was. What the newest frame holds is what the player holds now, so the open
      // ticks are predicted from it. What the player did once still happens, in the next open tick, and only once,
      // however often the link repeats the packet.
      if (tick === peer.heard) session.line.hold(from, frame)
      const did = once(frame)
      if (did !== undefined && voice.late.length < window) voice.late.push(did)
      if (frame.turned === undefined) return
      // A turn of the wheel happened once too. Turns add up, so they need not wait for a tick of their own. A commit has
      // room for one late frame a tick, so only the axes that the game lists may add up like this.
      const turned = turnedIn(frame, listed)
      if (turned !== undefined) session.line.add(session.state.tick + 1, from, turned)
    }

    /** Whether a link speaks for this member. */
    const linked = (player: string) => attached.some(peer => peer.live && peer.voices.some(voice => voice.player === player))

    /** Leave one packet for a peer's writer. A link that has fallen a whole queue behind will not catch up. */
    const post = (peer: Attached, packet: string) => {
      if (!peer.live) return Effect.void
      if (!Queue.offerUnsafe(peer.outbox, packet)) return drop(peer)
      peer.sent++
      return Effect.void
    }

    /** Attach one authenticated link: the start packet, then every confirmed tick until the scope closes. */
    const attach = (connection: Transport.Connection, given: { readonly player: string | null } | LinkOptions) =>
      Effect.gen(function*() {
        if (ended !== undefined) {
          yield* connection.close
          return yield* Effect.fail(closed())
        }
        const peer: Attached = {
          connection, name: `link ${++links}`, sights: new Map(), places: "players" in given ? given.players : undefined,
          voices: "players" in given || given.player === null ? [] : [{
            seat: 0, player: given.player, since: session.confirmed.tick, ticks: new Set(), late: [],
            // Whoever is shown a view aims the first frame by it, so there is nothing to wait for before that.
            from: projection ? undefined : 0
          }],
          outbox: yield* Queue.dropping<string>(sendCapacity), over: Deferred.makeUnsafe(),
          burst: 0, sent: 0, received: 0, heard: 0, live: true, news: false,
          ask: { order: 0, frozen: false, ...("players" in given && { seats: given.playing ?? [] }) }
        }
        attached.push(peer)
        seat(peer)
        const told = wire.link(match, { asked: 0, mine: mineOf(peer), pause: holding.now })
        peer.news = false
        // A projected peer is told nothing of the simulation itself: its first packet is its own first view, which
        // the next confirmed tick sends. Only a peer that runs the game is given the checkpoint and the seed.
        if (projection === undefined) {
          yield* connection.send(wire.start(match, {
            seed: session.confirmed.seed,
            props: encodeProps(session.program.compiled, child.session.props),
            checkpoint: session.checkpoint(),
            mine: mineOf(peer),
            ...(holding.now && { pause: holding.now })
          }))
          peer.sent++
        } else if (holding.now !== undefined || peer.places !== undefined) yield* post(peer, told)
        yield* Effect.addFinalizer(() => Effect.andThen(drop(peer), Effect.sync(() => {
          const at = attached.indexOf(peer)
          if (at >= 0) attached.splice(at, 1)
        })))
        // A link that breaks and a packet that makes no sense end this peer alone, never the match.
        const guard = (work: Effect.Effect<never, Transport.Failure>) =>
          Effect.forkScoped(Effect.catchCause(Effect.raceFirst(work, Deferred.await(peer.over)), () => drop(peer)), {
            startImmediately: true
          })
        const read = yield* guard(Effect.forever(Effect.flatMap(connection.receive, packet =>
          Effect.sync(() => absorb(peer, packet)))))
        // It takes all that waits in one go, so a link that accepts at once has everything by the end of the tick.
        const write = yield* guard(Effect.forever(Effect.flatMap(Queue.take(peer.outbox), connection.send), {
          disableYield: true
        }))
        yield* Effect.addFinalizer(() => Fiber.interruptAll([read, write]))
      })

    const serve = (player: string | null, connection: Transport.Connection) => attach(connection, { player })

    return {
      session,
      wire,
      serve,
      link(connection, options) {
        const { players, playing = [] } = options
        for (const count of [players, ...playing]) {
          if (!Number.isSafeInteger(count) || count < 0) throw new RangeError("Expected whole numbers of players and seats")
        }
        return attach(connection, options)
      },
      get peers() {
        return attached.map(({ voices, outbox, sent, received, heard, live }) => Object.freeze({
          player: voices[0]?.player ?? null, players: Object.freeze(voices.map(({ player }) => player)),
          sent, received, heard, live, queued: Queue.sizeUnsafe(outbox)
        }))
      },
      rate,
      get members() {
        return roster().map(player => Object.freeze({
          player,
          present: linked(player),
          held: held.has(player)
        }))
      },
      get paused() { return holding.paused },
      admit(options = {}) {
        return Effect.map(
          Effect.acquireRelease(take(options), player => Effect.sync(() => release(player))),
          (player): Seat => Object.freeze({
            player,
            serve: (connection: Transport.Connection) => serve(player, connection)
          })
        )
      },
      advance(frames = {}) {
        return Effect.gen(function*() {
          if (ended !== undefined) return yield* Effect.failCause(ended)
          // Let every reader take what has already arrived, so a host that runs ticks back to back still hears its peers.
          yield* Effect.yieldNow
          // Whoever left makes a place for somebody who waits for one, so every link is asked in every beat.
          for (const peer of attached) seat(peer)
          // A pause is announced before the commits of this beat, which would let a peer predict past the tick it names.
          // So are new players, whose frames their machine can send as soon as it knows them.
          const asking = attached.flatMap(({ live, voices, name, ask }) =>
            live && voices.length > 0 && ask.frozen ? [{ players: voices.map(({ player }) => player), machine: name }] : [])
          const changed = holding.beat(asking, session.confirmed.tick)
          for (const peer of attached) {
            if (!changed && !peer.news) continue
            peer.news = false
            yield* post(peer, wire.link(match, { asked: peer.ask.order, mine: mineOf(peer), pause: holding.now }))
          }
          for (const peer of attached) peer.burst = 0
          const next = session.progress().predicted + 1
          if (next > holding.at) yield* session.rest(home)
          else {
            /** Members a late frame was added for. A commit has room for one each, over however many links they come. */
            const added = new Set<string>()
            for (const { player, ticks, late } of attached.flatMap(({ voices }) => voices)) {
              for (const tick of ticks) if (tick <= session.confirmed.tick - lateness) ticks.delete(tick)
              // One late frame a tick, so two taps that were both late stay two taps.
              if (added.has(player)) continue
              const did = late.shift()
              if (did === undefined) continue
              added.add(player)
              session.line.add(next, player, did)
            }
            // A member admitted or released since the last tick joins or leaves the roster from this tick on.
            // One whose seat closed is out for a tick even if it was handed out again meanwhile, so that whoever took it
            // starts afresh instead of going on as the last player.
            const now = roster().filter(player => !leaving.has(player))
            leaving.clear()
            const players = now.map(id => ({ id, here: Object.hasOwn(frames, id) || linked(id) }))
            if (!alike(players, enrolled)) session.line.enroll(next, enrolled = players)
            // A member with no live connection is neutral, not predicted: a peer that left holds nothing down. Nor is there
            // anything to wait for from a player whose machine does not know them yet.
            const speaking = new Set(attached.flatMap(({ live, voices }) => live
              ? voices.flatMap(({ player, from }) => from !== undefined && next >= from ? [player] : []) : []))
            for (const member of now) {
              if (Object.hasOwn(frames, member) || speaking.has(member)) continue
              session.line.submit(next, member, neutral)
            }
            yield* session.tick(frames, home)
          }
          const heard = Object.fromEntries(attached.flatMap(({ voices, heard }) =>
            voices.map(({ player }) => [player, heard] as const)))
          if (projection !== undefined) {
            // Each peer hears its own view of the newest confirmed commit, and nothing of anyone else's. One that has not
            // had it yet gets it in a later beat, because a match that stands still has no newer one to send.
            for (const peer of attached) {
              const { sights, voices } = peer
              const eyes = voices.length === 0 ? [null] : voices.map(({ player }) => player)
              for (const player of sights.keys()) if (!eyes.some(eye => eye === player)) sights.delete(player)
              // A link that has not taken its last view yet needs the newest one next, not every one between.
              if (!peer.live || Queue.sizeUnsafe(peer.outbox) > 0) continue
              for (const player of eyes) {
                const sight = sights.get(player) ?? { publisher: projection.open(match, player), shown: undefined }
                sights.set(player, sight)
                const known = sight.shown ?? (player === null ? undefined : extra.get(player)) ?? 0
                if (known >= session.confirmed.tick) continue
                let packet: string | undefined
                try {
                  packet = sight.publisher.snapshot(session.confirmed)
                } catch (cause) {
                  // A projection that cannot be made is this peer's problem alone, never the match's.
                  yield* Effect.logError(`No view of ${match} could be made for ${player ?? "a spectator"}`, cause)
                  yield* drop(peer)
                  break
                }
                if (packet === undefined) continue
                sight.shown = session.confirmed.tick
                yield* post(peer, packet)
              }
            }
            yield* Effect.yieldNow
            return
          }
          while (broadcast < session.confirmed.tick) {
            broadcast++
            const input = session.line.inputAt(broadcast)
            if (!input) continue
            const digest = session.line.fingerprint(broadcast)
            const packet = wire.commit(match, broadcast, {
              frames: input.frames, heard,
              ...(!alike(input.players, announced) && { players: input.players }),
              ...(input.told && { told: input.told }),
              ...(digest !== undefined && { hash: digest })
            })
            announced = input.players
            for (const peer of attached) yield* post(peer, packet)
          }
          // Let every writer hand over what its link can take, so a tick is on its way when this returns.
          yield* Effect.yieldNow
        }).pipe(Effect.onError(cause => {
          if (ended !== undefined || Cause.hasInterruptsOnly(cause)) return Effect.void
          ended = cause
          return Effect.forEach([...attached], drop, { discard: true })
        }))
      }
    }
  })
}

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

/**
 * Advance a host at its own rate until the scope closes, which is the clock a standalone server runs on. A tick the
 * machine is late for is dropped rather than caught up, so a match never runs faster than its rate.
 *
 * It returns only by failing, when the match ends. A server usually forks it, so it logs why before it does.
 *
 * @category Sessions
 * @since 1.0.0-alpha.3
 */
export function pace<E = never, R = never>(
  host: Host<E, R>, options: Tick.Options = {}
): Effect.Effect<never, Transport.Failure | TickFailed | E, R> {
  return Effect.tapCause(
    drive(Tick.fixed(host.rate), options, Effect.as(host.advance(), true)) as
      Effect.Effect<never, Transport.Failure | TickFailed | E, R>,
    cause => Cause.hasInterruptsOnly(cause)
      ? Effect.void
      : Effect.logError(`The match in ${host.session.plan.room} ended`, cause)
  )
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
  readonly maxPrediction?: number
}

/**
 * Join a hosted session. The first packet is the start, which carries the checkpoint this peer resumes from.
 *
 * @category Sessions
 * @since 1.0.0-alpha.3
 */
export function join<E = never, R = never, S extends Shape = Shape, R2 = never>(
  game: Game<S, R2>, connection: Transport.Connection, options: JoinOptions<E, R>
): Effect.Effect<Client<E, R, S>, Transport.Failure, ServicesOf<Game<S, R2>> | Scope.Scope> {
  return Effect.gen(function*() {
    const { match, signature, player, maxPlayers, maxPrediction, ...rest } = options
    const first = yield* connection.receive
    const window = maxPrediction ?? defaultWindow
    const compiled = compiledOf(game), places = maxPlayers ?? compiled.players, dt = stepOf(game, options.dt)
    const wire = sessionProtocol({
      game: game.name, rules: compiled.version, dt,
      ...(signature !== undefined && { signature }),
      ...(places !== undefined && { maxPlayers: places }),
      ...(maxPrediction !== undefined && { maxPrediction })
    })
    const start = wire.receiveStart(match, first, player)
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
          yield* connection.send(wire.input(match, at, frames))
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
        if (ask !== undefined) yield* connection.send(wire.ask(match, ask))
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
    const follow = Effect.forever(Effect.flatMap(connection.receive, packet =>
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
