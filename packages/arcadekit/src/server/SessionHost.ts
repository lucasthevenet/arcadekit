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
import { type Ask, sessionProtocol, type Wire } from "../internal/kernel/wire.js"
import {
  compiledOf, crowd, decodeProps, encodeProps, type Game, type ServicesOf, type Shape, stepOf
} from "../internal/kernel/game.js"
import { alike, type Member as Present, members } from "../internal/kernel/players.js"
import type { Publisher } from "../replication/model.js"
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
   * Let members pause the match for everybody, as `frozen` on `Session.online` and `Session.replica` asks. `seconds` is
   * how long each member may do so over the whole match, however often they ask, leave and come back. Without it no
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
  readonly player: string | null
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
   * One tick of the authority's own frames, then one commit per tick it confirmed. While the match stands still it runs
   * no tick and drops the frames. A failure ends the match: every link is closed, and each later call fails the same way.
   */
  readonly advance: (frames?: Readonly<Record<string, Frame>>) =>
    Effect.Effect<void, Transport.Failure | TickFailed | E, R>
}

interface Attached {
  readonly player: string | null
  readonly connection: Transport.Connection
  /** What this peer has still to be sent. Its own writer empties it, so a slow link holds nobody else up. */
  readonly outbox: Queue.Queue<string>
  /** Done once the link is given up, which ends its reader and its writer. */
  readonly over: Deferred.Deferred<void>
  /** Packets that arrived since the last tick. */
  burst: number
  /** This peer's own encoder, when the host projects. A peer that has one is never sent a commit. */
  readonly publisher: Publisher<State> | undefined
  sent: number
  received: number
  /** The newest tick a frame of this peer arrived for, which is what tells it how much lead to hold. */
  heard: number
  /** The confirmed tick this link was served at. It speaks for no tick before that. */
  readonly since: number
  /** The recent ticks a frame of this peer arrived for, so that a repeated packet does nothing twice. */
  readonly ticks: Set<number>
  /** What this player did in ticks that were confirmed before the frame arrived, oldest first. */
  readonly late: Frame[]
  /** The newest ask that arrived. A link that drops takes it along. */
  ask: Ask
  /** The tick of the newest view this peer was sent, when the host projects. */
  shown: number | undefined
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
    const take = (options: AdmitOptions<S>) =>
      Effect.suspend(() => {
        if (options.when && !options.when(session.confirmed)) {
          return Effect.fail(new SeatRejected({ reason: "denied" }))
        }
        const named = options.player
        if (named === undefined) {
          const free = roster().find(member => !held.has(member))
          if (free !== undefined) {
            held.add(free)
            return Effect.succeed(free)
          }
          if (roster().length >= room) return Effect.fail(new SeatRejected({ reason: "full" }))
          const made = String(unused)
          claim(made)
          held.add(made)
          return Effect.succeed(made)
        }
        if (held.has(named)) return Effect.fail(new SeatRejected({ reason: "occupied" }))
        if (!roster().includes(named)) {
          if (roster().length >= room) return Effect.fail(new SeatRejected({ reason: "full" }))
          claim(named)
        }
        held.add(named)
        return Effect.succeed(named)
      })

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
        const { player } = peer
        if (player !== null && !attached.some(other => other.live && other.player === player)) {
          session.line.withdraw(player)
        }
        return peer.connection.close
      })

    /**
     * Take one frame from a peer. A frame submitted for somebody else is dropped: the authority checks last. So is one
     * for a tick no honest peer has reached, because its prediction stays within a window of a tick confirmed here,
     * and a frame that was kept would hold memory until the match got there.
     */
    const absorb = (peer: Attached, packet: string) => {
      peer.received++
      if (++peer.burst > budget) throw pressure("inbound")
      const ask = wire.receiveAsk(match, packet)
      if (ask !== undefined) {
        if (ask.order > peer.ask.order) peer.ask = ask
        return
      }
      // An acknowledgement or a refresh request of a projected peer is not a frame. The encoder says which it is.
      if (peer.publisher?.control(packet) === true) return
      const { tick, player: from, frame: sent } = wire.receiveInput(match, packet)
      // A peer spreads what its wheel turned over its frames, so whatever one frame claims beyond a full step is dropped.
      const [frame] = fit(sent)
      if (peer.player === null || from !== peer.player || tick > session.confirmed.tick + window) return
      const { confirmed } = session
      if (tick <= peer.since || tick <= confirmed.tick - lateness) return
      peer.heard = Math.max(peer.heard, tick)
      const again = peer.ticks.has(tick)
      peer.ticks.add(tick)
      if (tick > confirmed.tick) return session.line.submit(tick, from, frame)
      if (again) return
      // Its tick is settled and stays as it was. What the newest frame holds is what the player holds now, so the open
      // ticks are predicted from it. What the player did once still happens, in the next open tick, and only once,
      // however often the link repeats the packet.
      if (tick === peer.heard) session.line.hold(from, frame)
      const did = once(frame)
      if (did !== undefined && peer.late.length < window) peer.late.push(did)
      if (frame.turned === undefined) return
      // A turn of the wheel happened once too. Turns add up, so they need not wait for a tick of their own. A commit has
      // room for one late frame a tick, so only the axes that the game lists may add up like this.
      const turned = turnedIn(frame, listed)
      if (turned !== undefined) session.line.add(session.state.tick + 1, from, turned)
    }

    /** Whether a link speaks for this member. */
    const linked = (player: string) => attached.some(peer => peer.live && peer.player === player)

    /** Leave one packet for a peer's writer. A link that has fallen a whole queue behind will not catch up. */
    const post = (peer: Attached, packet: string) => {
      if (!peer.live) return Effect.void
      if (!Queue.offerUnsafe(peer.outbox, packet)) return drop(peer)
      peer.sent++
      return Effect.void
    }

    /** Attach one authenticated link: the start packet, then every confirmed tick until the scope closes. */
    const serve = (player: string | null, connection: Transport.Connection) =>
      Effect.gen(function*() {
        if (ended !== undefined) {
          yield* connection.close
          return yield* Effect.fail(closed())
        }
        const peer: Attached = {
          player, connection, publisher: projection?.open(match, player),
          outbox: yield* Queue.dropping<string>(sendCapacity), over: Deferred.makeUnsafe(),
          burst: 0, sent: 0, received: 0, heard: 0, live: true,
          since: session.confirmed.tick, ticks: new Set(), late: [], ask: { order: 0, frozen: false }, shown: undefined
        }
        attached.push(peer)
        // A projected peer is told nothing of the simulation itself: its first packet is its own first view, which
        // the next confirmed tick sends. Only a peer that runs the game is given the checkpoint and the seed.
        if (peer.publisher === undefined) {
          yield* connection.send(wire.start(match, {
            seed: session.confirmed.seed,
            props: encodeProps(session.program.compiled, child.session.props),
            checkpoint: session.checkpoint(),
            player,
            ...(holding.now && { pause: holding.now })
          }))
          peer.sent++
        } else if (holding.now !== undefined) yield* post(peer, wire.pause(match, holding.now))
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
        yield* Effect.addFinalizer(() => Effect.andThen(
          Fiber.interruptAll([read, write]),
          Effect.andThen(drop(peer), Effect.sync(() => {
            const at = attached.indexOf(peer)
            if (at >= 0) attached.splice(at, 1)
          }))
        ))
      })

    return {
      session,
      wire,
      serve,
      get peers() {
        return attached.map(({ player, outbox, sent, received, heard, live }) =>
          Object.freeze({ player, sent, received, heard, live, queued: Queue.sizeUnsafe(outbox) }))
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
          Effect.acquireRelease(take(options), player =>
            Effect.sync(() => {
              held.delete(player)
              if (extra.delete(player)) leaving.add(player)
            })),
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
          // A pause is announced before the commits of this beat, which would let a peer predict past the tick it names.
          const asking = attached.flatMap(({ live, player, ask }) => live && player !== null && ask.frozen ? [player] : [])
          if (holding.beat(asking, session.confirmed.tick)) {
            const packet = wire.pause(match, holding.now)
            for (const peer of attached) yield* post(peer, packet)
          }
          for (const peer of attached) peer.burst = 0
          const next = session.progress().predicted + 1
          if (next > holding.at) yield* session.rest(home)
          else {
            /** Members a late frame was added for. A commit has room for one each, over however many links they come. */
            const added = new Set<string>()
            for (const peer of attached) {
              for (const tick of peer.ticks) if (tick <= session.confirmed.tick - lateness) peer.ticks.delete(tick)
              // One late frame a tick, so two taps that were both late stay two taps.
              if (peer.player === null || added.has(peer.player)) continue
              const did = peer.late.shift()
              if (did === undefined) continue
              added.add(peer.player)
              session.line.add(next, peer.player, did)
            }
            // A member admitted or released since the last tick joins or leaves the roster from this tick on.
            // One whose seat closed is out for a tick even if it was handed out again meanwhile, so that whoever took it
            // starts afresh instead of going on as the last player.
            const now = roster().filter(player => !leaving.has(player))
            leaving.clear()
            const players = now.map(id => ({ id, here: Object.hasOwn(frames, id) || linked(id) }))
            if (!alike(players, enrolled)) session.line.enroll(next, enrolled = players)
            // A member with no live connection is neutral, not predicted: a peer that left holds nothing down. Nor can a
            // projected peer speak before its first view: it is told the tick to aim a frame at by the view itself.
            const speaking = new Set(attached.flatMap(peer =>
              peer.live && peer.player !== null &&
                (peer.publisher === undefined || peer.shown !== undefined) ? [peer.player] : []))
            for (const member of now) {
              if (Object.hasOwn(frames, member) || speaking.has(member)) continue
              session.line.submit(next, member, neutral)
            }
            yield* session.tick(frames, home)
          }
          const heard = Object.fromEntries(attached.flatMap(peer =>
            peer.player === null ? [] : [[peer.player, peer.heard] as const]))
          if (projection !== undefined) {
            // Each peer hears its own view of the newest confirmed commit, and nothing of anyone else's. One that has not
            // had it yet gets it in a later beat, because a match that stands still has no newer one to send.
            for (const peer of attached) {
              const known = peer.shown ?? (peer.player === null ? undefined : extra.get(peer.player)) ?? 0
              // A link that has not taken its last view yet needs the newest one next, not every one between.
              if (!peer.live || known >= session.confirmed.tick || Queue.sizeUnsafe(peer.outbox) > 0) continue
              let packet: string | undefined
              try {
                packet = peer.publisher!.snapshot(session.confirmed)
              } catch (cause) {
                // A projection that cannot be made is this peer's problem alone, never the match's.
                yield* Effect.logError(`No view of ${match} could be made for ${peer.player ?? "a spectator"}`, cause)
                yield* drop(peer)
                continue
              }
              if (packet === undefined) continue
              peer.shown = session.confirmed.tick
              yield* post(peer, packet)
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
  readonly player: string | null
  /**
   * Ask the host to pause the match for everybody, or let go of it. The next `advance` says so to the host, which
   * decides. A spectator asks for nothing.
   */
  readonly freeze: (frozen: boolean) => void
  /** The pause that holds, from the moment the host announced it. */
  readonly paused: Paused | undefined
  /** Submit this peer's frame for the next tick and predict it. */
  readonly tick: (frame?: Frame) => Effect.Effect<void, Transport.Failure | TickFailed | E, R>
  /** Apply everything the authority has confirmed since the last call. */
  readonly settle: Effect.Effect<void, Transport.Failure | TickFailed | E, R>
  /**
   * One tick of the host's clock: take what the room confirmed, then predict zero, one or two ticks to hold the
   * measured lead. A tick it skips keeps its frame for the next one, and a tick it doubles repeats no press and no
   * turn of the wheel. While the match stands still it runs no tick and forgets what the player does.
   */
  readonly advance: (frame?: Frame) => Effect.Effect<void, Transport.Failure | TickFailed | E, R>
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
  /** The member this peer plays, or null for a spectator. */
  readonly player: string | null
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
    const pause = wishes(player, rate)
    pause.hear(start.pause)
    let at = session.confirmed.tick
    /** A frame of a tick the pacer did not take, folded into the next one it does. */
    let carried: Frame | undefined
    /** What a wheel turned beyond the full step an axis moves in one tick. The next tick takes it in. */
    let over: Frame | undefined

    const step = (frame: Frame) =>
      Effect.gen(function*() {
        at++
        if (player !== null) {
          const [now, left] = fit(over === undefined ? frame : merge(over, frame))
          over = left
          const own = session.outgoing(player, now)
          yield* connection.send(wire.input(match, player, at, own))
          session.line.submit(at, player, own)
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
        const said = wire.receivePause(match, packet)
        if (said !== undefined) {
          pause.hear(said.pause)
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
        if (player !== null && commit.heard?.[player] !== undefined) {
          measure.heard(commit.tick, commit.heard[player]!)
        }
        if (commit.tick > at) at = commit.tick
      }
      if (broken !== undefined) return yield* Effect.failCause(broken as Cause.Cause<Transport.Failure>)
    })

    const pace = (frame: Frame) =>
      Effect.gen(function*() {
        yield* settle
        const ask = pause.beat()
        if (ask !== undefined) yield* connection.send(wire.ask(match, ask))
        const { confirmed, predicted } = session.progress()
        const room = pause.at - predicted
        if (room <= 0) {
          // The match stands still here. What the player does meanwhile must not happen when it goes on.
          carried = undefined
          if (player !== null) session.outgoing(player, neutral)
          return
        }
        carried = carried === undefined ? frame : merge(carried, frame)
        const ahead = predicted - confirmed
        const want = measure.value
        // A one-tick deadband keeps the local cadence steady when confirmations arrive in bunches.
        const steps = Math.max(0, Math.min(window - ahead, room, ahead < want - 2 ? 2 : ahead > want ? 0 : 1))
        if (steps === 0) return
        let sending = carried
        carried = undefined
        for (let i = 0; i < steps; i++) {
          yield* step(sending)
          // The device was sampled once, so every further tick of this host tick repeats the hold and nothing done once.
          sending = predict(sending)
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
      player,
      freeze: pause.want,
      get paused() { return pause.paused },
      lead: () => measure.value,
      tick: frame => attended(step(frame ?? neutral)),
      settle: attended(settle),
      advance: frame => attended(pace(frame ?? neutral))
    }
  })
}
