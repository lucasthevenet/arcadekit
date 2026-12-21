import { Schema } from "effect"

/** A member of a match. Simulations only know players. */
export const Id = Schema.String.pipe(Schema.brand("arcadekit/Player/Id"))
export type Id = typeof Id.Type

/** A chair at this machine. Local scenes only know seats. The simulation driver maps a seat to a player. */
export const Seat = Schema.Int.pipe(Schema.brand("arcadekit/Player/Seat"))
export type Seat = typeof Seat.Type
