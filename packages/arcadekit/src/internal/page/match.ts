/**
 * A session held by a node of a page: opened with the node, advanced once per beat, and closed with it.
 *
 * The page reads and hears only what the session has confirmed. A view draws what it predicts.
 */
import * as Cause from "effect/Cause"
import type * as Context from "effect/Context"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Option from "effect/Option"
import * as Scope from "effect/Scope"
import { type Frame, neutral } from "../../input/frame.js"
import type { Mapping } from "../../input/map.js"
import type * as Message from "../../Message.js"
import type * as Policy from "../../Policy.js"
import type { Id as PlayerId, Info } from "../../Player.js"
import type { Id as SeatId } from "../../Seat.js"
import type { Recording } from "../../replay/recording.js"
import type { Contract, View } from "../../replication/model.js"
import { type Peer, receive } from "../../replication/peer.js"
import { type Client, join as joinMatch } from "../../server/SessionHost.js"
import { type Asked, Transport } from "../../Session.js"
import type { TickFailed } from "../errors.js"
import { compiledOf, encodeProps, type Shape, stepOf } from "../kernel/game.js"
import type { Link, Paused, Seat, State } from "../kernel/records.js"
import { type Child, open, type Running } from "../kernel/session.js"
import { type Signal, signalOf } from "../node/cell.js"
import { placeOf } from "../node/look.js"
import { Channel, type Live, type View as Nodes } from "../node/tree.js"

/** What a page can change of a session while it runs. Each is read before every beat. */
export interface Following<out R = never> {
  /** Stop the clock. A match that others share asks its room to pause it for everybody, and the host decides. */
  readonly frozen?: Effect.Effect<boolean, never, R>
  /** How many players sit at this machine. Raising it admits one, and lowering it lets one leave. Local sessions only. */
  readonly seats?: Effect.Effect<number, never, R>
  /** What `Input.map` makes of this machine's frames before the session is sent them. */
  readonly input?: Effect.Effect<Mapping, never, R>
}

/** A seat of this machine and the player it plays in a match. */
export interface Playing {
  readonly seat: SeatId
  readonly player: Info
}

/** What a page knows of any session it holds. */
interface Holding {
  /** How the session stands with its room. A session of this machine alone is `live` from the start. */
  readonly link: Effect.Effect<Link>
  /** The stations of this machine, and the player each one plays. */
  readonly seats: Effect.Effect<readonly Seat<PlayerId>[]>
  /** The confirmed tick. */
  readonly tick: Effect.Effect<number>
  /** @internal */
  readonly "~arcadekit/Match": Live
}

/** A match a page shows but does not run. */
export interface Watched<out S, out V, out O> extends Holding {
  /** The newest view received. Nothing, while the room has not answered or once the link is lost. */
  readonly model: Effect.Effect<Option.Option<View<S, V, O>>>
}

/**
 * What a page knows of a session it holds. All but `predicted` is confirmed, so no rollback takes it back.
 *
 * There is no game to read while the room has not answered, and none once the link is lost.
 */
export interface Match<out S extends Shape = Shape> extends Holding {
  /** Ask the root of the game something. */
  readonly read: <A>(what: (root: S["root"]) => A | Effect.Effect<A, never, any>) => Effect.Effect<Option.Option<A>>
  /** The same question about the tick the player is shown, which a rollback may still change. */
  readonly predicted: <A>(what: (root: S["root"]) => A | Effect.Effect<A, never, any>) => Effect.Effect<Option.Option<A>>
  /** What the game `shows`. */
  readonly model: Effect.Effect<Option.Option<S["model"]>>
  /** The game announces this. A page hears it once, when it is confirmed. */
  readonly heard: <M extends Message.Any>(message: M & (M["Type"] extends S["sent"] ? unknown : never)) => Signal<M["Type"]>
  /** The players of the match, in slot order. */
  readonly players: Effect.Effect<readonly PlayerId[]>
  /** The confirmed tick as text, for `resume` of a later session. */
  readonly checkpoint: Effect.Effect<Option.Option<string>>
  /** The seats of this machine that play, and whom. One that waits for its room is not in it. */
  readonly mine: Effect.Effect<readonly Playing[]>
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
export interface Held<E = never, R = never> {
  readonly node: Live
  readonly name: string
  readonly link: Link
  /** The simulation this machine runs. A replicated match has none, and neither has one whose room is silent. */
  readonly running: Running<E, R> | undefined
  /** The actions the game listens to. */
  readonly listens: ReadonlySet<string>
  /** What the frames of this machine were when they reached the session. */
  given: Readonly<Record<string, Frame>>
  /** The seats that play here, and whom. It is the same list until that changes. */
  readonly mine: readonly Playing[]
  readonly follow: () => void
  readonly steer: (frame: Frame, seat: number) => Frame
  /** One tick. It answers with what the page is to hear. */
  readonly advance: Effect.Effect<readonly Effect.Effect<void>[], TickFailed | E, Scope.Scope | R>
  /** The player at this machine who speaks for it: the one a click in its view is of. */
  readonly speaker: () => PlayerId
  /** What a view draws, or nothing while there is no game. */
  readonly shown: (past?: State) => Shown | undefined
  /** The earlier commit that is drawn right now, when a development tool asked for one. */
  readonly past: State | undefined
  /** The moment that a node of the page asks about. It may be blending from the last tick, or want only what is confirmed. */
  readonly asked: (what: "now" | "confirmed") => Moment | undefined
}

export class Matches<E, R> {
  readonly byPath = new Map<string, Held<E, R>>()
  all() {
    return [...this.byPath.values()]
  }
}

/** One commit of a session, for whoever draws it. */
export interface Moment {
  readonly tick: number
  readonly model: unknown
  readonly game?: Nodes<unknown>
}
/** What a session shows at one moment. `before` is the tick before this one, as it was shown then. */
export interface Shown {
  readonly seats: readonly Seat<PlayerId>[]
  readonly now: Moment
  readonly confirmed: Moment
  readonly before?: { readonly now: Moment; readonly confirmed: Moment } | undefined
}

/** A session that a node adds: of a game this machine runs, or of a view it is sent. */
export type Opened = Child & { readonly view?: undefined }
  | { readonly view: Contract<unknown, unknown, unknown>; readonly session: Child["session"]; readonly game?: undefined }

/** What a room is told of the session that wants to join it. */
function asked({ game, view, session }: Opened, seats: number): Asked {
  return {
    seats, game: game ? game.name : view.name,
    props: game ? encodeProps(compiledOf(game), session.props) : {}
  }
}

export function held<E, R>(
  host: MatchHost<E, R>, node: Live, opened: Opened, live: Following<any>
): Match {
  const { services, dt, policies, record: keep, stations, matches } = host
  const { session: plan, game, view } = opened
  // A page beats all its sessions at once, so it cannot run one that wants another rate.
  if (game) stepOf(game, dt)
  const path = placeOf(node)
  const channels = new Map<string, Channel>()
  const channel = (tag: string) => {
    const found = channels.get(tag) ?? new Channel()
    channels.set(tag, found)
    return found
  }
  let link: Link = { room: plan.room ?? null, status: "connecting", member: null }
  let running: Running<E, R> | undefined
  let client: Client<E, R> | undefined
  let peer: Peer<unknown, unknown, unknown> | undefined
  /** The view of this beat. Packets arrive between beats, so a frame never sees it change. */
  let projected: ReturnType<Peer<unknown, unknown, unknown>["latest"]> | undefined
  /** Which station of this machine plays the member the room gave it. */
  let talks = 0
  /** Done once the link has ended, which is what leaves the room. */
  const over = Deferred.makeUnsafe<void>()
  let steer: Mapping | undefined
  let frozen = plan.frozen
  /** How many stations of this machine play in a match of its own. */
  let seated = plan.seats
  let before: Shown["before"]
  let latest: Pick<Shown, "now" | "confirmed"> | undefined

  const options = { record: keep, dt, ...(policies.length > 0 && { policies }) }

  function look() {
    if (projected) {
      const now = { tick: projected.tick, model: projected }
      latest = { now, confirmed: now }
    } else if (running) latest = { now: running.state, confirmed: running.confirmed }
    else latest = undefined
  }

  /** The room keeps its answer, so nothing retries by itself. It hears that this peer has gone. */
  function ended(status: "lost" | "desynced", reason: string) {
    Deferred.doneUnsafe(over, Effect.void)
    link = { room: link.room, status, member: link.member, reason }
    running = undefined
    client = undefined
    peer = undefined
    projected = undefined
    before = undefined
    latest = undefined
  }

  const joinRoom = Effect.scoped(Effect.gen(function*() {
    const transport = yield* Transport
    const room = plan.room ?? ""
    if (view) {
      // A replicated session says how many stations want to play, and none of them is a spectator.
      const given = yield* transport.join(room, asked(opened, plan.seats))
      const made = yield* receive(view, given.connection, {
        match: room, player: given.member, signature: given.signature ?? "", dt,
        ...(plan.lead !== undefined && { lead: plan.lead })
      })
      peer = made
      projected = made.latest()
      talks = given.seat ?? 0
      link = { room, status: "live", member: given.member }
      look()
      return yield* Effect.raceFirst(made.run, Deferred.await(over))
    }
    const given = yield* transport.join(room, asked(opened, stations.length))
    const joined = yield* joinMatch(game, given.connection, {
      ...options, match: room, player: given.member,
      ...(given.signature !== undefined && { signature: given.signature }),
      ...(given.maxPlayers !== undefined && { maxPlayers: given.maxPlayers }),
      ...(given.maxPrediction !== undefined && { maxPrediction: given.maxPrediction })
    })
    client = joined
    running = joined.session
    talks = given.seat ?? 0
    link = { room, status: "live", member: given.member }
    look()
    return yield* Deferred.await(over)
  })).pipe(Effect.catchCause(cause => Effect.sync(() => {
    if (Cause.hasInterruptsOnly(cause)) return
    const error = Cause.squash(cause)
    ended((error as { readonly _tag?: string } | null)?._tag === "Desync" ? "desynced" : "lost", String(error))
  })))

  if (game && plan.mode === "local") {
    // A checkpoint may belong to another game. That leaves the match closed and says why, and the page goes on.
    try {
      running = open<E, R>(opened, services, options)
      link = { room: null, status: "live", member: seated > 0 ? stations[0]!.player : null }
    } catch (cause) {
      link = { room: null, status: "rejected", member: null, reason: cause instanceof Error ? cause.message : String(cause) }
    }
  } else host.fork(node, joinRoom)
  look()
  before = latest

  /** Copy the pause of a shared match to its link, which is where a page reads it. */
  const tell = (paused: Paused | undefined) => {
    if (paused === link.paused) return
    const { paused: _, ...rest } = link
    link = { ...rest, ...(paused && { paused }) }
  }

  const heard = (now: Running<E, R>) =>
    now.drain().map(({ tag, message }) => channel(tag).tell(message) as Effect.Effect<void>)
  const lost = (cause: Cause.Cause<unknown>) => {
    const error = Cause.squash(cause)
    ended((error as { readonly _tag?: string } | null)?._tag === "Desync" ? "desynced" : "lost", String(error))
  }

  // A shared match speaks for one station of this machine: the one that plays the member the room gave it.
  const speaker = () => (stations[talks] ?? stations[0]!).player

  const advance: Held<E, R>["advance"] = Effect.gen(function*() {
    before = latest
    let facts: readonly Effect.Effect<void>[] = []
    const own = () => match.given[speaker()] ?? neutral
    if (peer) {
      projected = peer.latest()
      const sent = yield* Effect.exit(peer.send(own()))
      if (Exit.isFailure(sent)) lost(sent.cause)
      else tell(peer.paused)
    } else if (client && running) {
      const now = running, outcome = yield* Effect.exit(client.advance(own()))
      // What the session confirmed before its link broke has happened, so the page hears it all the same.
      facts = heard(now)
      if (Exit.isFailure(outcome)) lost(outcome.cause)
      else tell(client.paused)
    } else if (running) {
      yield* running.tick(match.given, yield* Effect.scope)
      facts = heard(running)
    }
    look()
    return facts
  })

  let mine: readonly Playing[] = Object.freeze([])
  /** A seat plays once its player is in the tick that is shown, because only that tick knows the slot. */
  const playing = () => {
    const there = running?.state.players ?? [], now = seatsNow().flatMap(({ seat, player }) => {
      const found = there.find(({ id }) => id === player)
      return found ? [{ seat, player: found }] : []
    })
    if (now.length !== mine.length || now.some(({ seat, player }, i) => seat !== mine[i]!.seat || player.id !== mine[i]!.player.id || player.slot !== mine[i]!.player.slot)) {
      mine = Object.freeze(now.map(({ seat, player: { id, slot } }) =>
        Object.freeze({ seat, player: Object.freeze({ id, slot }) }))) as readonly Playing[]
    }
    return mine
  }

  const seatsNow = (): readonly Seat<PlayerId>[] => {
    if (plan.mode === "local") return stations.slice(0, seated)
    const member = peer ? peer.player : client?.player
    return member === null || member === undefined ? [] : [{ seat: talks, player: member as PlayerId }]
  }

  const moment: Held<E, R>["asked"] = what => {
    const { earlier, agreed } = node.tree
    return match.past ?? (earlier && before ? before : latest)?.[agreed ? "confirmed" : what]
  }

  const match: Held<E, R> = {
    node, name: game ? game.name : view.name,
    listens: new Set(game ? compiledOf(game).actions.keys()
      : Object.values(view.input ?? {}).map(({ id }) => id)),
    given: {},
    get link() { return link },
    get running() { return running },
    get mine() { return playing() },
    follow() {
      const ask = <A>(effect: Effect.Effect<A, never, any> | undefined) =>
        effect && node.tree.read(node.parent!, () => effect)
      steer = ask(live.input)
      frozen = ask(live.frozen) ?? plan.frozen
      const seats = ask(live.seats)
      if (seats !== undefined && seats !== seated && plan.mode === "local" && running) {
        running.seat(seats)
        if ((seats > 0) !== (seated > 0)) link = { ...link, member: seats > 0 ? stations[0]!.player : null }
        seated = seats
      }
      if (plan.mode === "local") running?.freeze(frozen)
      else (client ?? peer)?.freeze(frozen)
    },
    steer: (frame, seat) => steer ? steer["~arcadekit/Mapping"](frame, seat) : frame,
    advance, speaker, asked: moment,
    get past() { return node.tree.past?.get(path) },
    shown(past = match.past) {
      if (!latest) return undefined
      const seats = seatsNow()
      return past ? { seats, now: past, confirmed: past } : { seats, ...latest, before }
    }
  }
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
    model: Effect.sync(() => Option.map(Option.fromUndefinedOr(moment("confirmed")), ({ model }) => model)),
    heard(message) {
      if (game && !compiledOf(game).emits.has(message.tag)) {
        throw new TypeError(`${game.name} does not list ${message.tag} in emits`)
      }
      return signalOf(channel(message.tag))
    },
    players: Effect.sync(() => (running?.confirmed.roster ?? []) as readonly PlayerId[]),
    seats: Effect.sync(seatsNow),
    mine: Effect.sync(playing),
    tick: Effect.sync(() => latest?.confirmed.tick ?? 0),
    checkpoint: Effect.sync(() => Option.fromUndefinedOr(running?.checkpoint())),
    recording: Effect.sync(() => Option.fromUndefinedOr(running?.recording())),
    "~arcadekit/Match": node
  }
}
