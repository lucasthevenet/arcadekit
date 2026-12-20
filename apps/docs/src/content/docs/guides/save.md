---
title: "Save and resume a match"
topics: [save]
---

A composed save records the named children that were running, including paused and sleeping instances. Restore reads the parent state and calls the same [children declaration](/guides/composition/) to recover the bindings and their event handlers. In Wind Relay, a restored race can still report `Finished` to its parent.

This alpha uses **composed checkpoint format 4** and **replay format 8**. Each scene checkpoint now includes the ordered player slots, their public member IDs and presence. Each deterministic child stores its key and complete checkpoint, including props, model, timers and random streams. Restore reevaluates the selector and checks the instance keys and scene versions. Create new single-scene saves, composed saves and recordings. Restoring simulation state does not reconnect anyone to a room.

Both single-scene sessions and composed matches expose `checkpoint`. The result is a JSON string. `Session.restore` takes the original game definition and that string. It returns a fresh scoped session or match, ready for the next tick.

```ts
import { Effect } from "effect"
import { Session } from "arcadekit"
import { Continue, PauseRun, Start, WindRelay } from "./examples/relay/relay.ts"

const saved = await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const match = yield* Session.open(WindRelay, {}, { seed: 123 })
  yield* match.send(WindRelay, new Start({ runId: "practice" }))
  yield* match.step()
  yield* match.send(WindRelay, new PauseRun())
  yield* match.step()
  return yield* match.checkpoint
})))

const resume = Effect.gen(function*() {
  const match = yield* Session.restore(WindRelay, saved)
  yield* match.send(WindRelay, new Continue())
  return (yield* match.step()).state.current.name
})

await Effect.runPromise(Effect.scoped(resume)) // "Race"
```

In a browser, use `yield* handle.checkpoint` and `yield* BrowserHost.restore(screen, saved, canvas)`. The host draws the restored state immediately. Keyboard input, interpolation and wall-clock timing start fresh.

- A composed checkpoint keeps the tree in declaration order, each binding name and key, local activity, instance IDs, the match tick, seed and counters. Each scene keeps its own tick, random state, props, prepared data, model and optional world, including Rapier snapshots.
- During a load the parent can already describe its next children. The save also retains the earlier parent state that selected the installed children. Restore recovers those children first. A later tick can prepare the pending selection again.
- Queued messages, tickets, live effects and outstanding policies stay with the original runtime. Wait for required confirmations before saving. Restore starts with clean queues and emits no past events.
- A pending join leaves the local run intact. A hosted child returns to a fresh local session using the declared props. Restore never starts matchmaking.
- Restore validates the tree before running resource hooks. For saved local instances it skips `init` and data preparation, then reacquires `Scene.resources`, resource-only `Scene.prepare` hooks and view assets. Failure or interruption releases resources for that attempt.
- Use trusted checkpoints from a compatible build. Missing children, changed keys, incompatible versions and missing event handlers fail with `Session.InvalidCheckpoint`. Bump the root `version` (default 1) when changing the meaning of child selection or event handlers. Scene versions cover individual models and worlds.

## Store progress across releases

Use `Save.define` for domain data such as settings, unlocks and personal bests. The [save example](../../../../../../examples/relay/play-save.ts) also shows how to keep a checkpoint in a slot with `Schema.String`. The game still checks checkpoint compatibility when restoring it.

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

await Effect.runPromise(record(76).pipe(Effect.provide(IndexedDB.layer("wind-relay"))))
```

`IndexedDB.layer(database)` owns a connection to a dedicated browser database. Use `Save.memory` for an isolated headless store. Provide it around the whole program to share records across scopes. To implement another backend, provide `Save.Store` with `read` and an atomic `compareAndSet`.

- **Version** describes the schema. Reads return an Effect `Option` containing `value`, `storedVersion` and `revision`. Synchronous migrations receive decoded values. Each output is checked against the next schema. Reading leaves storage unchanged. Writing the migrated value upgrades the stored version.
- **Revision** counts successful writes for a name and slot. Use `expectedRevision: 0` to create one. For updates, supply the revision you read. A successful write returns the new revision. A stale writer gets `Save.Conflict` and can reread the slot before applying a game-specific merge rule. A newer stored schema returns `Save.NewerVersion` and blocks downgrades.
- **Recovery** uses `Profile.readPrevious(slot)`. Each successful write retains one prior revision. `Save.CorruptSave` reports unreadable data or failed migrations. `Save.InvalidValue` reports invalid writes. A full database reports `Save.QuotaExceeded`. Other backend failures use `Save.StorageError`. A failed transaction preserves both revisions.

Run `pnpm run test:save` in Chromium to check a restored Canvas session, concurrent writers, quota exhaustion and connection cleanup. `pnpm run test:cross-browser` also checks recovery after page reloads across all five targets.
