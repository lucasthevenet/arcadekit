import { Effect, Option, Schema, Semaphore } from "effect"
import { Save } from "arcadekit/save"
import { defaults, Settings } from "../game/game.ts"

/** What outlives a visit. A setting that is added later needs another version and a migration. */
const Profile = Schema.Struct({ settings: Settings, wins: Schema.Int })
type Profile = typeof Profile.Type
export const Profiles = Save.define("profile", { version: 1, schema: Profile })

const slot = "player"
const blank: Profile = { settings: defaults, wins: 0 }
const complain = (error: Save.WriteError) => Effect.logWarning("Settings and wins are not kept", error)

/** The profile as this page finds it, and the two ways to change it. A storage that fails costs only the next visit. */
export const openProfile = Effect.gen(function* () {
  const store = yield* Save.Store
  const turn = yield* Semaphore.make(1)
  const read = Profiles.read(slot).pipe(
    Effect.map(Option.getOrElse(() => ({ value: blank, revision: 0 }))),
    // What nobody can read is replaced by the next change.
    Effect.catchTag("CorruptSave", ({ revision = 0 }) => Effect.succeed({ value: blank, revision }))
  )
  // Another tab may have written since, so every change begins with what is stored now.
  const change = (next: (kept: Profile) => Profile) =>
    read.pipe(
      Effect.flatMap(({ revision, value }) => Profiles.write({ slot, expectedRevision: revision, value: next(value) })),
      Effect.retry({ times: 2, while: error => error._tag === "Conflict" }),
      turn.withPermit,
      Effect.catch(complain),
      Effect.asVoid,
      Effect.provideService(Save.Store, store)
    )
  const { value } = yield* Effect.catch(read, error => Effect.as(complain(error), { value: blank }))
  return {
    ...value,
    save: (settings: Settings) => change(kept => ({ ...kept, settings })),
    win: change(kept => ({ ...kept, wins: kept.wins + 1 }))
  }
})
