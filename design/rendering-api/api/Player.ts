import { Schema } from "effect"

/** A member of a session's roster. A scene whose contract has `key: Player.Id` is owned by that player. */
export const Id = Schema.String.pipe(Schema.brand("arcadekit/Player/Id"))
export type Id = typeof Id.Type

/** A station on this machine: devices plus bindings. It exists before, between and after sessions. */
export const Seat = Schema.Int
export type Seat = typeof Seat.Type
