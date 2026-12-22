import type { Layer } from "effect"
import { Context, Schema } from "effect"
import type * as Player from "./Player.ts"
import * as Event from "./Event.ts"

/** Who advances a simulation, who takes part, and which player each local seat controls. */
export interface Driver<out R = never> {
  readonly "~arcadekit/Driver": { readonly Requires: R }
}

/** Advance on this machine. One player per seat. Only this driver can pause, because only it owns the clock. */
export declare const local: (options: {
  readonly seats: readonly Player.Seat[]
  readonly paused?: boolean
  readonly seed?: number
}) => Driver

/** Join a room, predict locally and roll back on corrections. Its clock belongs to the room. */
export declare const rollback: (options: {
  readonly room: string
  readonly seats: readonly Player.Seat[]
  readonly maxPrediction?: number
}) => Driver<Rooms>

/** Emitted on a placed simulation when its driver stops for a reason outside the rules. */
export class Ended extends Event.make("Ended", { reason: Schema.Literals(["Closed", "Desync", "TickFailed"]) }) {}

/** The transport to the authority. */
export class Rooms extends Context.Service<Rooms, { readonly "~arcadekit/Driver/Rooms": true }>()("arcadekit/Driver/Rooms") {
  /** An in-process authority with configurable delay, for tests. */
  declare static readonly loopback: (options?: { readonly delayTicks?: number }) => Layer.Layer<Rooms>
}
