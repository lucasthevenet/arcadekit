import { Effect, type Option, Schema } from "effect"
import { IndexedDB, Save } from "arcadekit/save"

const old = Schema.Struct({ wins: Schema.NumberFromString })
const scores = Save.define("scores", {
  version: 2,
  schema: Schema.Struct({ won: Schema.Int }),
  migrations: [Save.migrate(1, 2, old, record => ({ won: record.wins + 1 }))]
})
const read = scores.read("local")
const write = scores.write({ slot: "local", value: { won: 3 }, expectedRevision: 0 })
const persistent = Effect.provide(read, IndexedDB.layer("game"))

type Check<T extends true> = T
type Equal<X, Y> = [X, Y] extends [Y, X] ? true : false
export type Checks = [
  Check<Equal<Effect.Success<typeof read>, Option.Option<Save.Revision<{ readonly won: number }>>>>,
  Check<Equal<Effect.Error<typeof read>, Save.ReadError>>,
  Check<Equal<Effect.Services<typeof read>, Save.Store>>,
  Check<Equal<Effect.Error<typeof write>, Save.WriteError>>,
  Check<Equal<Effect.Success<typeof write>, number>>,
  Check<Equal<Effect.Services<typeof persistent>, never>>,
  Check<Equal<Effect.Error<typeof persistent>, Save.ReadError | Save.QuotaExceeded>>
]

// @ts-expect-error the write must name the revision it is replacing
scores.write({ slot: "local", value: { won: 3 } })
// @ts-expect-error only the current schema is writable
scores.write({ slot: "local", value: { wins: 1 }, expectedRevision: 0 })
// @ts-expect-error the migration receives a decoded number
Save.migrate(1, 2, old, record => record.wins.toUpperCase())
// @ts-expect-error migration steps must be synchronous
Save.migrate(1, 2, old, async record => ({ won: record.wins }))
// @ts-expect-error migrating does not run Effects
Save.migrate(1, 2, old, record => Effect.succeed({ won: record.wins }))
// @ts-expect-error a store must be provided
Effect.runPromise(read)
