/** What a game is, as data: the class of its root node, and what may enter and leave it. */
import type * as Effect from "effect/Effect"
import type * as Schema from "effect/Schema"
import type { Group } from "../../input/actions.js"
import type * as Message from "../../Message.js"
import { freeze } from "../data.js"
import { jsonOf } from "../json.js"
import type { Kind } from "../node/tree.js"

/** The types of a game. */
export interface Shape {
  /** What the root node offers. */
  readonly root: unknown
  readonly props: unknown
  /** What it `shows` to a machine that does not run it. */
  readonly model: unknown
  /** What it announces. */
  readonly sent: { readonly _tag: string }
  /** What the authority of a session may tell it. */
  readonly heard: { readonly _tag: string }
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
/** What the program that runs a game provides, such as `Physics2D.Engine` for a game with 2D bodies. */
export type ServicesOf<G> = unknown extends RequirementsOf<G> ? never
  : Exclude<RequirementsOf<G>, { readonly "~arcadekit/InScope": unknown }>

/** The props of a game, which are optional when all of them are. */
export type Placement<S extends Shape> = {} extends S["props"] ? { readonly props?: S["props"] }
  : { readonly props: S["props"] }
/** Options that hold the props of a game, optional when nothing in them has to be there. */
export type Args<S extends Shape, A> = {} extends S["props"] ? [options?: Placement<S> & A] : [options: Placement<S> & A]

type Codec = Schema.ConstraintCodec<unknown, unknown>

export interface Compiled {
  readonly kind: Kind
  readonly groups: readonly Group[]
  /** The actions its nodes listen to, by id. The decoder of a choice reads its data. */
  readonly actions: ReadonlyMap<string, ((data: unknown) => unknown) | undefined>
  /** Buttons that no node may hold back. */
  readonly globals: ReadonlySet<string>
  readonly emits: ReadonlyMap<string, Message.Any>
  readonly accepts: ReadonlyMap<string, Message.Any>
  readonly shows: { readonly model: Codec; readonly read: (root: never) => Effect.Effect<unknown> } | undefined
}

export interface Options {
  readonly input?: readonly Group[]
  readonly emits?: readonly Message.Any[]
  readonly accepts?: readonly Message.Any[]
  readonly shows?: Compiled["shows"]
}

const byTag = (messages: readonly Message.Any[], list: string) => {
  const found = new Map(messages.map(message => [message.tag, message]))
  if (found.size !== messages.length) throw new TypeError(`Two messages in ${list} have the same tag`)
  return found
}

export function gameOf(kind: Kind, { input = [], emits = [], accepts = [], shows }: Options): Game {
  const heard = accepts.find(message => message.source !== "authority")
  if (heard) throw new TypeError(`${heard.tag} is not a Message.authority, and nodes tell each other things with signals`)
  const actions = input.flatMap(group => Object.values(group))
  return Object.freeze({
    name: kind.key,
    "~arcadekit/Game": Object.freeze({
      kind, groups: Object.freeze([...input]), shows, emits: byTag(emits, "emits"), accepts: byTag(accepts, "accepts"),
      actions: new Map(actions.map(({ id, control }) => {
        if (control._tag !== "Choice") return [id, undefined] as const
        const codec = jsonOf(control.schema)
        return [id, (data: unknown) => freeze(codec.decode(data))] as const
      })),
      globals: new Set(actions.flatMap(({ id, control }) => control._tag === "Button" && control.global ? [id] : []))
    })
  })
}

export function compiledOf(game: Game<Shape, unknown>): Compiled {
  const found = (game as Partial<Game> | undefined)?.["~arcadekit/Game"]
  if (!found) throw new TypeError("Expected a game of Node.simulation")
  return found
}

/** The props of a game as JSON, for a recording or a peer that joins. */
export function encodeProps({ kind }: Compiled, props: unknown): Schema.Json {
  return kind.props ? jsonOf(kind.props).encode(props) : props as Schema.Json
}

/** What `encodeProps` wrote, as the game reads it. */
export function decodeProps({ kind }: Compiled, props: Schema.Json): unknown {
  return kind.props ? jsonOf(kind.props).decode(props) : props
}
