/** The data a game is made of between two ticks, and what enters and leaves one. */
import * as Schema from "effect/Schema"
import type { Frame } from "../../input/frame.js"
import type { View } from "../node/tree.js"
import type { Member, Placed } from "./players.js"

export type { Frame }

/** A message of the authority on its way into a tick. Its body is JSON. */
export interface Note {
  readonly tag: string
  readonly body: Schema.Json
}

/** What the authority says in one tick, for the wire and a recording. */
export const Notes = Schema.Array(Schema.Struct({ tag: Schema.String, body: Schema.Json }))

/** What the game announced in one tick. */
export interface Fact {
  readonly tag: string
  readonly message: { readonly _tag: string }
}

/** Everything that enters one tick. The same commit and the same input make the same next commit, on every machine. */
export interface Input {
  /** Everybody in the match. Those who join in the same tick get their slots in this order. */
  readonly players: readonly Member[]
  readonly frames: Readonly<Record<string, Frame>>
  /** What the authority says in this tick. It is nobody's frame, and it is never predicted. */
  readonly told?: readonly Note[]
}

/** One commit of a game. */
export interface State<out Root = unknown, out Model = unknown> {
  readonly tick: number
  readonly seed: number
  /** Everybody in the match, in slot order. */
  readonly players: readonly Placed[]
  /** Their ids. */
  readonly roster: readonly string[]
  /** The tree of nodes as it was at this tick. */
  readonly game: View<Root>
  /** What the game `shows`. */
  readonly model: Model
}

/** A station of this machine and the member of the match it plays. */
export interface Seat<out Player extends string = string> {
  readonly seat: number
  readonly player: Player
}

/** A pause that holds in a match. */
export interface Paused {
  /** The member who asked for it. */
  readonly by: string
  /** Whole seconds that member has left. */
  readonly left: number
}

/** How a session stands with its room. */
export interface Link {
  /** The room an online session joined. A local session has none. */
  readonly room: string | null
  /**
   * `connecting` while the room has not answered, `live` once the match is running, `lost` when the link ended,
   * `desynced` when this machine and its peers disagreed about a confirmed tick, and `rejected` when a checkpoint
   * the session was told to resume from does not belong to this game. A local session is otherwise always `live`.
   */
  readonly status: "connecting" | "live" | "lost" | "desynced" | "rejected"
  /** The member this machine plays, once the room assigned one. */
  readonly member: string | null
  /** Why the link is no longer live. */
  readonly reason?: string
  /** The pause a member asked the room for, from the moment the room announces it. The link stays `live`. */
  readonly paused?: Paused
}

/** What a tool can watch of a tick. A tick costs nothing more while nobody watches. */
export interface Probe {
  readonly input?: (player: string, action: string, data?: unknown) => void
  readonly emitted?: (fact: Fact) => void
  readonly timing?: SystemClock | undefined
}

/** Measures what one tick spends on each class of nodes, and on each system of an ECS world. */
export interface SystemClock {
  readonly now: () => number
  readonly system: (name: string, phase: string, start: number, end: number) => void
}

export const byText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0

/** Mulberry32 as a pure function: the generator is a number in the commit. */
export function draw(state: number): readonly [value: number, next: number] {
  const next = (state + 0x6d2b79f5) >>> 0
  let t = Math.imul(next ^ (next >>> 15), 1 | next)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return [((t ^ (t >>> 14)) >>> 0) / 2 ** 32, next]
}

export const hash = (text: string) =>
  [...text].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261)
