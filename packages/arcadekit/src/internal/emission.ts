import * as Schema from "effect/Schema"

const index = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

/** Within a frame, source and index identify the producer of events [start, start + count). */
export const Emission = Schema.Struct({
  source: Schema.Literals(["Submission", "Timer", "Engine", "Step", "System", "Reaction", "Player", "Send"]),
  index, start: index, count: Schema.Int.check(Schema.isGreaterThan(0))
})
export type Emission = typeof Emission.Type
