/**
 * A session held by a node of a page: opened with the node, advanced once per beat, and closed with it.
 *
 * The page reads and hears only what the session has confirmed. A view draws what it predicts. How a match runs is the
 * business of its driver, so nothing here asks whether it is at home or in a room once it is open.
 */
import * as Cause from "effect/Cause"
import type * as Context from "effect/Context"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Option from "effect/Option"
import * as Scope from "effect/Scope"
import type { Frame } from "../../input/frame.js"
import type { Mapping } from "../../input/map.js"
import type * as Message from "../../Message.js"
import type * as Policy from "../../Policy.js"
import { type Id as PlayerId, type Info, Me } from "../../Player.js"
import type { Id as SeatId } from "../../Seat.js"
import type { Recording } from "../../replay/recording.js"
import type { Contract, View } from "../../replication/model.js"
import { mirror } from "../../replication/mirror.js"
import { receive } from "../../replication/peer.js"
import type { Projector } from "../../replication/session.js"
import { join as joinMatch } from "../../server/client.js"
import { type Joined, Transport } from "../../Session.js"
import { Refused, type TickFailed } from "../errors.js"
import { compiledOf, encodeProps, type Game, type Shape, stepOf } from "../kernel/game.js"
import type { Link, Seat, State } from "../kernel/records.js"
import { open, type Plan, type Running } from "../kernel/session.js"
import { greeting } from "../kernel/wire.js"
import { type Signal, signalOf } from "../node/cell.js"
import { placeOf } from "../node/look.js"
import { Channel, type Live, type View as Nodes } from "../node/tree.js"
import { alone, type Driver, joined, watched } from "./driver.js"
import { unknownSeat } from "./seats.js"
import { find } from "./views.js"

/** What a page can change of a match while it runs. Each is read before every beat. */
export interface Following<out R = never> {
  /**
   * Which seats of this machine play. All of them by default, and none to watch. One that is added gets a player and the
   * player of one that is taken out leaves, at home and in a room. The room may say no to a seat, which then has no player.
   */
  readonly playing?: Effect.Effect<readonly SeatId[], never, R>
  /** Stop the clock. A match that others share asks its room to pause it for everybody, and the host decides. */
  readonly frozen?: Effect.Effect<boolean, never, R>
  /** What `Input.map` makes of this machine's frames before the session is sent them. */
  readonly input?: Effect.Effect<Mapping, never, R>
  /** How many seats play, from the first on. Only for a match of `Session.local`. `playing` says which, in any match. */
  readonly seats?: Effect.Effect<number, never, R>
}

/** A seat of this machine and the player it plays in a match. */
export interface Playing {
  readonly seat: SeatId
  readonly player: Info
}

/** What a page knows of any match it holds. */
export interface Held {
  /** How this machine stands with the room. A match at home is `live` from the start. */
  readonly link: Effect.Effect<Link>
  /** The seats of this machine that play, and whom. One that waits for its room is not in it. */
  readonly mine: Effect.Effect<readonly Playing[]>
  /** The stations of this machine, and the player each one plays. */
  readonly seats: Effect.Effect<readonly Seat<PlayerId>[]>
  /** The confirmed tick. */
  readonly tick: Effect.Effect<number>
  /** @internal */
  readonly "~arcadekit/Match": Live
}

/** A match that this page sees only through a view of it, such as one with secrets. */
export interface Watched<out S, out V, out O> extends Held {
  /** What the player of this branch may know. Nothing, while the room has not answered or once the link is lost. */
  readonly view: Effect.Effect<Option.Option<View<S, V, O>>, never, Me>
  /** One for each player of this machine, or that of a spectator. For a node that draws the whole screen. */
  readonly views: Effect.Effect<readonly View<S, V, O>[]>
  /** The first of `views`. */
  readonly model: Effect.Effect<Option.Option<View<S, V, O>>>
}

/**
 * What a page knows of a session it holds. All but `predicted` is confirmed, so no rollback takes it back.
 *
 * There is no game to read while the room has not answered, and none once the link is lost.
 */
export interface Match<out S extends Shape = Shape> extends Held {
  /** Ask the root of the game something. */
  readonly read: <A>(what: (root: S["root"]) => A | Effect.Effect<A, never, any>) => Effect.Effect<Option.Option<A>>
  /** The same question about the tick the player is shown, which a rollback may still change. */
  readonly predicted: <A>(what: (root: S["root"]) => A | Effect.Effect<A, never, any>) => Effect.Effect<Option.Option<A>>
  /** What the game `shows`. */
  readonly model: Effect.Effect<Option.Option<S["model"]>>
  /** The game announces this. A page hears it once, when it is confirmed. */
  readonly heard: <M extends Message.Any>(message: M & (M["Type"] extends S["sent"] ? unknown : never)) => Signal<M["Type"]>
  /** The players of the match in slot order, and whether a person is at the controls of each. */
  readonly players: Effect.Effect<readonly (Info & { readonly here: boolean })[]>
  /** The confirmed tick as text, for `resume` of a later session. */
  readonly checkpoint: Effect.Effect<Option.Option<string>>
  /** Everything that happened so far, for a replay. Only a page that records has it. */
  readonly recording: Effect.Effect<Option.Option<Recording>>
}

export interface MatchHost<E, R> {
  readonly services: Context.Context<never>
  readonly dt: number
  readonly policies: readonly Policy.Authority<E, R>[]
  readonly record: boolean
  readonly stations: readonly Seat<PlayerId>[]
  readonly fork: (node: Live, effect: Effect.Effect<unknown, unknown, any>) => void
  readonly closing: (effect: Effect.Effect<unknown>) => void
  readonly matches: Matches<E, R>
}

/** One session as the page drives it. */
export interface Driven<E = never, R = never> {
  readonly node: Live
  readonly name: string
  readonly link: Link
  /** The simulation this machine runs. A replicated match has none, and neither has one whose room is silent. */
  readonly running: Running<E, R> | undefined
  /** The actions the game listens to. */
  readonly listens: ReadonlySet<string>
  /** The frame of each seat of this machine as it reaches the match. */
  given: readonly Frame[]
  /** The seats that play here, and whom. It is the same list until that changes. */
  readonly mine: readonly Playing[]
  readonly follow: () => void
  readonly steer: (frame: Frame, seat: number) => Frame
  /** One tick. It answers with what the page is to hear. */
  readonly advance: Effect.Effect<readonly Effect.Effect<void>[], TickFailed | E, Scope.Scope | R>
  /**
   * The seat that a click in a view of the match is of: that of the player in whose branch the node is, when they sit
   * here, or else the first one that plays.
   */
  readonly speaker: (node: number) => SeatId
  /** What a view draws, or nothing while there is no game. */
  readonly shown: (past?: State) => Shown | undefined
  /** The earlier commit that is drawn right now, when a development tool asked for one. */
  readonly past: State | undefined
  /** The moment that a node of the page asks about. It may be blending from the last tick, or want only what is confirmed. */
  readonly asked: (what: "now" | "confirmed") => Moment | undefined
}

export class Matches<E, R> {
  readonly byPath = new Map<string, Driven<E, R>>()
  all() {
    return [...this.byPath.values()]
  }
}

/** One commit of a session, for whoever draws it. */
export interface Moment {
  readonly tick: number
  readonly model: unknown
  readonly game?: Nodes<unknown>
  readonly views?: readonly View<unknown, unknown, unknown>[]
}
/** What a session shows at one moment. `before` is the tick before this one, as it was shown then. */
export interface Shown {
  readonly seats: readonly Seat<PlayerId>[]
  readonly now: Moment
  readonly confirmed: Moment
  readonly before?: { readonly now: Moment; readonly confirmed: Moment } | undefined
}

/** A match that a node adds: a game, a view of one, or a game that this page sees only through a view. */
export interface Opened {
  readonly session: Plan
  readonly game?: Game | undefined
  readonly view?: Contract<unknown, unknown, unknown> | undefined
  readonly through?: Projector<unknown> | undefined
}

const nobody: readonly never[] = Object.freeze([])

export function held<E, R>(
  host: MatchHost<E, R>, node: Live, opened: Opened, live: Following<any>
): Match & Watched<unknown, unknown, unknown> {
  const { services, dt, policies, record: keep, stations, matches } = host
  const { session: plan, view, through } = opened
  // What is shown of a room needs the game of a projection no more than any other peer does.
  const game = plan.mode === "replica" ? undefined : opened.game
  const { name } = game ?? view!
  // A page beats all its sessions at once, so it cannot run one that wants another rate.
  if (game) stepOf(game, dt)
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
  let steer: Mapping | undefined
  let before: Shown["before"]
  let latest: Pick<Shown, "now" | "confirmed"> | undefined

  const options = { record: keep, dt, ...(policies.length > 0 && { policies }) }
  const ask = <A>(effect: Effect.Effect<A, never, any> | undefined) =>
    effect && node.tree.read(node.parent!, () => effect)

  /** The seats that the page wants to play now. */
  const playing = (): readonly number[] => {
    const wanted = ask(live.playing)
    if (wanted === undefined) {
      const count = plan.mode === "local" ? ask(live.seats) ?? plan.seats : plan.mode === "replica" ? plan.seats : stations.length
      return Array.from({ length: count }, (_, seat) => seat)
    }
    for (const seat of wanted) if (!stations.some(station => station.seat === seat)) throw unknownSeat(seat, stations.length)
    return wanted
  }

  function look() {
    const { running, views } = driver ?? {}
    if (views) {
      const now = { tick: views[0]?.tick ?? 0, model: views[0], views }
      latest = { now, confirmed: now }
    } else if (running) latest = { now: running.state, confirmed: running.confirmed }
    else latest = undefined
  }

  /** The room keeps its answer, so nothing retries by itself. It hears that this peer has gone. */
  function ended(cause: Cause.Cause<unknown>) {
    const error: unknown = Cause.squash(cause), { room, member } = link
    Deferred.doneUnsafe(over, Effect.void)
    link = error instanceof Refused ? { room, member, status: "refused", reason: error.reason, detail: error.message }
      : { room, member, status: (error as { readonly _tag?: string } | null)?._tag === "Desync" ? "desynced" : "lost", reason: String(error) }
    driver = undefined
    before = undefined
    latest = undefined
  }

  const enter = (made: Driver<E, R>) => {
    driver = made
    link = { ...at, status: "live" }
    tell()
    look()
  }

  const joinRoom = Effect.scoped(Effect.gen(function*() {
    const transport = yield* Transport
    const room = plan.room ?? "", seats = playing(), { pass } = plan
    const props = game ? encodeProps(compiledOf(game), plan.props) : {}
    let given: Joined
    if ("connect" in transport) {
      given = { connection: yield* transport.connect(room) }
      // Nothing else is said until the room answers, so a link that keeps no order cannot mix this up.
      yield* given.connection.send(greeting({
        room, game: name, view: game === undefined, rules: game ? compiledOf(game).version : view!.version, props,
        pass: pass ?? null, seats
      }))
    } else {
      given = yield* transport.join(room, {
        seats: seats.length, playing: seats as readonly SeatId[], game: name, props, ...(pass !== undefined && { pass })
      })
    }
    const common = {
      match: room, ...(given.member !== undefined && { player: given.member }), signature: given.signature ?? ""
    }
    // A room that settled who plays has done so for good. In any other the seats that play are asked for on the link.
    const fixed = given.member === undefined ? undefined : given.seat ?? 0
    if (!game) {
      const peer = yield* receive(view!, given.connection, { ...common, dt, ...(plan.lead !== undefined && { lead: plan.lead }) })
      enter(watched(peer, fixed))
      return yield* Effect.raceFirst(peer.run, Deferred.await(over))
    }
    const client = yield* joinMatch(game, given.connection, {
      ...options, ...common,
      ...(given.maxPlayers !== undefined && { maxPlayers: given.maxPlayers }),
      ...(given.maxPrediction !== undefined && { maxPrediction: given.maxPrediction })
    })
    enter(joined<E, R>(client as never, fixed))
    return yield* Deferred.await(over)
  })).pipe(Effect.catchCause(cause => Effect.sync(() => { if (!Cause.hasInterruptsOnly(cause)) ended(cause) })))

  /** Open the match on this machine, with these seats in it. */
  function start(seats: readonly number[]) {
    // A checkpoint may belong to another game. That leaves the match closed and says why, and the page goes on.
    try {
      const running = open<E, R>({ game: game!, session: { ...plan, stations: seats } }, services, options)
      enter(alone(running, through && mirror(through, name)))
    } catch (cause) {
      if (plan.resume === undefined) throw cause
      ended(Cause.fail(new Refused({ reason: "checkpoint", detail: cause instanceof Error ? cause.message : String(cause) })))
    }
  }

  /** Copy what the driver says of its room to the link, which is where a page reads it. */
  function tell() {
    if (link.status !== "live" || !driver) return
    const member = driver.mine[0]?.player ?? null, { paused } = driver
    if (paused === link.paused && member === link.member) return
    link = { room: link.room, member, status: "live", ...(paused && { paused }) }
  }

  const heard = (now: Running<E, R>) =>
    now.drain().map(({ tag, message }) => channel(tag).tell(message) as Effect.Effect<void>)

  const advance: Driven<E, R>["advance"] = Effect.gen(function*() {
    before = latest
    const now = driver
    if (!now) return nobody
    // What fails on this machine alone is a mistake in the game, and the page stops. A match in a room may also lose its link.
    const outcome = yield* Effect.exit(now.advance(match.given))
    if (Exit.isFailure(outcome) && plan.mode === "local") return yield* Effect.failCause(outcome.cause as Cause.Cause<TickFailed | E>)
    // What the session confirmed before its link broke has happened, so the page hears it all the same.
    const facts = now.running ? heard(now.running) : nobody
    if (Exit.isFailure(outcome)) ended(outcome.cause)
    else tell()
    look()
    return facts
  })

  let mine: readonly Playing[] = nobody
  /** A seat plays once its player is in the tick that is shown, because only that tick knows the slot. */
  const whose = () => {
    const there: readonly Info[] = driver?.views?.flatMap(({ player }) => player ?? [])
      ?? driver?.running?.state.players as readonly Info[] | undefined ?? nobody
    const now = (driver?.mine ?? nobody).flatMap(({ seat, player }) => {
      const found = there.find(({ id }) => id === player)
      return found ? [{ seat: seat as SeatId, player: found }] : []
    })
    if (now.length !== mine.length || now.some(({ seat, player: { id, slot } }, i) =>
      seat !== mine[i]!.seat || id !== mine[i]!.player.id || slot !== mine[i]!.player.slot)) {
      mine = Object.freeze(now.map(({ seat, player: { id, slot } }) =>
        Object.freeze({ seat, player: Object.freeze({ id, slot }) })))
    }
    return mine
  }

  const seatsNow = () => (driver?.mine ?? nobody) as readonly Seat<PlayerId>[]

  const moment: Driven<E, R>["asked"] = what => {
    const { earlier, agreed } = node.tree
    return match.past ?? (earlier && before ? before : latest)?.[agreed ? "confirmed" : what]
  }

  const match: Driven<E, R> = {
    node, name,
    listens: new Set(game ? compiledOf(game).actions.keys()
      : Object.values(view!.input ?? {}).map(({ id }) => id)),
    given: [],
    get link() { return link },
    get running() { return driver?.running },
    get mine() { return whose() },
    follow() {
      steer = ask(live.input)
      const seats = playing()
      // Nobody has seen a match that has not run a tick, so it starts over with the seats that play from the first one on.
      if (plan.mode === "local" && driver?.running?.state.tick === (started ?? -1) && !same(seats, driver.mine)) start(seats)
      started = undefined
      if (!driver) return
      driver.play(seats)
      driver.freeze(ask(live.frozen) ?? plan.frozen)
    },
    steer: (frame, seat) => steer ? steer["~arcadekit/Mapping"](frame, seat) : frame,
    advance, asked: moment,
    speaker(id) {
      let at = find(latest?.now.game, id)?.live
      while (at && !at.owner) at = at.parent
      const now = seatsNow()
      return ((at && now.find(({ player }) => player === at.owner!.id)) ?? now[0] ?? stations[0]!).seat as SeatId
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
  node.undo.push(() => { if (matches.byPath.get(path) === match) matches.byPath.delete(path) })

  const read = (at: "now" | "confirmed"): Match["read"] => what => Effect.sync(() => {
    const commit = moment(at)?.game
    return commit ? Option.some(commit.read(what as never)) : Option.none()
  }) as never
  return {
    link: Effect.sync(() => link),
    read: read("confirmed"),
    predicted: read("now"),
    model: Effect.sync(() => Option.map(Option.fromUndefinedOr(moment("confirmed")), ({ model }) => model)) as never,
    heard(message) {
      if (game && !compiledOf(game).emits.has(message.tag)) {
        throw new TypeError(`${game.name} does not list ${message.tag} in emits`)
      }
      return signalOf(channel(message.tag))
    },
    players: Effect.sync(() => (driver?.running?.confirmed.players ?? nobody) as readonly (Info & { readonly here: boolean })[]),
    seats: Effect.sync(seatsNow),
    mine: Effect.sync(whose),
    view: Effect.map(Me, ({ id }) => Option.fromUndefinedOr(moment("confirmed")?.views?.find(({ player }) => player?.id === id))),
    views: Effect.sync(() => moment("confirmed")?.views ?? nobody),
    tick: Effect.sync(() => latest?.confirmed.tick ?? 0),
    checkpoint: Effect.sync(() => Option.fromUndefinedOr(driver?.running?.checkpoint())),
    recording: Effect.sync(() => Option.fromUndefinedOr(driver?.running?.recording())),
    "~arcadekit/Match": node
  }
}
