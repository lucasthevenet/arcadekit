---
title: "Save and resume a match"
topics: [save]
---

A checkpoint is one session as a JSON string: its tick, seed and roster, and every scene in it with its model, timers, random state and world. Pass it back as `resume` and the next tick continues from there. The [save example](../../../../../../examples/relay/play-save.ts) stores a paused race and reopens it.

The menus around a session are local scenes and are not in the checkpoint. Keep what they need, such as the run's ID, beside it.

```ts
import { Effect, Schema } from "effect"
import { Message, Scene, Session } from "arcadekit"
import { Save } from "arcadekit/save"
import { RaceLogic } from "./examples/race/race.ts"

const Run = Save.define("run", { version: 1, schema: Schema.String })

class Stored extends Message.make("Stored", { input: { revision: Schema.Int } }) {}
class Failed extends Message.make("Failed", { input: { why: Schema.String } }) {}

const Game = Scene.local({
  name: "Game",
  props: Schema.Struct({ checkpoint: Schema.NullOr(Schema.String), revision: Schema.Int }),
  model: Schema.Struct({ revision: Schema.Int, why: Schema.String }),
  messages: [Stored, Failed]
})

const GameLogic = Game.logic({
  init: $ => ({ revision: $.props.revision, why: "" }),
  children: ({ props }) => ({
    race: Session.local(RaceLogic, {
      props: { runId: "practice" },
      ...(props.checkpoint !== null && { resume: props.checkpoint })
    })
  }),
  update: {
    Stored: ($, { revision }) => $.evolve({ revision }),
    Failed: ($, { why }) => $.evolve({ why })
  },
  // Every ten seconds.
  step: $ => {
    const value = $.tick % 600 === 0 ? $.checkpoint("race") : undefined
    if (value === undefined) return $
    return $.run(Effect.match(Run.write({ slot: "one", value, expectedRevision: $.model.revision }), {
      onSuccess: revision => new Stored({ revision }),
      onFailure: error => new Failed({ why: error._tag })
    }))
  }
})
```

`$.checkpoint("race")` takes the name from `children` and reads the last confirmed tick. It returns `undefined` while that session is not open. `$.run` writes outside the tick, so a slow disk never holds up the game.

A headless session has the same two ends. Open it with `const session = yield* Session.run(child)`. `session.checkpoint()` returns the string, and `Session.local(logic, { resume })` starts from it.

- `resume` is read once, when the session opens. Give the child a new `key` to load another save into a running tree.
- The seed, the roster and the tick come from the checkpoint. `init` does not run.
- Props are not in the checkpoint. Pass the ones the session was saved with, because the first scene may select its children from them.
- Messages sent for the next tick and policies still waiting for an answer are not in a checkpoint. Wait for the ones you need before you save.
- A checkpoint this logic cannot continue from is refused whole. The session stays closed, and the view reads why from `h.links.race`, whose `status` is `"rejected"`. Headless, `Session.run` fails with `InvalidCheckpoint`.
- A checkpoint belongs to one build. Changing a model, a scene's name or its children makes older ones unreadable. Store progress that must outlive a release as described below, and only load checkpoints you trust.

This is checkpoint format 5. Earlier saves need the version of ArcadeKit that made them.

## Store progress across releases

Use `Save.define` for settings, unlocks and personal bests. Each has a schema of its own, and a migration when that schema changes.

```ts
import { Effect, Option, Schema } from "effect"
import { IndexedDB, Save } from "arcadekit/save"

const ProfileV1 = Schema.Struct({ best: Schema.Int })
const Profile = Save.define("profile", {
  version: 2,
  schema: Schema.Struct({ best: Schema.Int, sound: Schema.Boolean }),
  migrations: [Save.migrate(1, 2, ProfileV1, old => ({ ...old, sound: true }))]
})

const record = (ticks: number) => Effect.gen(function*() {
  const slot = "local"
  const saved = Option.getOrUndefined(yield* Profile.read(slot))
  return yield* Profile.write({
    slot, expectedRevision: saved?.revision ?? 0,
    value: { best: Math.min(saved?.value.best ?? ticks, ticks), sound: saved?.value.sound ?? true }
  })
})

const stored = record(76).pipe(Effect.provide(IndexedDB.layer("wind-relay")))
```

`IndexedDB.layer(database)` owns a connection to a dedicated browser database. Use `Save.memory` for a headless store. Provide it around the whole program to share records across scopes. To write another backend, provide `Save.Store` with `read` and an atomic `compareAndSet`.

- **Version** describes the schema. Reads return an Effect `Option` with `value`, `storedVersion` and `revision`. Migrations are synchronous and receive decoded values, and each result is checked against the next schema. Reading leaves storage unchanged. Writing the migrated value upgrades the stored version.
- **Revision** counts successful writes for a name and slot. Use `expectedRevision: 0` to create one. For updates, supply the revision you read. A write returns the new revision. A stale writer gets `Save.Conflict` and can read the slot again before it merges. A newer stored schema returns `Save.NewerVersion` and blocks downgrades.
- **Recovery** uses `Profile.readPrevious(slot)`. Each successful write keeps one prior revision. `Save.CorruptSave` reports unreadable data or a failed migration. `Save.InvalidValue` reports an invalid write. A full database reports `Save.QuotaExceeded`. Other backend failures use `Save.StorageError`. A failed transaction preserves both revisions.

Run `pnpm run test:save` in Chromium to check concurrent writers, quota exhaustion and connection cleanup. `pnpm run test:cross-browser` also checks recovery after page reloads across all five targets.
