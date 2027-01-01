/**
 * The authority of a match that people come to and leave, on a server.
 *
 * A machine that joins greets the room: it says what it wants to play, with how many people, and who it is. `greet` reads
 * that. The server checks the pass with whatever it knows people by, and then lets the caller in with `admit` or says no
 * with `refuse`. An app writes no packet of its own for any of it.
 *
 * `admit` names a caller by a key that only the server knows, such as an account. The same key gets the same players back
 * for as long as `grace` keeps them, so coming back after a broken link is the same call as coming for the first time.
 */
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import type { Unknown } from "../Known.js"
import { InvalidCheckpoint, type Refusal, Refused, type TickFailed } from "../internal/errors.js"
import { room as roomFormat } from "../internal/formats.js"
import { type Closed, compiledOf, type Game, type Placement, type ServicesOf, type Shape } from "../internal/kernel/game.js"
import { declare } from "../internal/kernel/session.js"
import { type Greeting, receiveGreeting } from "../internal/kernel/wire.js"
import { overheard, registered } from "../internal/sources.js"
import type { Info } from "../Player.js"
import type * as Policy from "../Policy.js"
import type { Recording } from "../replay/recording.js"
import type * as Tick from "../Tick.js"
import { listen } from "../transport/connection.js"
import * as Transport from "../transport/Transport.js"
import { authority, type Host, paced, part, type Saved } from "./authority.js"

/** A machine that has said what it wants, and has been promised nothing yet. */
export interface Caller {
  /** The room it asks for, for a server that has several. */
  readonly room: string
  /** The game it wants to play, by name. */
  readonly game: string
  /** The props it would open the game with. They come from a client, so decode them before you use them. */
  readonly props: Schema.Json
  /** What it says of itself, which is the `pass` of `Session.room`, or null. It comes from a client too. */
  readonly pass: Schema.Json | null
  /** How many people there want to play. Zero wants to watch. */
  readonly seats: number
  /** Tell it why not, and close the link. The `detail` is for a developer to read. */
  readonly refuse: (reason: Exclude<Refusal, "geometry">, detail?: string) => Effect.Effect<void>
  /** @internal */
  readonly "~arcadekit/Caller": { readonly connection: Transport.Connection; readonly greeting: Greeting }
}

export interface Admission {
  /**
   * Who it is, as only the server knows it, such as an account. The same key gets the same players back within `grace`,
   * and a newer link takes the place of an older one. Without a key nobody can come back, so the players leave with the
   * link. It never leaves the server, and it is never what the client says it is.
   */
  readonly key?: string
  /**
   * At most this many players, and zero to let it watch. By default as many as it has seats that want to play, so set it
   * where one machine shall not take every place. In a game with `authority: "server"` it is one by default, because
   * somebody who gets two players can see for both sides.
   */
  readonly players?: number
  /** Let it watch while the match is full and play as soon as there is a place. It is refused as `full` otherwise. */
  readonly wait?: boolean
}

export interface Options<E = never, R = never> {
  /** What callers ask for. A caller that asks for another room is refused. */
  readonly name: string
  /**
   * What chance follows from, for a match that shall be the same each time, such as in a test. Without it a match of a game
   * with `authority: "server"` gets a secret that nobody can guess, and another one begins with 1.
   *
   * Leave it out where players must not learn what is hidden. All numbers of nodes and all random draws of such a game
   * come from it, and a page can try a number after the other until one fits what it sees. The room logs a warning then.
   */
  readonly seed?: number
  /**
   * Keep at least this many players in the match. Nobody is at the controls of those whom nobody has taken, so a bot can
   * play. The next caller takes over the first of them as it stands.
   */
  readonly fill?: number
  /**
   * Whose the first places are, by slot, for a lobby that has already given them away. They wait `grace` for the callers
   * with these keys, and nobody else gets them. A null leaves the place free, and a key that is there twice has two.
   */
  readonly reserve?: readonly (string | null)[]
  /** How many seconds a player stays after the link of a caller with a key broke. Zero by default. */
  readonly grace?: number
  /**
   * What `save` gave, to go on from there. The players of each key wait `grace` for it. `seed` and `reserve` have no
   * effect then, nor have `props` on nodes that are in the match already.
   */
  readonly resume?: string
  /** How many ticks a machine may predict ahead of the confirmed one. Twelve by default. */
  readonly maxPrediction?: number
  /**
   * How many ticks to hold a tick open for a frame that has not arrived. Half of `maxPrediction` by default, and one in a
   * game with `authority: "server"`, where a player whose frame is late does not hold up the others.
   */
  readonly confirmationDelay?: number
  /**
   * How many packets a second each page gets at most, in a game with `authority: "server"`. Without it a page gets one for
   * each tick.
   *
   * The match and the pages still run every tick. A page runs ahead on the rules between two packets, so its own player
   * feels the same, and it learns a little later what others do. `packets: 20` takes a room at 60 ticks a second a good
   * deal less time and traffic, which is worth it with many players. For a small match leave it out.
   */
  readonly packets?: number
  /** Let players pause the match for everybody. `seconds` is what each has for the whole match, however often they ask. */
  readonly pause?: { readonly seconds: number }
  /** What the server does when the game announces something. */
  readonly policies?: readonly Policy.Authority<E, R>[]
  /** Record every tick, for a replay. */
  readonly record?: boolean
}

/** A player of the match, as the server knows them. */
export interface Member extends Info {
  /** Whether a link speaks for them now. */
  readonly here: boolean
  /** Whose player it is, or null when nobody has taken it or when they came without a key. */
  readonly key: string | null
}

/** A match that runs on this machine for others. */
export interface Room<E = never, R = never, out S extends Shape = Shape> {
  readonly name: string
  /** Ticks a second, as the game has it. */
  readonly rate: number
  /** The players of the newest tick, by slot. */
  readonly members: Effect.Effect<readonly Member[]>
  /** Ask the root of the game something, as of the confirmed tick. */
  readonly read: <A>(what: (root: S["root"]) => A | Effect.Effect<A, Unknown, any>) => Effect.Effect<A>
  /**
   * Let a caller in, and serve it until its link ends. Interrupting it ends the link. It fails for a caller that cannot be
   * in the match, which has been told why by then.
   */
  readonly admit: (caller: Caller, admission?: Admission) => Effect.Effect<void, Refused>
  /** The players of this key leave on the next tick, and its link is refused as `denied`. */
  readonly drop: (key: string) => Effect.Effect<void>
  /** Tell the game a `Message.authority` on the next tick, as a policy does. */
  tell(message: S["heard"]): Effect.Effect<void>
  /** One tick, for a test or a server with a clock of its own. Once it has failed, the match is over and every link closed. */
  readonly advance: Effect.Effect<void, TickFailed | E, R>
  /** The confirmed match and the keys of its players, as text for `resume`. Keep it as secret as the keys are. */
  readonly save: Effect.Effect<string>
  /** What `Replay.run` takes, when `record` is on. There are no keys in it. */
  readonly recording: Effect.Effect<Option.Option<Recording>>
}

/** What one machine may send before it is let in fits in one packet, and nothing in it is believed. */
const callerOf = (connection: Transport.Connection, greeting: Greeting): Caller => Object.freeze({
  room: greeting.room, game: greeting.game, props: greeting.props, pass: greeting.pass,
  seats: new Set(greeting.seats).size,
  refuse: (reason: Refusal, detail?: string) => part(connection, new Refused({ reason, ...(detail !== undefined && { detail }) })),
  "~arcadekit/Caller": { connection, greeting }
})

/**
 * Read who is at the other end of a link and what they want. It fails for one that does not speak this protocol, and
 * tells it so when it is only of another version.
 *
 * It waits for as long as the other end says nothing, so a server on the open internet gives it a timeout.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Room } from "arcadekit/server"
 * import type { Transport } from "arcadekit/transport"
 *
 * const Pass = Schema.Struct({ token: Schema.String })
 * declare const accountOf: (token: string) => Effect.Effect<string, "unknown">
 *
 * // Run this for each socket.
 * export const enter = Effect.fn(function*(room: Room.Room, connection: Transport.Connection) {
 *   const caller = yield* Room.greet(connection)
 *   const account = yield* Schema.decodeUnknownEffect(Pass)(caller.pass).pipe(
 *     Effect.flatMap(({ token }) => accountOf(token)), Effect.option
 *   )
 *   if (account._tag === "None") return yield* caller.refuse("denied")
 *   yield* room.admit(caller, { key: account.value, players: 2 })
 * })
 * ```
 *
 * @category Rooms
 * @since 1.0.0-alpha.3
 */
export const greet = (connection: Transport.Connection): Effect.Effect<Caller, Transport.Failure> =>
  Effect.flatMap(listen(connection), packet => Effect.suspend(() => {
    try {
      return Effect.succeed(callerOf(connection, receiveGreeting(packet)))
    } catch (cause) {
      const told = cause instanceof Refused ? part(connection, cause) : connection.close
      return Effect.andThen(told, Effect.fail(new Transport.Failure({ reason: "protocol", direction: "inbound", cause })))
    }
  }))

/** How many players a match has places for when its game does not say. */
const places = 16

const Text = Schema.fromJsonString(Schema.Struct({
  format: Schema.Literal(roomFormat),
  checkpoint: Schema.String,
  next: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  keys: Schema.Array(Schema.Struct({
    key: Schema.String, players: Schema.Array(Schema.Struct({ seat: Schema.Int, player: Schema.String }))
  }))
}))
const readText = Schema.decodeUnknownSync(Text)

function saved(text: string) {
  try {
    return readText(text)
  } catch (cause) {
    throw new InvalidCheckpoint({ cause })
  }
}

/** The places that are given away before anybody comes, as if their players had been there and lost their links. */
function reserved(places: readonly (string | null)[], fill: number): Saved {
  const keys = new Map<string, { readonly seat: number; readonly player: string }[]>()
  for (const [slot, key] of places.entries()) {
    if (key === null) continue
    if (key === "") throw new TypeError("Expected a key that names somebody")
    const players = keys.get(key) ?? []
    keys.set(key, [...players, { seat: players.length, player: String(slot) }])
  }
  return { next: Math.max(places.length, fill), keys: Array.from(keys, ([key, players]) => ({ key, players })) }
}

/**
 * Open a room for as long as the scope lives. Nobody is in it at first but the players that `fill` asks for. It runs no
 * tick by itself, so fork `pace` beside it. When the scope closes, every link is told that the room has closed.
 *
 * The game says how many players it is for and how fast it runs, with `players` and `rate`. A game that says neither has
 * 16 places and 60 ticks a second. `resume` fails with `InvalidCheckpoint` for a match of another game or version.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node } from "arcadekit"
 * import { Room } from "arcadekit/server"
 *
 * class Counter extends Node.Service<Counter>()("Counter", {
 *   make: Effect.gen(function*() {
 *     const ticks = yield* Node.state(0)
 *     yield* Node.process(ticks.update(n => n + 1))
 *     return { ticks: ticks.get }
 *   })
 * }) {}
 *
 * export const harbor = Effect.gen(function*() {
 *   const room = yield* Room.open(Node.simulation(Counter, { players: 4 }), { name: "harbor", fill: 4, grace: 30 })
 *   yield* Effect.forkScoped(Room.pace(room))
 *   return room
 * })
 * ```
 *
 * @category Rooms
 * @since 1.0.0-alpha.3
 */
export function open<S extends Shape, GR, E = never, R = never>(
  game: Game<S, GR> & Closed<GR>, options: Placement<S> & Options<E, R>
): Effect.Effect<Room<E, R, S>, InvalidCheckpoint, ServicesOf<Game<S, GR>> | Scope.Scope> {
  const {
    name, props, seed, fill = 0, grace = 0, reserve = [], resume, maxPrediction, confirmationDelay, packets, pause, policies, record
  } = options as Options<E, R> & { readonly props?: unknown }
  return overheard(Effect.gen(function*() {
    if (!Number.isSafeInteger(fill) || fill < 0) throw new RangeError("Expected `fill` to be a whole number of players")
    if (!Number.isFinite(grace) || grace < 0) throw new RangeError("Expected `grace` to be a number of seconds")
    const compiled = compiledOf(game), { version, players = places, rate = 60 } = compiled
    if (packets !== undefined) {
      if (!Number.isFinite(packets) || packets <= 0) throw new RangeError("Expected `packets` to be a positive number of packets a second")
      if (!compiled.authority) throw new TypeError(`${game.name} sends what happened in each tick. \`packets\` is for a game with \`authority: "server"\``)
    }
    if (fill > players) throw new RangeError(`${game.name} is for ${players} players, not ${fill}`)
    if (reserve.length > players) throw new RangeError(`${game.name} is for ${players} players, not ${reserve.length}`)
    const before = resume === undefined ? undefined : saved(resume)
    if (compiled.authority && seed !== undefined && !before) {
      yield* Effect.logWarning(`The room ${name} begins with a seed, and players can guess a number. ` +
        `So they can learn what ${game.name} hides. Leave out \`seed\` outside of tests`)
    }
    const host = yield* authority<E, R, S, GR>(
      declare(game as Game<S, GR>, "online", {
        room: name, props, seats: 0, ...(seed !== undefined && { seed }),
        ...(before ? { fill, resume: before.checkpoint } : { fill: Math.max(fill, reserve.length) })
      }),
      {
        match: name, places: players, fill, grace: Math.ceil(grace * rate), saved: before ?? reserved(reserve, fill),
        ...(maxPrediction !== undefined && { maxPrediction }),
        ...(confirmationDelay !== undefined && { confirmationDelay }), ...(packets !== undefined && { packets }), ...(pause && { pause }), ...(policies && { policies }),
        ...(record !== undefined && { record })
      }
    )
    yield* Effect.addFinalizer(() => host.close)
    yield* registered(host.session, name)
    return roomOf<E, R, S>(name, host, { name: game.name, version }, compiled.authority ? 1 : Infinity)
  })).pipe(Effect.catchDefect(cause => cause instanceof InvalidCheckpoint ? Effect.fail(cause) : Effect.die(cause)))
}

function roomOf<E, R, S extends Shape>(
  name: string, host: Host<E, R, S>, plays: { readonly name: string; readonly version: number },
  most: number
): Room<E, R, S> {
  const { session, rate } = host
  /** Why a caller cannot be in this match, whoever it is. */
  const unfit = (greeting: Greeting): Refused | undefined => {
    if (host.closed()) return new Refused({ reason: "closed", detail: "The match is over" })
    if (greeting.room !== name) return new Refused({ reason: "closed", detail: `This is the room ${name}, not ${greeting.room}` })
    if (greeting.game !== plays.name) return new Refused({ reason: "game", detail: `Expected ${plays.name}, not ${greeting.game}` })
    return greeting.rules === plays.version ? undefined
      : new Refused({ reason: "version", detail: `Expected version ${plays.version} of ${plays.name}, not ${greeting.rules}` })
  }
  return Object.freeze<Room<E, R, S>>({
    name,
    rate,
    members: Effect.sync(() => {
      const owners = host.owners()
      return Object.freeze(session.state.players.map(({ id, slot }) => {
        const { key = null, here = false } = owners.get(id) ?? {}
        return Object.freeze({ id: id as Info["id"], slot, here, key })
      }))
    }),
    read: what => Effect.sync(() => session.confirmed.game.read(what as never) as never),
    admit: (caller, { key, players = Math.min(most, caller.seats), wait = false } = {}) => Effect.suspend(() => {
      if (key === "") throw new TypeError("Expected a key that names somebody")
      if (!Number.isSafeInteger(players) || players < 0) throw new RangeError("Expected a whole number of players")
      const { connection, greeting } = caller["~arcadekit/Caller"], why = unfit(greeting)
      return why === undefined ? host.enter(connection, { key, players, wait, playing: greeting.seats, holds: greeting.holds })
        : Effect.andThen(part(connection, why), Effect.fail(why))
    }),
    drop: key => host.expel(key, new Refused({ reason: "denied", detail: "The room has let this machine go" })),
    tell: message => Effect.sync(() => session.submit(message)),
    advance: host.advance as Effect.Effect<void, TickFailed | E, R>,
    save: Effect.sync(() => JSON.stringify({ format: roomFormat, checkpoint: session.checkpoint(), ...host.saved() })),
    recording: Effect.sync(() => Option.fromUndefinedOr(session.recording()))
  })
}

/**
 * Run a room at the rate of its game. It returns only by failing, when the match ends, and it logs why before it does. A
 * tick that the machine is late for is dropped, so a match never runs faster than its rate.
 *
 * @category Rooms
 * @since 1.0.0-alpha.3
 */
export const pace = <E, R, S extends Shape>(
  { name, rate, advance }: Room<E, R, S>, options: Tick.Options = {}
): Effect.Effect<never, TickFailed | E, R> => overheard(paced({ room: name, rate, advance }, options))
