/**
 * The inside of a room, for tests of what only its host knows: the timeline, the peers and the packets. A test of what a
 * room does for a game opens a `Room` instead.
 */
import { type Context, Effect, Scope } from "effect"
import { Input, type Session } from "arcadekit"
import { Room } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { type InvalidCheckpoint, Refused } from "../dist/internal/errors.js"
import {
  type Closed, compiledOf, type Game, type Placement, type ServicesOf, type Shape
} from "../dist/internal/kernel/game.js"
import { declare, open, type OpenOptions } from "../dist/internal/kernel/session.js"
import { sessionProtocol, type Wire } from "../dist/internal/kernel/wire.js"
import { authority, type Host as Inside, type Options as HostOptions, type Peer } from "../dist/server/authority.js"
import { type Client as Joined, join as joinRoom, type JoinOptions } from "../dist/server/client.js"
import { Taking } from "../dist/server/parts.js"

export { sessionProtocol }

interface Playing {
  readonly room: string
  /** How many players there are from the start. One by default. */
  readonly seats?: number
  /** Keep at least this many. */
  readonly fill?: number
  readonly seed?: number
}

/** A game and how its match starts, for several machines. */
export interface Match<S extends Shape = Shape, R = never> extends Playing {
  readonly game: Game<S, R>
  readonly props?: unknown
}

export const many = <S extends Shape, R>(game: Game<S, R> & Closed<R>, options: Placement<S> & Playing): Match<S, R> =>
  ({ ...options, game: game as Game<S, R> })

/** One of several machines that run a match. The test plays the others, so it confirms the ticks itself. */
export const shared = <S extends Shape, R, E = never, R2 = never>(
  { game, seats = 1, fill = 0, ...rest }: Match<S, R>, options: OpenOptions<E, R2> = {}
): Effect.Effect<Session.Running<E, R2, S>, InvalidCheckpoint, ServicesOf<Game<S, R>>> =>
  Effect.contextWith(services => Effect.sync(() =>
    open<E, R2, S>(declare(game, "online", { ...rest, seats: Math.max(seats, fill) }), services as never, options))) as never

export interface Hosted<E = never, R = never, S extends Shape = Shape>
  extends Pick<Inside<E, R, S>, "session" | "rate" | "paused" | "close"> {
  readonly wire: Wire
  readonly peers: readonly (Peer & { readonly player: string | null })[]
  /** Attach a link that says no word first, for the player with this key. Without one it only watches. */
  readonly serve: (key: string | null, link: Transport.Connection, seats?: readonly number[]) => Effect.Effect<void, never, Scope.Scope>
  /**
   * Let the machine at the other end in when it greets, such as a page, with as many players as this. One by default. A
   * page that wants to play nobody only watches.
   */
  readonly meet: (key: string | null, link: Transport.Connection, players?: number) => Effect.Effect<void, never, Scope.Scope>
  /** Attach a link that says no word first and has no key, so its players leave with it. It may have as many as this. */
  readonly link: (link: Transport.Connection, options: { readonly players: number; readonly playing?: readonly number[] }) =>
    Effect.Effect<void, never, Scope.Scope>
  /** The players of this key leave the match, and their link is closed. */
  readonly leave: (key: string) => Effect.Effect<void>
  /** Who has a place in the match, by id, whether or not a link speaks for them. */
  readonly members: readonly string[]
  /** One tick, in which the test plays these players itself, over links of their own. */
  readonly advance: (frames?: Readonly<Record<string, Input.Frame>>) => Effect.Effect<void, Session.TickFailed | E, R>
}

interface Opening<E, R, G> extends Partial<Omit<HostOptions<E, R, G>, "saved" | "places">> {
  /** How many players the match has places for, when not as many as the game. */
  readonly maxPlayers?: number
}

/** The host of a match whose first players wait for the keys "0", "1" and so on, for as long as it takes. */
export function openHost<S extends Shape, GR, E = never, R = never>(
  { game, room, seats = 1, fill = 0, ...rest }: Match<S, GR>, options: Opening<E, R, Game<S, GR>> = {}
): Effect.Effect<Hosted<E, R, S>, never, ServicesOf<Game<S, GR>> | Scope.Scope> {
  const { maxPlayers, match: name = room, ...opened } = options
  const { version, players = 16 } = compiledOf(game), places = maxPlayers ?? Math.max(players, seats), keys = Array.from({ length: seats }, (_, i) => String(i))
  return Effect.gen(function*() {
    const home = yield* Effect.scope
    const inside = yield* authority<E, R, S, GR>(
      declare(game, "online", { ...rest, room, seats: 0, fill: Math.max(seats, fill) }),
      {
        fill, grace: Infinity, ...opened, places, match: name,
        saved: { next: Math.max(seats, fill), keys: keys.map(key => ({ key, players: [{ seat: 0, player: key }] })) }
      }
    )
    const wire = sessionProtocol({
      game: game.name, rules: version, dt: 1 / inside.rate, maxPlayers: places,
      ...(opened.maxPrediction !== undefined && { maxPrediction: opened.maxPrediction })
    })
    const enter = (
      key: string | null, link: Transport.Connection, playing: readonly number[], players = playing.length, holds?: readonly string[]
    ) => inside.enter(link, { key: key ?? undefined, players: key === null ? 0 : players, playing, wait: true, holds })
    const forked = (effect: Effect.Effect<void, Refused | Transport.Failure>) =>
      Effect.asVoid(Effect.forkScoped(Effect.ignore(effect), { startImmediately: true }))
    const serve: Hosted["serve"] = (key, link, seats = [0]) => forked(enter(key, link, key === null ? [] : seats))
    /** The players of the test by their keys, with how often each has said something, and the tick that a pause lets them run to. */
    const puppets = new Map<string, { readonly link: Transport.Connection; said: number }>()
    let until = Infinity
    const puppet = (key: string) => Effect.gen(function*() {
      const [here, there] = yield* Transport.pair({ capacity: 4096 })
      yield* serve(key, there)
      const taking = new Taking()
      yield* Effect.forkScoped(Effect.ignore(Effect.forever(Effect.flatMap(here.receive, packet => {
        if (typeof packet !== "string") return here.send(wire.got(name, taking.take(packet).got))
        const { _tag, pause } = JSON.parse(packet) as { readonly _tag: string; readonly pause?: { readonly at: number } | null }
        if (_tag === "Start" || _tag === "Link") until = pause?.at ?? Infinity
        return Effect.void
      }))))
      // It hears first whether the match stands still.
      for (let i = 0; i < 10; i++) yield* Effect.yieldNow
      return { link: here, said: 0 }
    })
    /** The player of a key. */
    const whose = (key: string) => [...inside.owners()].find(([, owner]) => owner.key === key)?.[0]
    const waiting = () => [...puppets].some(([key, { said }]) => {
      const player = whose(key), peer = inside.peers.find(({ live, players }) => live && players.includes(player!))
      return peer !== undefined && peer.received < said
    })
    return {
      session: inside.session, rate: inside.rate, close: inside.close, wire, serve,
      link: (link, { players, playing = [] }) => forked(inside.enter(link, { key: undefined, players, playing, wait: true })),
      leave: key => {
        puppets.delete(key)
        return inside.expel(key, new Refused({ reason: "denied", detail: "The test let go of them" }))
      },
      get members() { return [...inside.owners().keys()] },
      get paused() { return inside.paused },
      get peers() { return inside.peers.map(peer => ({ ...peer, player: peer.players[0] ?? null })) },
      meet: (key, link, players = 1) => forked(Effect.flatMap(Room.greet(link), caller => {
        const { seats, holds } = caller["~arcadekit/Caller"].greeting
        return enter(caller.seats === 0 ? null : key, link, seats, players, holds)
      })),
      advance: (frames = {}) => Effect.gen(function*() {
        for (const key of Object.keys(frames)) if (!puppets.has(key)) puppets.set(key, yield* Effect.provideService(puppet(key), Scope.Scope, home))
        const tick = inside.session.progress().predicted + 1
        if (tick <= until) {
          for (const [key, frame] of Object.entries(frames)) {
            const puppet = puppets.get(key)!
            yield* Effect.ignore(puppet.link.send(wire.input(name, tick, { [whose(key) ?? key]: frame })))
            puppet.said++
          }
        }
        for (let i = 0; waiting() && i < 50; i++) yield* Effect.yieldNow
        yield* inside.advance as Effect.Effect<void, Session.TickFailed | E, R>
      })
    } satisfies Hosted<E, R, S>
  }) as never
}

export interface Client<E = never, R = never, S extends Shape = Shape> extends Omit<Joined<E, R, S>, "tick" | "advance"> {
  readonly player: string | null
  /** The same as those of a room, for a frame of each seat or that of seat 0. */
  readonly tick: (frames?: Input.Frame | readonly Input.Frame[]) => ReturnType<Joined<E, R, S>["tick"]>
  readonly advance: (frames?: Input.Frame | readonly Input.Frame[]) => ReturnType<Joined<E, R, S>["advance"]>
}

/** Join a match over a link that its host serves already. */
export const joinHost = <S extends Shape, GR, E = never, R = never>(
  game: Game<S, GR>, link: Transport.Connection, options: JoinOptions<E, R>
): Effect.Effect<Client<E, R, S>, Transport.Failure | Refused, ServicesOf<Game<S, GR>> | Scope.Scope> =>
  Effect.map(Effect.contextWith((services: Context.Context<ServicesOf<Game<S, GR>>>) =>
    joinRoom<E, R, S, GR>(game, link, services, options)), client => ({
    session: client.session, wire: client.wire, freeze: client.freeze, play: client.play, settle: client.settle, lead: client.lead,
    get mine() { return client.mine },
    get player() { return client.mine[0]?.player ?? null },
    get paused() { return client.paused },
    tick: (frames = Input.neutral) => client.tick([frames].flat()),
    advance: (frames = Input.neutral) => client.advance([frames].flat())
  }))
