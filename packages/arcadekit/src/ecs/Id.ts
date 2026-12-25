import * as Schema from "effect/Schema"

/**
 * One entity. It is plain data, so a message, a field of a component and a checkpoint can all carry it. The number of a
 * slot is used again once its entity is gone, and `generation` tells the two apart.
 */
export const Id = Schema.Struct({
  index: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  generation: Schema.Int.check(Schema.isGreaterThan(0))
})
export type Id = typeof Id.Type

/** Whether two ids are one entity. An id is data, so `===` says no to a copy of it. */
export const same = (a: Id, b: Id) => a.index === b.index && a.generation === b.generation
