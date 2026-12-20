import * as Schema from "effect/Schema"

const index = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

/** Within a frame, source and index identify the producer of events [start, start + count). */
export const Emission = Schema.Struct({
  source: Schema.Literals(["Submission", "Timer", "Engine", "Step", "System", "Reaction", "Player", "Send"]),
  index, start: index, count: Schema.Int.check(Schema.isGreaterThan(0))
})
export type Emission = typeof Emission.Type

/** Schema-encoded child facts can cross a worker boundary without a static child registry. */
export const ChildEvents = Schema.Struct({
  path: Schema.NonEmptyArray(Schema.Struct({ name: Schema.String, key: Schema.String })),
  events: Schema.NonEmptyArray(Schema.JsonObject),
  emissions: Schema.Array(Emission)
})
export type ChildEvents = typeof ChildEvents.Type
