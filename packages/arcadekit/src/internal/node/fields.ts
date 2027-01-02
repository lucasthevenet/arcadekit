/** The fields of a node that offers data, and which of them only the player whose branch it is in gets to know. */
import type * as Schema from "effect/Schema"

/** How the value of a field is written. */
export type Written = Schema.ConstraintCodec<any, unknown>

/** A field for the player alone in whose branch the node is. `Replica.owner` of `arcadekit/replication` makes one. */
export interface OwnerOnly<out S extends Written = Written> {
  readonly "~arcadekit/Node/OwnerOnly": S
}

export const ownerOnly = <S extends Written>(schema: S): OwnerOnly<S> => Object.freeze({ "~arcadekit/Node/OwnerOnly": schema })
export const isOwnerOnly = (field: Written | OwnerOnly): field is OwnerOnly => "~arcadekit/Node/OwnerOnly" in field
export const schemaOf = (field: Written | OwnerOnly): Written => isOwnerOnly(field) ? field["~arcadekit/Node/OwnerOnly"] : field
