/** The best times flown on this machine, and how they are kept. */
import { Effect, Option, Schema } from "effect"
import { Save } from "arcadekit/save"
import { CourseId } from "../track/index.ts"

/** Seconds, or `null` where nobody has set a time yet. */
export const Best = Schema.Struct({ race: Schema.NullOr(Schema.Finite), lap: Schema.NullOr(Schema.Finite) })
export type Best = typeof Best.Type

export const Records = Schema.Record(CourseId, Best)
export type Records = typeof Records.Type

const none: Best = { race: null, lap: null }
export const noRecords: Records = { halcyon: none, umbra: none }

const faster = (a: number | null, b: number | null) => a === null ? b : b === null ? a : Math.min(a, b)
const best = (a: Best, b: Best): Best => ({ race: faster(a.race, b.race), lap: faster(a.lap, b.lap) })

/** The better of each time in two sets of records. Order does not matter, so two tabs can save at once and lose nothing. */
export const merge = (a: Records, b: Records): Records => ({
  halcyon: best(a.halcyon, b.halcyon), umbra: best(a.umbra, b.umbra)
})

const Book = Save.define("records", { version: 1, schema: Records })
const slot = "local"

export const load = Effect.map(Book.read(slot), saved => Option.isSome(saved) ? saved.value.value : noRecords)

/** Add to what is stored by now. When another tab wrote in between, read again and add to that. */
export const keep = (records: Records) => Effect.gen(function*() {
  const saved = Option.getOrUndefined(yield* Book.read(slot))
  yield* Book.write({ slot, value: merge(records, saved?.value ?? noRecords), expectedRevision: saved?.revision ?? 0 })
}).pipe(Effect.retry({ times: 3, while: error => error._tag === "Conflict" }))
