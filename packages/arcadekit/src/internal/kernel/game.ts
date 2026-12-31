/** What a game is, as data: the class of its root node, and what may enter and leave it. */
import type * as Effect from "effect/Effect"
import type * as Schema from "effect/Schema"
import type { Group } from "../../input/actions.js"
import type * as Message from "../../Message.js"
import type { OnServer } from "../../Node.js"
import { refuse } from "../geometry.js"
import { jsonOf } from "../json.js"
import type { Kind } from "../node/tree.js"
import { type Part, partsOf } from "../parts.js"
import { isFromPlayer } from "../said.js"

/** The types of a game. */
export interface Shape {
  /** What the root node offers. */
  readonly root: unknown
  readonly props: unknown
  /** What it `shows` to the program around it. */
  readonly model: unknown
  /** What it announces. */
  readonly sent: { readonly _tag: string }
  /** What the authority of a session may tell it. */
  readonly heard: { readonly _tag: string }
  /** What a player may tell it. */
  readonly plays: { readonly _tag: string }
  /** The ids of the actions it lists. */
  readonly listens?: string
}

/** Something has to exist above, by the name of its class. A program that leaves one of these open does not compile. */
export interface InScope<in out Name extends string> {
  readonly "~arcadekit/InScope": (_: Name) => Name
}
type NameOf<R> = R extends InScope<infer Name> ? Name : never

/** A game with every node in scope. Sessions, tests and pages take only this. Services may still be missing. */
export type Closed<R> = [NameOf<R>] extends [never] ? unknown
  : { readonly "~arcadekit/OutOfScope": { readonly [K in NameOf<R>]: "is not in scope" } }

/** `Node.simulation` makes one. A session runs it, and a page shows it. */
export interface Game<out S extends Shape = Shape, out R = unknown> {
  readonly name: string
  readonly "~arcadekit/Game": Compiled & { readonly shape?: S }
  readonly "~arcadekit/Requirements"?: (_: never) => R
}

export type ShapeOf<G> = G extends Game<infer S, unknown> ? S : never
type RequirementsOf<G> = G extends { readonly "~arcadekit/Requirements"?: (_: never) => infer R } ? R : never
type Provided<G> = unknown extends RequirementsOf<G> ? never : Exclude<RequirementsOf<G>, { readonly "~arcadekit/InScope": unknown }>
/** What the program that runs all of a game provides, such as `Physics2D.Engine` for a game with 2D bodies. */
export type ServicesOf<G> = Provided<G> extends infer R ? R extends OnServer<infer S> ? S : R : never
/** What a page provides for a game that a room runs: all but what only `Known.server` asks for. */
export type PageServicesOf<G> = Exclude<Provided<G>, OnServer<unknown>>

/** The props of a game, which are optional when all of them are. */
export type Placement<S extends Shape> = {} extends S["props"] ? { readonly props?: S["props"] }
  : { readonly props: S["props"] }
/** Options that hold the props of a game, optional when nothing in them has to be there. */
export type Args<S extends Shape, A> = {} extends S["props"] ? [options?: Placement<S> & A] : [options: Placement<S> & A]

type Codec = Schema.ConstraintCodec<unknown, unknown>

export interface Compiled {
  readonly kind: Kind
  readonly groups: readonly Group[]
  /** The ids of the actions its nodes listen to. */
  readonly actions: ReadonlySet<string>
  /** The messages it takes from a player, by tag. */
  readonly plays: ReadonlyMap<string, Message.FromPlayer>
  /** Buttons that no node may hold back. */
  readonly globals: ReadonlySet<string>
  readonly emits: ReadonlyMap<string, Message.Any>
  /** The messages it takes from the authority of the session. */
  readonly accepts: ReadonlyMap<string, Message.Any>
  readonly shows: { readonly model: Codec; readonly read: (root: never) => Effect.Effect<unknown> } | undefined
  /** How many players fit, when the game says so. */
  readonly players: number | undefined
  /** Ticks a second, when the game says so. */
  readonly rate: number | undefined
  /** Machines with another one are refused. */
  readonly version: number
  /**
   * Who runs all of it. Without one every machine does. With `"server"` a page has only what its players may know, and the
   * random numbers and the ids of the nodes come from a secret, so that those that a player sees say nothing about the others.
   */
  readonly authority: "server" | undefined
  /** The actions of which everybody who knows a player may know how that player holds them. */
  readonly shares: readonly Part[]
}

export interface Options {
  readonly input?: readonly Group[]
  readonly emits?: readonly Message.Any[]
  readonly accepts?: readonly Message.Any[]
  readonly shows?: Compiled["shows"]
  readonly players?: number
  readonly rate?: number
  readonly version?: number
  readonly authority?: "server"
  readonly shares?: readonly Group[]
}

const byTag = <M extends Message.Any>(messages: readonly M[], list: string): ReadonlyMap<string, M> => {
  const found = new Map(messages.map(message => [message.tag, message]))
  if (found.size !== messages.length) throw new TypeError(`Two messages in ${list} have the same tag`)
  return found
}

/** A whole number of at least one, or a refusal that names what was wrong. */
function whole(what: string, value: number, most = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < 1 || value > most) {
    throw new RangeError(`Expected ${what} to be a whole number from 1 to ${most}, not ${value}`)
  }
  return value
}

export function gameOf(
  kind: Kind, { input = [], emits = [], accepts = [], shows, players, rate, version = 1, authority, shares = [] }: Options
): Game {
  if (players !== undefined) whole("players", players)
  if (rate !== undefined) whole("rate", rate, 1_000_000)
  whole("version", version)
  if (authority !== undefined && authority !== "server") throw new RangeError(`Expected authority to be "server" or left out, not ${authority}`)
  const own = accepts.find(message => message.source === undefined)
  if (own) throw new TypeError(`${own.tag} is neither a Message.player nor a Message.authority, and nodes tell each other things with signals`)
  byTag(accepts, "accepts")
  if (shares.length > 0 && !authority) throw new TypeError('Everybody knows all of a game without `authority: "server"`, so there is nothing to share')
  if (shares.some(group => !input.includes(group))) throw new TypeError("A game shares only groups of actions that it lists in `input`")
  const declared = input.flatMap(group => Object.values(group)), actions = declared.flatMap(partsOf)
  const plays = accepts.filter(isFromPlayer), taken = plays.find(({ tag }) => [...declared, ...actions].some(({ id }) => id === tag))
  if (taken) throw new TypeError(`${taken.tag} is the name of an action and of a message. A frame has one entry for it`)
  return Object.freeze({
    name: kind.key,
    "~arcadekit/Game": Object.freeze({
      kind, groups: Object.freeze([...input]), shows, players, rate, version, authority,
      shares: Object.freeze(shares.flatMap(group => Object.values(group).flatMap(partsOf))), emits: byTag(emits, "emits"),
      accepts: byTag(accepts.filter(message => !isFromPlayer(message)), "accepts"),
      plays: byTag(plays, "accepts"),
      actions: new Set(actions.map(({ id }) => id)),
      globals: new Set(actions.flatMap(({ id, control }) => control._tag === "Button" && control.global ? [id] : []))
    })
  })
}

export function compiledOf(game: Game<Shape, unknown>): Compiled {
  const found = (game as Partial<Game> | undefined)?.["~arcadekit/Game"]
  if (!found) throw new TypeError("Expected a game of Node.simulation")
  return found
}

/** Refuse a message that the game does not take from a player, for a host that has one in hand. */
export function listed({ name, "~arcadekit/Game": { plays } }: Game<Shape, unknown>, message: { readonly _tag: string }) {
  const { _tag: tag } = message
  if (!plays.has(tag)) throw new TypeError(`${name} does not list ${tag} in accepts as a message of a player`)
  refuse(tag, message)
}

/** Refuse more players than the game has places for. */
export function crowd({ name, "~arcadekit/Game": { players } }: Game<Shape, unknown>, count: number) {
  if (players !== undefined && count > players) throw new RangeError(`${name} is for ${players} players, not ${count}`)
}

/**
 * Seconds a tick of this game stands for. A game that names its rate runs at no other one, so a clock that disagrees is
 * refused instead of playing the game too fast or too slow.
 */
export function stepOf({ name, "~arcadekit/Game": { rate } }: Game<Shape, unknown>, dt?: number): number {
  if (rate === undefined) return dt ?? 1 / 60
  if (dt !== undefined && Math.abs(dt * rate - 1) > 1e-9) {
    throw new RangeError(`${name} runs at ${rate} ticks a second, and this clock at ${Math.round(1 / dt)}`)
  }
  return 1 / rate
}

/** The props of a game as JSON, for a recording or a peer that joins. */
export function encodeProps({ kind }: Compiled, props: unknown): Schema.Json {
  return kind.props ? jsonOf(kind.props).encode(props) : props as Schema.Json
}

/** What `encodeProps` wrote, as the game reads it. */
export function decodeProps({ kind }: Compiled, props: Schema.Json): unknown {
  return kind.props ? jsonOf(kind.props).decode(props) : props
}
