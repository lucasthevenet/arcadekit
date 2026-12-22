import { Context, type Effect } from "effect"
import type { Child, Logic, Placement, Shape } from "./Scene.ts"

interface Local {
  /** Seat n plays roster slot n. The option is live: raising it admits a player, lowering it lets one leave. */
  readonly seats: number
  readonly seed?: number
  /** Stop the clock. Only a local session has this: nobody may stop a simulation others share. */
  readonly frozen?: boolean
}
interface Online<Room> {
  readonly room: Room
  readonly seats?: number
}
type Root = Shape & { readonly tier: "simulation" }

/**
 * Mount a simulation under a local scene. The session owns the clock, the seed, the roster, the player frames and
 * the checkpoint of that subtree. Removing the child or changing its key ends the session.
 */
export declare function local<S extends Root, U, B, R>(
  logic: Logic<S, U, B, R>, options: Placement<S> & Local
): Child<Logic<S, U, B, R>, "session">

/** The same simulation, predicted here and corrected by rollback when remote frames arrive. */
export declare function online<S extends Root, U, B, R>(
  logic: Logic<S, U, B, R>, options: Placement<S> & Online<string>
): Child<Logic<S, U, B, R | Transport>, "session">

/** Joins a room and exchanges player frames. Provided by a Layer: WebSocket, WebRTC or a test network. */
export class Transport extends Context.Service<Transport, {
  readonly join: (room: string) => Effect.Effect<void>
}>()("arcadekit/Session/Transport") {}

