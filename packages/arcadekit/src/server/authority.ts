/**
 * What a room runs: frames in, confirmed commits out.
 *
 * A worker hands its `MessagePort` over as a `Transport.Connection`, so a server and a worker share this one path.
 *
 * The authority confirms a tick as soon as the frames of every player are in, and after `confirmationDelay` ticks it
 * confirms anyway with what it predicted, so one stalled or departed peer never freezes the match. A player with no live
 * link is neutral rather than predicted, so one who drops while holding a button does not sail on.
 *
 * One link can speak for several players, one for each seat of its machine that plays. The machine says which seats those
 * are and may change its mind during the match. A key gets a machine that comes back the players it had.
 *
 * A machine that lacks geometry of the match gets that first, over as many beats as it takes, and the start of the match
 * behind it. Its players have their places meanwhile, and are in the match from the start on.
 *
 * A room that sets `pause` lets its players stop the match for everybody. It names a tick that every machine still has
 * ahead of it, runs no tick past that one while the pause holds, and gives each player a share of time, so that nobody
 * can hold the match for ever.
 */
import * as Cause from "effect/Cause"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import * as Queue from "effect/Queue"
import type * as Scope from "effect/Scope"
import { type Frame, neutral } from "../input/frame.js"
import { drive } from "../internal/drive.js"
import { Refused, TickFailed } from "../internal/errors.js"
import { geometryIn } from "../internal/geometry.js"
import { honest, turnedIn } from "../internal/input.js"
import { written } from "../internal/kernel/checkpoint.js"
import { compiledOf, encodeProps, type Game, type ServicesOf, type Shape, stepOf } from "../internal/kernel/game.js"
import { alike, type Member as Present, members } from "../internal/kernel/players.js"
import type { Paused, State } from "../internal/kernel/records.js"
import { type Child, defaultWindow, open, type OpenOptions, type Running } from "../internal/kernel/session.js"
import { type Ask, maxTold, type Mine, refusal, sessionProtocol } from "../internal/kernel/wire.js"
import * as Tick from "../Tick.js"
import { closed, listen, type Packet, pressure } from "../transport/connection.js"
import * as Transport from "../transport/Transport.js"
import { Deeds } from "./deeds.js"
import { duesOf } from "./dues.js"
import { Sending } from "./parts.js"
import { patience } from "./patience.js"
import { pauses } from "./pause.js"
import type { Showing, Shows } from "./showing.js"

export interface Options<E = never, R = never, G = any> extends Omit<OpenOptions<E, R>, "role" | "checkpoint" | "maxTold"> {
  /** The match every packet names. A packet for another match is rejected. */
  readonly match: string
  /** How many players the match has places for. */
  readonly places: number
  /** Keep at least this many players in the match. */
  readonly fill: number
  /** How many beats of the match a player waits for a link to come back. */
  readonly grace: number
  /** Whose the first players are, from an earlier match of this room or from a lobby. */
  readonly saved: Saved
  /** Let players pause the match for everybody. `seconds` is what each has for the whole match. Without it nobody can. */
  readonly pause?: { readonly seconds: number }
  /** What every machine gets in place of the match. None of them has the checkpoint, the seed or what the others do then. */
  readonly shows?: Shows<NoInfer<G>>
}

export interface Peer {
  /** Everybody this link speaks for, in the order of their seats. */
  readonly players: readonly string[]
  readonly sent: number
  readonly received: number
  /** The newest tick this peer has sent a frame for. Zero while it has sent none. */
  readonly heard: number
  /** False once the link broke. The match goes on without it, and its players are neutral. */
  readonly live: boolean
  /** Packets that wait for this peer's link to take them. */
  readonly queued: number
}

/** Whom the keys of a room had, and the next number to call somebody by. */
export interface Saved {
  readonly next: number
  readonly keys: readonly { readonly key: string; readonly players: Mine }[]
}

/** Somebody at the door of a room, as its server let them in. */
export interface Guest {
  readonly key: string | undefined
  /** How many players this link may have at once. Zero lets it watch, whatever it asks for. */
  readonly players: number
  /** The seats that the machine said will play, so that they have players at once. It can ask for others later. */
  readonly playing: readonly number[]
  /** Whether to watch until there is a place. Somebody who wants to play and gets none is refused otherwise. */
  readonly wait: boolean
  /** The geometry that the machine says it has, by name. */
  readonly holds?: readonly string[] | undefined
}

/** The match behind a room. */
export interface Host<E = never, R = never, out S extends Shape = Shape> {
  readonly session: Running<E, R, S>
  /** Ticks a second the match runs at, which is the rate every peer is held to. */
  readonly rate: number
  readonly peers: readonly Peer[]
  /** The pause that holds, from the moment it is announced. */
  readonly paused: Paused | undefined
  /** Serve a link until it ends. It fails for somebody who wants to play a match that is full. */
  readonly enter: (connection: Transport.Connection, guest: Guest) => Effect.Effect<void, Refused>
  /** The players of this key leave, and so does its link, which is told why. */
  readonly expel: (key: string, why: Refused) => Effect.Effect<void>
  /**
   * One tick, then one commit for each tick it confirmed. While the match stands still it runs no tick. A failure ends the
   * match: every link is closed, and each later call fails the same way.
   */
  readonly advance: Effect.Effect<void, Transport.Failure | TickFailed | E, R>
  /** End the match, and tell every link. */
  readonly close: Effect.Effect<void>
  readonly closed: () => boolean
  /** Whose each player is, by id. */
  readonly owners: () => ReadonlyMap<string, { readonly key: string | undefined; readonly here: boolean }>
  readonly saved: () => Saved
}

/** Tell the other end why it is not in the match, then close. A link that takes nothing is closed all the same. */
export const part = (connection: Transport.Connection, why: Refused): Effect.Effect<void> =>
  Effect.ensuring(Effect.ignore(Effect.timeout(connection.send(refusal(why)), "1 second")), connection.close)

/** One player that a link speaks for. */
interface Voice {
  /** The seat of that machine. */
  readonly seat: number
  readonly player: string
  /** The newest tick that was settled for this player when the link got it. It speaks for no tick up to there. */
  since: number
  /**
   * The first tick that the link had a frame for. The host takes the ticks before it as empty and waits for none of them.
   */
  from: number | undefined
}

interface Attached {
  readonly guest: Guest
  /** What stands for this machine among those who pause: its key, or else the link. */
  readonly name: string
  /** Whom it speaks for, in the order of their seats. */
  voices: readonly Voice[]
  readonly connection: Transport.Connection
  /** What this peer has still to be sent. Its own writer empties it, so a slow link holds nobody else up. */
  readonly outbox: Queue.Queue<Packet>
  /** Done once the link is given up, which ends its reader and its writer. */
  readonly over: Deferred.Deferred<void>
  /** Done once the other end has been told whatever there was to tell it. */
  readonly gone: Deferred.Deferred<void>
  /** The recent ticks a packet arrived for, so that a repeated one does nothing twice. */
  readonly ticks: Set<number>
  /** Packets that arrived since the last tick. */
  burst: number
  /** What this peer gets ahead of the start of the match. Nothing any more once that has gone out. */
  parts: Sending | undefined
  /** What this peer is shown in place of the match. */
  readonly showing: Showing | undefined
  /** For how many beats in a row it has not taken what it was shown. */
  stuck: number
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

/** How somebody with a place stands. Who is `coming` is not in the match yet. A `bot` is, and nobody has played it. */
type Standing = "coming" | "bot" | "player"

/** How many ticks late a player's press or message may arrive and still count. */
const lateness = 600
/** Packets that may wait for one peer before the host gives its link up. */
const sendCapacity = 64
/** Packets one peer may send between two ticks. An honest one cannot predict past the window, so it never comes near. */
const inputBudget = 32

/** Run a match that several machines share. The caller owns the clock and runs `advance` once per tick. */
export function authority<E = never, R = never, S extends Shape = Shape, R2 = never>(
  child: Child<S, R2>, options: Options<E, R, Game<S, R2>>
): Effect.Effect<Host<E, R, S>, never, ServicesOf<Game<S, R2>> | Scope.Scope> {
  return Effect.gen(function*() {
    const { match, places, fill, grace, saved, maxPrediction, pause, shows, ...rest } = options
    const compiled = compiledOf(child.game), dt = stepOf(child.game, options.dt)
    if (shows !== undefined && shows.game !== child.game) throw new TypeError(`${shows.name} shows another game than ${child.game.name}`)
    const home = yield* Effect.scope
    const session = open<E, R, S>(child, yield* Effect.context<never>(), {
      ...rest, role: "authority", ...(!shows && { maxTold }), ...(maxPrediction !== undefined && { maxPrediction })
    })
    const listed = session.program.compiled.actions
    const wire = sessionProtocol({
      game: session.program.name, rules: compiled.version, dt, maxPlayers: places,
      ...(maxPrediction !== undefined && { maxPrediction })
    })
    const rate = Math.round(1 / dt)
    const window = maxPrediction ?? defaultWindow, budget = Math.max(inputBudget, window * 2)
    const allowance = pause === undefined ? 0 : Math.ceil(pause.seconds * rate)
    if (pause !== undefined && (!Number.isSafeInteger(allowance) || allowance < 1)) {
      throw new RangeError("Expected a pause of a positive number of seconds")
    }
    /** Without the option nobody has any time to pause, so nothing ever holds. */
    const holding = pauses(allowance, rate, window)
    const attached: Attached[] = []
    let links = 0
    let broadcast = session.confirmed.tick
    /**
     * Everybody with a place, in the order they came, each with the newest tick that had run by then. A player is in no
     * tick up to there.
     */
    const there = new Map<string, { readonly as: Standing; readonly since: number }>()
    /** The next number to name somebody by. It only goes up, so nobody is ever taken for a player who left. */
    let unused = saved.next
    const stand = (player: string, as: Standing) => {
      // Who comes into the match does so behind those who are in it.
      if (there.get(player)?.as === "coming") there.delete(player)
      there.set(player, { as, since: session.progress().predicted })
      return player
    }
    /** Players whom a link speaks for, or who wait for one to come back. */
    const held = new Set<string>()
    /** What each player did, until the match takes it in. Somebody who comes back over another link goes on behind it. */
    const deeds = new Map<string, Deeds>()
    /** Beats of the match so far, which go on while it stands still. */
    let beats = 0
    /** The players of a key without a link, and the last beat that they stay. */
    const waiting = new Map<string, { readonly players: Mine; readonly until: number }>()
    /** Who is in the match and who of them is here, as of the newest tick, so a change is enrolled once. */
    let enrolled: readonly Present[] = members(session.confirmed.players)
    /** The same, as the peers were told it last. */
    let announced = enrolled
    /** Why the match ended. Its next tick can never run, so nobody is left waiting for one. */
    let ended: Cause.Cause<Transport.Failure | TickFailed | E> | undefined

    /** The first player whom nobody has, or a new one while there is a place. */
    const free = () => {
      const found = [...there.keys()].find(player => !held.has(player)) ??
        (there.size < places ? stand(String(unused++), "coming") : undefined)
      if (found !== undefined) held.add(found)
      return found
    }

    /** Let go of a player, who leaves the match with the next tick. One that nobody has played yet stays as it is. */
    const release = (player: string) => {
      held.delete(player)
      const { confirmed, predicted } = session.progress()
      for (const [tick, did] of deeds.get(player)?.leave(confirmed, predicted) ?? []) session.line.add(tick, player, did)
      deeds.delete(player)
      if (there.get(player)?.as !== "bot") there.delete(player)
    }

    /** The players of this key have waited long enough. */
    const forsake = (key: string) => {
      for (const { player } of waiting.get(key)?.players ?? []) release(player)
      waiting.delete(key)
    }

    /** Add players until there are as many as the room keeps. Whoever comes next takes the first of them. */
    const refill = () => {
      const coming = [...there].flatMap(([player, { as }]) => as === "coming" ? [player] : [])
      // Somebody who is on their way has a place already, so theirs is the first to be filled.
      for (let short = fill - there.size + coming.length; short > 0; short--) stand(coming.shift() ?? String(unused++), "bot")
    }

    /** A link speaks for this player from here on. */
    const begin = (voice: Voice) => {
      const { player } = voice
      if (there.get(player)?.as !== "player") stand(player, "player")
      // Somebody who comes back is still in the ticks that are open, so what they send for those counts.
      voice.since = Math.max(session.confirmed.tick, there.get(player)?.since ?? 0)
    }

    const { roster } = session.confirmed
    for (const { key, players } of saved.keys) {
      const back = players.filter(({ player }) => roster.includes(player) && !held.has(player))
      if (back.length === 0) continue
      for (const { player } of back) held.add(player)
      waiting.set(key, { players: back, until: grace })
    }
    // Nobody comes back for the others, so no more of them stay than the room keeps.
    const spare = roster.filter(player => !held.has(player)).slice(0, Math.max(0, fill - held.size))
    for (const player of roster) if (held.has(player) || spare.includes(player)) stand(player, held.has(player) ? "player" : "bot")
    refill()

    /** Forget what a link sent ahead for a member, unless another link already speaks for it. */
    const hush = (player: string) => {
      if (linked(player)) return
      session.line.withdraw(player)
      deeds.get(player)?.withdraw(session.progress().predicted)
    }

    /**
     * Give a link the players for the seats it wants, as far as there are places, and take back the others. Somebody who
     * comes back gets the players they had, by seat where the seats are the same, and by their order where not.
     */
    const seat = (peer: Attached, before: Mine = []) => {
      const { voices } = peer
      if (!peer.live) return
      const wanted = [...new Set(peer.ask.seats)].slice(0, peer.guest.players)
      const gone = voices.filter(({ seat }) => !wanted.includes(seat))
      const kept = voices.filter(voice => !gone.includes(voice))
      for (const { player } of gone) release(player)
      const came: Voice[] = []
      const same = before.filter(({ seat }) => wanted.includes(seat)), others = before.filter(one => !same.includes(one))
      for (const seat of wanted) {
        if (kept.some(voice => voice.seat === seat)) continue
        const back = same.find(one => one.seat === seat) ?? others.shift()
        const player = back?.player ?? free()
        if (player === undefined) continue
        came.push({ seat, player, since: Infinity, from: undefined })
      }
      for (const { player } of others) release(player)
      if (gone.length + came.length === 0) return
      peer.voices = [...kept, ...came].sort((a, b) => a.seat - b.seat)
      peer.news = true
      if (!peer.parts) came.forEach(begin)
      for (const { player } of gone) hush(player)
    }

    const mineOf = ({ voices }: Attached): Mine => voices.map(({ seat, player }) => ({ seat, player }))

    /**
     * A broken link stops being spoken to, and is closed so that the other end learns of it and can come back. Only
     * the scope that served it takes the peer off the list. What it sent ahead goes with it, unless another link
     * already speaks for the same member. The players of a key wait for it.
     */
    const drop = (peer: Attached, why?: Refused) =>
      Effect.suspend(() => {
        if (!peer.live) return Effect.void
        peer.live = false
        Deferred.doneUnsafe(peer.over, Effect.void)
        const { voices, connection, guest: { key } } = peer
        if (key !== undefined && voices.length > 0) waiting.set(key, { players: mineOf(peer), until: beats + grace })
        else for (const { player } of voices) release(player)
        for (const { player } of voices) hush(player)
        return Effect.ensuring(
          why === undefined ? connection.close : part(connection, why),
          Effect.sync(() => Deferred.doneUnsafe(peer.gone, Effect.void))
        )
      })

    /** Let go of the link of this key, whose players then wait. A link that takes nothing holds nobody up. */
    const letGo = (key: string, why: Refused) =>
      Effect.forEach(attached.filter(({ guest, live }) => live && guest.key === key), peer =>
        Effect.forkIn(drop(peer, why), home, { startImmediately: true, uninterruptible: true }), { discard: true })

    /** Every link learns that the match is over. */
    const finish = Effect.suspend(() => Effect.forEach([...attached], peer =>
      drop(peer, new Refused({ reason: "closed", detail: "The match is over" })), { concurrency: "unbounded", discard: true }))

    /**
     * Take the frames of a peer for one tick. A frame submitted for somebody else is dropped: the authority checks last.
     * So is one of a player who has left. So is one for a tick no honest peer has reached, because its prediction stays
     * within the window of a tick confirmed here, and a frame that was kept would hold memory until the match got there.
     */
    const absorb = (peer: Attached, packet: string) => {
      peer.received++
      if (++peer.burst > budget) throw pressure("inbound")
      const ask = wire.receiveAsk(match, packet)
      if (ask !== undefined) {
        if (ask.order > peer.ask.order) peer.ask = { ...ask, seats: ask.seats ?? peer.ask.seats ?? [] }
        peer.news = true
        return
      }
      if (peer.showing?.hear(packet)) return
      const got = wire.receiveGot(match, packet)
      // The last answers come after the start has gone out.
      if (got !== undefined) return peer.parts?.hear(got)
      const { tick, frames, after } = wire.receiveInput(match, packet, peer.guest.players)
      const { confirmed } = session
      if (Math.abs(tick - confirmed.tick) >= lateness || peer.ticks.has(tick)) return
      // It has come, also when it is too early to count, so nothing waits for it.
      peer.ticks.add(tick)
      if (tick > confirmed.tick + window) return
      const speaking = peer.voices.filter(({ player, since }) => tick > since && Object.hasOwn(frames, player))
      if (speaking.length > 0) peer.heard = Math.max(peer.heard, tick)
      for (const voice of speaking) hear(peer, voice, tick, frames[voice.player]!, after)
    }

    const hear = (peer: Attached, voice: Voice, tick: number, sent: Frame, after: number | undefined) => {
      // A peer spreads what its wheel turned over its frames, so whatever one frame claims beyond a full step is dropped.
      const frame = honest(sent)
      const { confirmed } = session, { player: from } = voice
      voice.from = Math.min(voice.from ?? tick, tick)
      if (!deeds.has(from)) deeds.set(from, new Deeds(window, lateness))
      const now = deeds.get(from)!.take(tick, frame, confirmed.tick, peer, after)
      if (tick > confirmed.tick) return session.line.submit(tick, from, now)
      // Its tick is settled and stays as it was. What the newest frame holds is what the player holds now, so the open
      // ticks are predicted from it. What the player did once still happens, in an open tick.
      if (tick === peer.heard) session.line.hold(from, frame)
      if (frame.turned === undefined) return
      // A turn of the wheel happened once too. Turns add up, so they need not wait for a tick of their own. A commit has
      // room for one late frame a tick, so only the axes that the game lists may add up like this.
      const turned = turnedIn(frame, listed)
      if (turned !== undefined) session.line.add(session.progress().predicted + 1, from, turned)
    }

    /** The links that have got the start of the match. */
    const started = () => attached.filter(({ parts }) => !parts)
    /** Whether a link speaks for this member. */
    const linked = (player: string) => attached.some(peer => peer.live && !peer.parts && peer.voices.some(voice => voice.player === player))

    /** Leave one packet for a peer's writer. A link that has fallen a whole queue behind will not catch up. */
    const post = (peer: Attached, packet: Packet) => {
      if (!peer.live) return Effect.void
      if (!Queue.offerUnsafe(peer.outbox, packet)) return drop(peer)
      peer.sent++
      return Effect.void
    }

    /** What a machine starts from, and all the geometry that it names. */
    const startNow = () => {
      const props = encodeProps(session.program.compiled, child.session.props)
      const { text, geometry } = written(session.program, session.confirmed)
      return { props, text, geometry: [...geometry, ...geometryIn(props)] }
    }
    /**
     * Send a link what it lacks of the match, and with the last of that the start. The commit is only written when it can be
     * the one to start from. When the match has made more by then, that goes ahead too.
     */
    const load = (peer: Attached, parts: Sending) => Effect.gen(function*() {
      if (parts.waited() > patience * rate) return yield* drop(peer)
      const start = parts.near ? startNow() : undefined
      if (start) parts.want(duesOf(session.confirmed, peer.voices.map(({ player }) => player), start.geometry))
      for (const packet of parts.packets()) yield* post(peer, packet)
      if (!start || !parts.near || !peer.live) return
      peer.parts = undefined
      peer.voices.forEach(begin)
      peer.news = false
      yield* post(peer, wire.start(match, {
        seed: session.confirmed.seed, props: start.props, checkpoint: start.text,
        mine: mineOf(peer),
        ...(holding.now && { pause: holding.now })
      }))
    })

    /** Attach one link: what it lacks, the start packet, then every confirmed tick until the scope closes. */
    const attach = (connection: Transport.Connection, guest: Guest) =>
      Effect.gen(function*() {
        if (ended !== undefined) {
          yield* connection.close
          return yield* Effect.fail(closed())
        }
        const { key, players, playing, wait } = guest
        const showing = shows?.begin(match), parts = showing ? undefined : new Sending(new Set(guest.holds))
        const peer: Attached = {
          connection, guest, name: key === undefined ? `link ${++links}` : `key ${key}`, voices: [],
          outbox: yield* Queue.dropping<Packet>(sendCapacity), over: Deferred.makeUnsafe(), gone: Deferred.makeUnsafe(),
          parts, showing, stuck: 0, ticks: new Set(), burst: 0, sent: 0, received: 0, heard: 0, live: true,
          // The start of the match says whom it plays and whether it stands still. Without one, the next beat does.
          news: showing !== undefined,
          ask: { order: 0, frozen: false, seats: playing }
        }
        // The newest link of a key is the one that counts, and an older one may not know yet that it broke.
        if (key !== undefined) {
          yield* letGo(key, new Refused({ reason: "closed", detail: "Somebody with the same key has joined since" }))
        }
        yield* Effect.acquireRelease(Effect.sync(() => {
          attached.push(peer)
          const before = key === undefined ? undefined : waiting.get(key)
          if (before !== undefined) waiting.delete(key!)
          seat(peer, before?.players)
        }), () => Effect.andThen(drop(peer), Effect.sync(() => {
          const at = attached.indexOf(peer)
          if (at >= 0) attached.splice(at, 1)
        })))
        if (!wait && players > 0 && playing.length > 0 && peer.voices.length === 0) {
          const full = new Refused({ reason: "full", detail: "Every place in the match is taken" })
          yield* drop(peer, full)
          return yield* Effect.fail(full)
        }
        if (parts) yield* load(peer, parts)
        // A link that breaks and a packet that makes no sense end this peer alone, never the match.
        const guard = (work: Effect.Effect<never, Transport.Failure>) =>
          Effect.forkScoped(Effect.catchCause(Effect.raceFirst(work, Deferred.await(peer.over)), () => drop(peer)), {
            startImmediately: true
          })
        const read = yield* guard(Effect.forever(Effect.flatMap(listen(connection), packet =>
          Effect.sync(() => absorb(peer, packet)))))
        // It takes all that waits in one go, so a link that accepts at once has everything by the end of the tick.
        const write = yield* guard(Effect.forever(Effect.flatMap(Queue.take(peer.outbox), connection.send), {
          disableYield: true
        }))
        yield* Effect.addFinalizer(() => Fiber.interruptAll([read, write]))
        return peer
      })

    const host: Host<E, R, S> = {
      session,
      rate,
      get peers() {
        return attached.map(({ voices, outbox, sent, received, heard, live }) => Object.freeze({
          players: Object.freeze(voices.map(({ player }) => player)),
          sent, received, heard, live, queued: Queue.sizeUnsafe(outbox)
        }))
      },
      get paused() { return holding.paused },
      enter: (connection, guest) => Effect.scoped(Effect.flatMap(attach(connection, guest), ({ gone }) => Deferred.await(gone))).pipe(
        // A link that broke before the match had started on it ended like any other.
        Effect.catchTag("TransportFailure", () => Effect.void)
      ),
      expel: (key, why) => Effect.andThen(letGo(key, why), Effect.sync(() => forsake(key))),
      close: Effect.suspend(() => {
        ended ??= Cause.fail(closed())
        return finish
      }),
      closed: () => ended !== undefined,
      owners() {
        const all = new Map<string, { readonly key: string | undefined; readonly here: boolean }>()
        for (const [key, { players }] of waiting) for (const { player } of players) all.set(player, { key, here: false })
        for (const { live, parts, voices, guest: { key } } of attached) {
          if (live) for (const { player } of voices) all.set(player, { key, here: !parts })
        }
        return all
      },
      saved() {
        const { roster } = session.confirmed
        const keys = new Map(Array.from(waiting, ([key, { players }]) => [key, players]))
        for (const peer of attached) if (peer.live && peer.guest.key !== undefined) keys.set(peer.guest.key, mineOf(peer))
        return {
          next: unused,
          keys: Array.from(keys, ([key, players]) => ({ key, players: players.filter(({ player }) => roster.includes(player)) }))
            .filter(({ players }) => players.length > 0)
        }
      },
      advance: Effect.gen(function*() {
        if (ended !== undefined) return yield* Effect.failCause(ended)
        // Let every reader take what has already arrived, so a host that runs ticks back to back still hears its peers.
        yield* Effect.yieldNow
        beats++
        // A machine that has not taken its last view yet needs the newest one next, and not every one between.
        const busy = new Set(shows && attached.filter(({ outbox }) => Queue.sizeUnsafe(outbox) > 0))
        for (const [key, { until }] of [...waiting]) if (beats > until) forsake(key)
        // Whoever left makes a place for somebody who waits for one, so every link is asked in every beat.
        for (const peer of attached) {
          seat(peer)
          if (!peer.live || !peer.parts) continue
          // What cannot be sent ends this link, and never the match.
          yield* Effect.catchDefect(load(peer, peer.parts), cause => Effect.andThen(
            Effect.logError(`${match} could not send a machine what it lacks`, cause), drop(peer)))
        }
        // A pause is announced before the commits of this beat, which would let a peer predict past the tick it names.
        // So are new players, whose frames their machine can send as soon as it knows them.
        const asking = started().flatMap(({ live, voices, name, ask }) =>
          live && voices.length > 0 && ask.frozen ? [{ players: voices.map(({ player }) => player), machine: name }] : [])
        const changed = holding.beat(asking, session.confirmed.tick)
        for (const peer of started()) {
          if (!changed && !peer.news) continue
          peer.news = false
          yield* post(peer, wire.link(match, { asked: peer.ask.order, mine: mineOf(peer), pause: holding.now }))
        }
        for (const peer of attached) peer.burst = 0
        const { confirmed, predicted } = session.progress(), next = predicted + 1, rests = next > holding.at
        for (const { ticks } of attached) {
          // They are in the order in which they came, so those behind the first one that is recent are recent too, or soon go.
          for (const tick of ticks) {
            if (tick > confirmed - lateness) break
            ticks.delete(tick)
          }
        }
        for (const [player, those] of deeds) {
          for (const [tick, did] of those.due(confirmed, predicted, rests ? undefined : next)) session.line.add(tick, player, did)
        }
        if (rests) yield* session.rest(home)
        else {
          refill()
          // Whoever came or left since the last tick is in the match or out of it from this tick on.
          const players = [...there].flatMap(([id, { as }]) => as === "coming" ? [] : [{ id, here: linked(id) }])
          if (!alike(players, enrolled)) session.line.enroll(next, enrolled = players)
          // A player with no live link is neutral, not predicted: a peer that left holds nothing down. Nor is there
          // anything to wait for from a player whose machine does not know them yet.
          const speaking = new Set(attached.flatMap(({ live, voices }) => live
            ? voices.flatMap(({ player, from }) => from !== undefined && next >= from ? [player] : []) : []))
          for (const { id } of players) if (!speaking.has(id)) session.line.submit(next, id, neutral)
          yield* session.tick({}, home)
        }
        const heard = Object.fromEntries(started().flatMap(({ voices, heard }) =>
          voices.map(({ player }) => [player, heard] as const)))
        if (shows) {
          for (const peer of attached) {
            if (!peer.live) continue
            if (busy.has(peer)) {
              if (++peer.stuck > lateness) yield* drop(peer)
              continue
            }
            peer.stuck = 0
            // What cannot be shown ends this link, and never the match.
            yield* Effect.catchDefect(Effect.suspend(() => Effect.forEach(
              peer.showing!.due(session.confirmed as State, peer.voices.map(({ player }) => player)), packet => post(peer, packet), { discard: true }
            )), cause => Effect.andThen(Effect.logError(`${match} could not show a machine what it may know`, cause), drop(peer)))
          }
          broadcast = session.confirmed.tick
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
          for (const peer of started()) yield* post(peer, packet)
        }
        // Let every writer hand over what its link can take, so a tick is on its way when this returns.
        yield* Effect.yieldNow
      }).pipe(Effect.onError(cause => {
        if (ended !== undefined || Cause.hasInterruptsOnly(cause)) return Effect.void
        ended = cause
        return finish
      }))
    }
    return host
  })
}

/** Advance a match at its rate until it ends, and log why it did. */
export const paced = <E, R>(
  { rate, advance, room }: { readonly rate: number; readonly advance: Effect.Effect<void, E, R>; readonly room: string },
  options: Tick.Options = {}
): Effect.Effect<never, E, R> => Effect.tapCause(
  drive(Tick.fixed(rate), options, Effect.as(advance, true)) as Effect.Effect<never, E, R>,
  cause => Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.logError(`The match in ${room} ended`, cause)
)
