import * as Data from "effect/Data"
import type { Action } from "../input/actions.js"
import type { Game, Shape } from "../internal/kernel/game.js"
import type { State } from "../internal/kernel/records.js"
import type { FromPlayer } from "../Message.js"
import type { DataContract, DataOf as Plain } from "../Node.js"
import type * as Player from "../Player.js"
import type { Covering, Implementation } from "./implement.js"
import type { Projector } from "./session.js"

export class Failure extends Data.TaggedError("ReplicationFailure")<{
  readonly reason: "protocol" | "malformed" | "projection" | "limit"
  readonly cause?: unknown
}> {}

/** A `Node.Contract` with fields, which is all that a page can be shown of a node. */
export type Contract = DataContract<any, any, string>
/** What one node of a contract holds, as plain data. */
export type DataOf<C extends Contract> = Plain<C["data"]>

/** What the two ends of a link have in common. */
export interface Listing<Nodes extends readonly Contract[] = readonly Contract[], Id extends string = string> {
  /** Stable application protocol name. Bump version whenever a contract changes. */
  readonly name: string
  readonly version: number
  /** Every contract that a page may be shown a node of. Nothing that is in none of them ever leaves the room. */
  readonly nodes: Nodes
  /** The axes, buttons and vectors of the match. A page that shows it needs them in its layer. */
  readonly input?: Readonly<Record<string, Action<Id>>>
  /** The messages a member may send. A page does not have the game, so it sends none but these. */
  readonly accepts?: readonly FromPlayer[]
}

/** A listing that can be bound to a game. Only server code, or a page that plays at home, needs to do that. */
export interface Definition<Nodes extends readonly Contract[] = readonly Contract[], Id extends string = string> extends Listing<Nodes, Id> {
  /**
   * Show the matches of a game, with an implementation of every contract. Give the result to `Room.open` as `shows`, and
   * every machine in that room gets what its own players may know instead of the game.
   */
  readonly project: <G extends Shape, R, const Shown extends readonly Implementation<Nodes[number]>[]>(
    game: Game<G, R>, shown: Shown & Covering<Nodes[number], Shown[number]>, options?: ProjectOptions
  ) => Projector<Game<G, R>, Nodes, Id>
}

export interface Limits {
  /** Number of published snapshots retained per connection. Defaults to 32. */
  readonly history?: number
  /** How many nodes one viewer can be shown at a time. Defaults to 10,000. */
  readonly maxNodes?: number
  readonly maxPacketBytes?: number
}

export interface ProjectOptions extends Limits {
  /** Publish once per N confirmed ticks. The first snapshot is immediate. */
  readonly every?: number
  /** Force a full snapshot after this many simulation ticks. Defaults to 120. */
  readonly keyframeEvery?: number
}

/** One node as a viewer is shown it. */
export interface NodeOf<C extends Contract> {
  /** Counts the nodes in the order in which this viewer got to know them. It says nothing of the node in the game. */
  readonly id: number
  readonly type: C["key"]
  /** The nearest node above it that the viewer is shown, or null. */
  readonly above: number | null
  /** Whether it is in the branch of the viewer. Whose another node is, is not told. */
  readonly mine: boolean
  readonly data: DataOf<C>
}

/** All that one viewer knows of a match at one tick. */
export interface View<Nodes extends readonly Contract[] = readonly Contract[]> {
  readonly match: string
  /** Whose view this is, or null for that of a spectator. */
  readonly player: Player.Info | null
  readonly tick: number
  /** Each node before those below it. */
  readonly nodes: readonly { readonly [I in keyof Nodes]: NodeOf<Nodes[I]> }[number][]
}

/** A single connection's encoder. Control packets can acknowledge a sent snapshot or request a full refresh. */
export interface Publisher {
  /** Names the snapshots of this encoder. Each control packet for it says the same name. */
  readonly stream: string
  /** The next packet, or nothing while none is due. */
  readonly snapshot: (confirmed: State) => string | undefined
  readonly control: (packet: string) => void
}

export interface Plan {
  readonly open: (match: string, player: string | null) => Publisher
}

export interface Update {
  readonly _tag: "Full" | "Delta" | "Stale" | "Resync"
  readonly tick: number
  readonly reply: string
}

