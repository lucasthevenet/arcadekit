---
title: "Save and resume a match"
topics: [save]
---

Stack checkpoint format 2 stores instance IDs, parent relationships, layer status and the event tags handled by each parent. For [bound children](/guides/composition/), it also saves the binding name and key. The runtime resolves these against the restored parent. A pending search is abandoned and practice keeps its progress. A hosted child recovers into a fresh local session, even if both sessions used the same props. Loading never starts matchmaking.

For manual stacks, give the parent a `restoreChild` resolver for dynamic bindings and return a local replacement from a hosted child's `onExit`. Supply the same handlers and bump the parent version when their meaning changes. Missing recovery bindings fail with `Session.InvalidCheckpoint`. Replay format 3 records committed tree edits and confirmed inputs. Create new saves and recordings for this alpha.

Both single-scene sessions and composed matches expose `checkpoint`. The result is a JSON string. `Session.restore` takes the original game definition and that string. It returns a fresh scoped session or match, ready for the next tick.

```ts
import { Effect } from "effect"
import { Session, Scene } from "arcadekit"
import { Continue, Pause, Relay } from "./examples/relay.ts"

const saved = await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const match = yield* Session.open(Relay, {}, { seed: 123 })
  const menu = yield* match.transition(Scene.push(Pause, {}))
  yield* menu.awaitReady
  yield* match.step()
  return yield* match.checkpoint
})))

const resume = Effect.gen(function*() {
  const match = yield* Session.restore(Relay, saved)
  yield* match.send(Pause, new Continue())
  return (yield* match.step()).state.current.name // Lobby
})
```

In a browser, use `yield* handle.checkpoint` and `yield* BrowserHost.restore(screen, saved, canvas)`. The host draws the restored state immediately. Keyboard input, interpolation and wall-clock timing start fresh.

- A composed checkpoint keeps layer order, parallel ownership, local activity, cover rules, the match tick, the seed for future scenes and the instance and transition counters. Each scene keeps its own tick, random state, props, prepared data, model and optional world, including Rapier snapshots.
- Capture reads the last committed stack. A pending transition, queued action, ticket, transition notification or outstanding policy stays with its original runtime. Wait for any required confirmations before saving. Restore starts with clean queues and emits no past events.
- Restore validates the whole stack before running resource hooks. It skips `init` and prepared data loaders. It reacquires `Scene.resources`, resource-only `Scene.prepare` hooks and view assets in scene order. Failure or interruption releases everything acquired for that attempt.
- Treat checkpoints as trusted data for a compatible game build. `Session.InvalidCheckpoint` covers incompatible or malformed data. The game name, initial scene, registered names and versions must match. Set `version` on the root scene (default 1) and bump it when changing the meaning of child transitions or other game rules. Scene versions cover individual models and worlds.

## Store progress across releases

Use `Save.define` for domain data such as settings, unlocks and personal bests. The [save example](../../../../../../examples/play-save.ts) also shows how to keep a checkpoint in a slot with `Schema.String`. The game still checks checkpoint compatibility when restoring it.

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
