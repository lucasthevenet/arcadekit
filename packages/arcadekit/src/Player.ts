import * as Schema from "effect/Schema"

/** Public identity of one admission. A reservation keeps its ID across reconnects. */
export const Id = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256)).pipe(
  Schema.brand("arcadekit/Player/Id")
)
export type Id = typeof Id.Type

/** A station on one machine. Seat n of a session plays its roster slot n. */
export const Seat = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
export type Seat = typeof Seat.Type
