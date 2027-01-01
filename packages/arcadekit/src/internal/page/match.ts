/**
 * A session held by a node of a page: opened with the node, advanced once per beat, and closed with it.
 *
 * The page reads and hears only what the session has confirmed. A view draws what it predicts. How a match runs is the
 * business of its driver, so nothing here asks whether it is at home or in a room once it is open.
 */
import * as Cause from "effect/Cause"
import * as Context from "effect/Context"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Option from "effect/Option"
import * as Scope from "effect/Scope"
import type { Unknown } from "../../Known.js"
import type { Frame } from "../../input/frame.js"
import type * as Message from "../../Message.js"
import type * as Policy from "../../Policy.js"
import { type Id as PlayerId, type Info, Me } from "../../Player.js"
import type { Id as SeatId } from "../../Seat.js"
import type { Recording } from "../../replay/recording.js"
import { attend } from "../../server/attend.js"
import { join as joinMatch } from "../../server/client.js"
import type { Beat } from "../../server/showing.js"
import { Transport } from "../../Session.js"
import { freeze } from "../data.js"
import { Refused, type TickFailed } from "../errors.js"
import { type Geometry, geometryIn } from "../geometry.js"
import { written } from "../kernel/checkpoint.js"
import { compiledOf, encodeProps, type Shape, stepOf } from "../kernel/game.js"
import type { Fact, Link, Seat, State } from "../kernel/records.js"
import { type Child, open, type Running } from "../kernel/session.js"
import type { Progress } from "../kernel/timeline.js"
import { greeting } from "../kernel/wire.js"
import { type Signal, signalOf } from "../node/cell.js"
import { placeOf } from "../node/look.js"
import { ask, askAgreed, Part, type Speaking, unlessLate } from "../node/part.js"
import { Channel, Current, type Echo, givenTo, Here, type Live, Plays, type View as Nodes } from "../node/tree.js"
import { alone, attended, type Driver, joined } from "./driver.js"
import { seatOf, unknownSeat } from "./seats.js"
import { Smoothing } from "./slip.js"
import { find, pathIn, sourceOf } from "./views.js"

/** What a page can change of a match while it runs. Each is read before every beat. */
export interface Following<out R = never> {
  /**
   * Which seats of this machine play. All of them by default, and none to watch. One that is added gets a player and the
   * player of one that is taken out leaves, at home and in a room. The room may say no to a seat, which then has no player.
   */
  readonly playing?: Effect.Effect<readonly SeatId[], never, R>
  /** Stop the clock. A match that others share asks its room to pause it for everybody, and the host decides. */
  readonly frozen?: Effect.Effect<boolean, never, R>
}

/** A seat of this machine and the player it plays in a match. */
export interface Playing {
  readonly seat: SeatId
  readonly player: Info
}

/**
 * What a page knows of a session it holds. All but `predicted` is confirmed, so no rollback takes it back.
 *
 * There is no game to read while the room has not answered, and none once the link is lost.
 */
export interface Match<out S extends Shape = Shape> {
  /** How this machine stands with the room. A match at home is `live` from the start. */
  readonly link: Effect.Effect<Link>
  /** The seats of this machine that play, and whom. One that waits for its room is not in it. */
  readonly mine: Effect.Effect<readonly Playing[]>
  /** The confirmed tick. */
  readonly tick: Effect.Effect<number>
  /**
   * Ask the root of the game something. What may not be known where this is asked is nothing, too: in the branch of a seat
   * by the player of that seat, and elsewhere by any one of those who sit at this machine. So is what is on its way: a mesh or
   * ground of which the room has told, and that has yet to get here.
   */
  readonly read: <A>(what: (root: S["root"]) => A | Effect.Effect<A, Unknown, any>) => Effect.Effect<Option.Option<A>>
  /** The same question about the tick the player is shown, which a rollback may still change. */
  readonly predicted: <A>(what: (root: S["root"]) => A | Effect.Effect<A, Unknown, any>) => Effect.Effect<Option.Option<A>>
  /** What the game `shows`, as far as it may be known where this is asked, and nothing while some of it is on its way. */
  readonly model: Effect.Effect<Option.Option<S["model"]>>
  /** The game announces this. A page hears it once, when it is confirmed. */
  readonly heard: <M extends Message.Any>(message: M & (M["Type"] extends S["sent"] ? unknown : never)) => Signal<M["Type"]>
  /** The players of the match in slot order, and whether a person is at the controls of each. */
  readonly players: Effect.Effect<readonly (Info & { readonly here: boolean })[]>
  /** How far this machine predicts ahead of its room, and how often it was wrong, such as for a network display. */
  readonly progress: Effect.Effect<Option.Option<Progress>>
  /** The confirmed tick as text, for `resume` of a later session. */
  readonly checkpoint: Effect.Effect<Option.Option<string>>
  /** Everything that happened so far, for a replay. Only a page that records has it. */
  readonly recording: Effect.Effect<Option.Option<Recording>>
  /** @internal */
  readonly "~arcadekit/Match": Live
}

export interface MatchHost<E, R> {
  readonly dt: number
  readonly policies: readonly Policy.Authority<E, R>[]
  readonly record: boolean
  readonly stations: readonly Seat<PlayerId>[]
  readonly fork: (node: Live, effect: Effect.Effect<unknown, unknown, any>) => void
  readonly closing: (effect: Effect.Effect<unknown>) => void
  readonly matches: Matches<E, R>
}

/** A session as somebody at this machine may see it. */
export interface Seen {
  readonly node: Live
  /** Its name in a frame. */
  readonly source: string
  /** The seats that play here, and whom. It is the same list until that changes. */
  readonly mine: readonly Playing[]
  /** What a view draws, or nothing while there is no game. */
  readonly shown: (past?: State) => Shown | undefined
  /** The earlier commit that is drawn right now, when a development tool asked for one. */
  readonly past: Moment | undefined
  /** The moment that a node of the page asks about. It may be blending from the last tick, or want only what is confirmed. */
  readonly asked: (what: "now" | "confirmed") => Moment | undefined
  /** What the signals of its game said since the last beat, and the tick that is confirmed. */
  readonly said: () => { readonly sure: readonly Echo[]; readonly guessed: readonly Echo[]; readonly settled: number } | undefined
  /** Hides that the page was wrong about where something is. It has something to hide only in a room of a game with `authority: "server"`. */
  readonly smoothing?: Smoothing
}

/** One session as the page drives it. In a game with `authority: "server"` this is all of it, which no node of the page may see. */
export interface Driven<E = never, R = never> extends Seen {
  readonly name: string
  readonly link: Link
  /** The simulation this machine runs. Such a game has none in a room, and nor has a match whose room is silent. */
  readonly running: Running<E, R> | undefined
  /** The messages that the match takes from a player, by tag. */
  readonly accepts: ReadonlyMap<string, Message.FromPlayer>
  /** The frame of each seat of this machine as it reaches the match. */
  given: readonly Frame[]
  readonly follow: () => void
  /** One tick. It answers with what the page is to hear. */
  readonly advance: Effect.Effect<readonly Effect.Effect<void>[], TickFailed | E, Scope.Scope | R>
  /**
   * The seat that a click in a view of the match is of: that of the player in whose branch the node is, when they sit
   * here, or else the first one that plays.
   */
  readonly speaker: (node: number, source: string) => SeatId
  /** How a node of the page sees it. What a seat follows as its `own` it sees as that seat, wherever the node is. */
  readonly seen: (by: Live, own?: boolean) => readonly Seen[]
  /** Every way in which it is seen here: by all who sit here, and by each of them. */
  readonly sides: () => readonly Seen[]
}

export class Matches<E, R> {
  readonly byPath = new Map<string, Driven<E, R>>()
  /** The geometry of the last match, for when this page comes back to it. The next match takes it, and drops that of another one. */
  kept: { readonly room: string | undefined; readonly game: string; readonly geometry: readonly Geometry[] } | undefined
  all() {
    return [...this.byPath.values()]
  }
  /** The one that goes by this name in a frame. */
  of(source: string) {
    return this.byPath.get(pathIn(source))
  }
}

/** One commit of a session, for whoever draws it. */
export interface Moment {
  readonly tick: number
  readonly model: unknown
  readonly game?: Nodes<unknown> | undefined
  /** What the room told of a game with `authority: "server"`. Each side of the match has a game of its own in it. */
  readonly told?: Beat
  /** Whether it is what the room told, and not what this machine makes of it. */
  readonly sure?: boolean
}
/** What a session shows at one moment. `before` is the tick before this one, as it was shown then. */
export interface Shown {
  readonly seats: readonly Seat<PlayerId>[]
  readonly now: Moment
  readonly confirmed: Moment
  readonly before?: { readonly now: Moment; readonly confirmed: Moment } | undefined
}

const nobody: readonly never[] = Object.freeze([])

export function held<E, R>(
  host: MatchHost<E, R>, node: Live, { game, session: plan }: Child, live: Following<any>
): Match {
  const { dt, policies, record: keep, stations, matches } = host
  // What is around the node that holds the match. A game knows no page, so it does not get whose branch of one it is in.
  const services = Context.omit(Me, Here, Plays)(givenTo(node) as Context.Context<any>) as Context.Context<never>
  const { name } = game, compiled = compiledOf(game)
  // A page beats all its sessions at once, so it cannot run one that wants another rate.
  stepOf(game, dt)
  const path = placeOf(node)
  const channels = new Map<string, Channel>()
  const channel = (tag: string) => {
    const found = channels.get(tag) ?? new Channel()
    channels.set(tag, found)
    return found
  }
  const at = { room: plan.room ?? null, member: null }
  let link: Link = { ...at, status: "connecting" }
  let driver: Driver<E, R> | undefined
  /** Done once the link has ended, which is what leaves the room. */
  const over = Deferred.makeUnsafe<void>()
  let before: Shown["before"]
  let latest: Pick<Shown, "now" | "confirmed"> | undefined
  const { kept } = matches
  matches.kept = undefined
  /** The geometry that this machine has of the match, until that runs. */
  let had = kept?.room === plan.room && kept?.game === name ? kept?.geometry : undefined
  /** Leave the geometry of the match for the next one, once. */
  function leave() {
    if (plan.mode === "local") return
    const geometry = driver?.running ? written(driver.running.program, driver.running.confirmed).geometry : driver?.holds ? [...driver.holds] : had
    had = undefined
    if (geometry) matches.kept = { room: plan.room, game: name, geometry }
  }

  const options = { record: keep, dt, ...(policies.length > 0 && { policies }) }
  const answer = <A>(effect: Effect.Effect<A, never, any> | undefined) =>
    effect && node.tree.read(node.parent!, () => effect)

  /** The seats that the page wants to play now. */
  const playing = (): readonly number[] => {
    const wanted = answer(live.playing)
    if (wanted === undefined) return stations.map(({ seat }) => seat)
    for (const seat of wanted) if (!stations.some(station => station.seat === seat)) throw unknownSeat(seat, stations.length)
    return wanted
  }

  /** What the signals said in this beat. The session hands it out once, and each side of the match hears its part. */
  let echoes: ReturnType<Running["echoes"]> | undefined

  function look() {
    const { running, told } = driver ?? {}
    if (told) {
      latest = { now: { tick: told.tick, model: undefined, told }, confirmed: { tick: told.sure, model: undefined, told, sure: true } }
    } else if (running) latest = { now: running.state, confirmed: running.confirmed }
    else latest = undefined
  }

  /** The room keeps its answer, so nothing retries by itself. It hears that this peer has gone. */
  function ended(cause: Cause.Cause<unknown>) {
    const error: unknown = Cause.squash(cause), { room, member } = link
    leave()
    Deferred.doneUnsafe(over, Effect.void)
    link = error instanceof Refused ? { room, member, status: "refused", reason: error.reason, detail: error.message }
      : { room, member, status: (error as { readonly _tag?: string } | null)?._tag === "Desync" ? "desynced" : "lost", reason: String(error) }
    driver = undefined
    before = undefined
    latest = undefined
  }

  const enter = (made: Driver<E, R>) => {
    driver = made
    had = undefined
    link = { ...at, status: "live" }
    tell()
    look()
  }

  const joinRoom = Effect.scoped(Effect.gen(function*() {
    const transport = yield* Transport
    const room = plan.room ?? "", connection = yield* transport.connect(room), props = encodeProps(compiled, plan.props)
    const geometry = [...geometryIn(props), ...had ?? []]
    // Nothing else is said until the room answers, so a link that keeps no order cannot mix this up.
    yield* connection.send(greeting({
      room, game: name, rules: compiled.version, props, pass: plan.pass ?? null, seats: playing(),
      holds: geometry.map(({ name }) => name)
    }))
    if (compiled.authority) {
      enter(attended(yield* attend(game, connection, services, {
        match: room, dt, geometry,
        loading(loading, holds) {
          had = [...holds]
          link = { ...at, status: "connecting", ...(loading && { loading }) }
        }
      })))
      return yield* Deferred.await(over)
    }
    const client = yield* joinMatch(game, connection, services, {
      ...options, match: room, geometry,
      loading(loading, came) {
        had = [...had ?? [], ...came]
        link = { ...at, status: "connecting", loading }
      }
    })
    enter(joined<E, R>(client as never))
    return yield* Deferred.await(over)
  })).pipe(Effect.catchCause(cause => Effect.sync(() => { if (!Cause.hasInterruptsOnly(cause)) ended(cause) })))

  /** Open the match on this machine, with these seats in it. */
  function start(seats: readonly number[]) {
    // A checkpoint may belong to another game. That leaves the match closed and says why, and the page goes on.
    try {
      enter(alone(open<E, R>({ game, session: { ...plan, stations: seats } }, services, options)))
    } catch (cause) {
      if (plan.resume === undefined) throw cause
      ended(Cause.fail(new Refused({ reason: "checkpoint", detail: cause instanceof Error ? cause.message : String(cause) })))
    }
  }

  /** Copy what the driver says of its room to the link, which is where a page reads it. */
  function tell() {
    if (link.status !== "live" || !driver) return
    const member = driver.mine[0]?.player ?? null, { paused, loading } = driver
    if (paused === link.paused && member === link.member && loading?.got === link.loading?.got && loading?.of === link.loading?.of) return
    link = { room: link.room, member, status: "live", ...(paused && { paused }), ...(loading && { loading }) }
  }

  /** What each side heard the game announce. */
  const told = (beat: Beat) => [...parts].flatMap(([seat, { eye }]) => (eye(beat)?.facts ?? nobody).map(({ tag, message }: Fact) =>
    channel(tag).tell(message, node => sideOf(node) === seat) as Effect.Effect<void>))
  const heard = (now: Running<E, R>) => now.drain().flatMap(({ tag, message, from }) => {
    if (!from) return [channel(tag).tell(message) as Effect.Effect<void>]
    return [...parts].map(([seat, { hear }]) => Effect.suspend(() => {
      const said = hear(from, message)
      return said ? channel(tag).tell(said.of, node => sideOf(node) === seat) as Effect.Effect<void> : Effect.void
    }))
  })

  const advance: Driven<E, R>["advance"] = Effect.gen(function*() {
    before = latest
    echoes = undefined
    const now = driver
    if (!now) return nobody
    // What fails on this machine alone is a mistake in the game, and the page stops. A match in a room may also lose its link.
    const outcome = yield* Effect.exit(now.advance(match.given))
    if (Exit.isFailure(outcome) && plan.mode === "local") return yield* Effect.failCause(outcome.cause as Cause.Cause<TickFailed | E>)
    // What the session confirmed before its link broke has happened, so the page hears it all the same.
    const facts = now.running ? heard(now.running) : now.told ? told(now.told) : nobody
    if (Exit.isFailure(outcome)) ended(outcome.cause)
    else tell()
    look()
    const beat = latest?.now.told
    if (beat) for (const { eye, seen } of parts.values()) seen.smoothing?.beat(eye(beat)?.corrected, dt)
    return facts
  })

  let mine: readonly Playing[] = nobody
  /** A seat plays once its player is in the tick that is shown, because only that tick knows the slot. */
  const whose = () => {
    const there = (driver?.told?.players ?? driver?.running?.state.players ?? nobody) as readonly { readonly id: string; readonly slot: number }[]
    const now = (driver?.mine ?? nobody).flatMap(({ seat, player }) => {
      const found = there.find(({ id }) => id === player)
      return found ? [{ seat: seat as SeatId, player: found }] : []
    })
    if (now.length !== mine.length || now.some(({ seat, player: { id, slot } }, i) =>
      seat !== mine[i]!.seat || id !== mine[i]!.player.id || slot !== mine[i]!.player.slot)) {
      mine = Object.freeze(now.map(({ seat, player: { id, slot } }) =>
        Object.freeze({ seat, player: Object.freeze({ id: id as PlayerId, slot }) })))
    }
    return mine
  }

  const seatsNow = () => (driver?.mine ?? nobody) as readonly Seat<PlayerId>[]

  const moment: Driven<E, R>["asked"] = what => {
    const { earlier, agreed } = node.tree
    return match.past ?? (earlier && before ? before : latest)?.[agreed ? "confirmed" : what]
  }

  const { shows } = compiled, drawn = new WeakMap<Nodes<unknown>, Option.Option<unknown>>(), agreed: typeof drawn = new WeakMap()
  /** What the game shows, read from what may be known of it. One commit can be drawn and confirmed, and only what is drawn may be late. */
  function modelOf(view: Nodes<unknown>, sure = false): Option.Option<unknown> {
    const models = sure ? agreed : drawn, read = () => Option.some(shows && freeze(view.ask(shows.read as never, sure)))
    const known = models.get(view) ?? (sure ? unlessLate(read) ?? Option.none() : read())
    models.set(view, known)
    return known
  }

  /**
   * The match as one seat may see it. Without a seat it is as all who sit here may see it together, for what is drawn
   * outside of their branches: everybody looks at that, so it shows nothing that one of them may not know.
   */
  function side(seat: number | undefined) {
    const part = new Part(() => seatsNow().flatMap(one => seat === undefined || one.seat === seat ? [one.player] : []))
    /** What the room told this side. A seat that nobody plays yet has been told nothing. */
    const eye = (beat: Beat) => {
      if (seat === undefined) return beat.of(undefined)
      const player = seatsNow().find(one => one.seat === seat)?.player
      return player === undefined ? undefined : beat.of(player)
    }
    const known = <M extends Moment>(all: M | undefined): M | undefined => {
      if (all?.told) {
        const game = eye(all.told)?.[all.sure ? "sure" : "view"]
        return Object.defineProperty({ ...all, game }, "model", { get: () => game && Option.getOrUndefined(modelOf(game, all.sure)), enumerable: true })
      }
      if (!all?.game) return all
      const { game: whole } = all
      // Most moments are never asked, so the part is made for one that is.
      return Object.defineProperties({ ...all }, {
        game: { get: () => part.of(whole), enumerable: true }, model: { get: () => Option.getOrUndefined(modelOf(part.of(whole))), enumerable: true }
      })
    }
    let own: readonly Playing[] = nobody, all = own
    const seen: Seen = {
      node, source: sourceOf(path, seat), smoothing: new Smoothing(),
      get mine() {
        const now = whose()
        if (now !== all) own = seat === undefined ? now : now.filter(one => one.seat === seat)
        all = now
        return own
      },
      shown(past) {
        const shown = match.shown(past)
        return shown && {
          seats: shown.seats, now: known(shown.now)!, confirmed: known(shown.confirmed)!,
          before: shown.before && { now: known(shown.before.now)!, confirmed: known(shown.before.confirmed)! }
        }
      },
      get past() { return known(match.past) },
      asked: what => known(moment(what)),
      said() {
        const beat = latest?.now.told
        if (beat) return { sure: eye(beat)?.echoes ?? nobody, guessed: eye(beat)?.guessed ?? nobody, settled: beat.sure }
        const said = match.said()
        const heard = (all: readonly Echo[], then?: Nodes<unknown>, now?: Nodes<unknown>) =>
          now ? all.flatMap(echo => part.heard(then, now, echo)) : nobody
        return said && {
          ...said, sure: heard(said.sure, before?.confirmed.game, latest?.confirmed.game),
          guessed: heard(said.guessed, before?.now.game, latest?.now.game)
        }
      }
    }
    /** A message is heard once it is confirmed. */
    const hear = <A>(from: Speaking, value: A) =>
      latest?.confirmed.game && part.hear(before?.confirmed.game, latest.confirmed.game, from, value)
    return { seen, hear, eye }
  }
  // A machine with one seat has one side, whatever branch asks.
  const several = stations.length > 1, sideOf = (by: Live) => several ? seatOf(by) : undefined
  const parts = new Map(compiled.authority
    ? [undefined, ...several ? stations.map(({ seat }) => seat) : []].map(seat => [seat, side(seat)] as const) : [])

  const match: Driven<E, R> = {
    node, name, source: path,
    said() {
      const now = driver?.running
      return now && { ...(echoes ??= now.echoes()), settled: now.confirmed.tick }
    },
    seen(by, own) {
      if (parts.size === 0) return [match]
      const seat = sideOf(by)
      return own && several && seat === undefined ? stations.map(({ seat }) => parts.get(seat)!.seen) : [parts.get(seat)!.seen]
    },
    sides: () => parts.size === 0 ? [match] : [...parts.values()].map(({ seen }) => seen),
    accepts: compiled.plays,
    given: [],
    get link() { return link },
    get running() { return driver?.running },
    get mine() { return whose() },
    follow() {
      const seats = playing()
      // Nobody has seen a match that has not run a tick, so it starts over with the seats that play from the first one on.
      if (plan.mode === "local" && driver?.running?.state.tick === (started ?? -1) && !same(seats, driver.mine)) start(seats)
      started = undefined
      if (!driver) return
      driver.play(seats)
      driver.freeze(answer(live.frozen) ?? false)
    },
    advance, asked: moment,
    speaker(id, source) {
      const now = latest?.now, games = now?.told ? now.told.all.map(({ view }) => view) : [now?.game]
      let at = games.flatMap(game => find(game, id)?.live ?? [])[0]
      while (at && !at.owner) at = at.parent
      const seats = seatsNow()
      return ((at && seats.find(({ player }) => player === at!.owner!.id)) ?? seats.find(({ seat }) => sourceOf(path, seat) === source) ??
        seats[0] ?? stations[0]!).seat as SeatId
    },
    get past() { return node.tree.past?.get(path) },
    shown(past = match.past) {
      if (!latest) return undefined
      const seats = seatsNow()
      return past ? { seats, now: past, confirmed: past } : { seats, ...latest, before }
    }
  }

  const same = (seats: readonly number[], now: Driver<E, R>["mine"]) =>
    seats.length === now.length && now.every(({ seat }) => seats.includes(seat))
  let started: number | undefined
  if (plan.mode === "local") {
    start(Array.from({ length: plan.seats }, (_, seat) => seat))
    if (live.playing) started = (driver as Driver<E, R> | undefined)?.running?.state.tick
  } else host.fork(node, joinRoom)
  before = latest
  matches.byPath.set(path, match)
  node.undo.push(() => {
    leave()
    if (matches.byPath.get(path) === match) matches.byPath.delete(path)
  })

  /** The moment as the node that asks may see it. */
  const here = (at: "now" | "confirmed") => Effect.map(Effect.serviceOption(Current), by =>
    match.seen(Option.getOrElse(by, () => node))[0]!.asked(at))
  const read = (at: "now" | "confirmed"): Match["read"] => what => Effect.map(here(at), asked => {
    if (at === "now") node.tree.suspect()
    if (!asked?.game) return Option.none()
    const tree = asked.game.tree.lease(asked.game)
    return asked.sure ? askAgreed(tree, tree.root, what as never) ?? Option.none() : ask(tree, tree.root, what as never)
  }) as never
  return {
    link: Effect.sync(() => link),
    read: read("confirmed"),
    predicted: read("now"),
    model: Effect.map(here("confirmed"), asked => Option.flatMap(Option.fromUndefinedOr(asked), ({ game, sure, model }) =>
      game && sure ? modelOf(game, sure) : Option.some(model))) as never,
    heard(message) {
      if (!compiled.emits.has(message.tag)) {
        throw new TypeError(`${name} does not list ${message.tag} in emits`)
      }
      return signalOf(channel(message.tag))
    },
    players: Effect.sync(() => (driver?.told?.players ?? driver?.running?.confirmed.players ?? nobody) as readonly (Info & { readonly here: boolean })[]),
    mine: Effect.sync(whose),
    tick: Effect.sync(() => latest?.confirmed.tick ?? 0),
    progress: Effect.sync(() => Option.fromUndefinedOr(driver?.running?.progress() ?? driver?.progress?.())),
    checkpoint: Effect.sync(() => Option.fromUndefinedOr(driver?.running?.checkpoint())),
    recording: Effect.sync(() => Option.fromUndefinedOr(driver?.running?.recording())),
    "~arcadekit/Match": node
  }
}
