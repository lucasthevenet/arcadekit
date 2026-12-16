# Saves, replay and durable results

Choose the data by what should survive.

| Goal | Representation |
| --- | --- |
| Resume a compatible run | A checkpoint from the scene, session or browser handle |
| Keep settings, personal bests and unlocks across versions | A `Save.define` profile with migrations |
| Inspect why a run diverged | A recording from `Replay.record` |
| Deliver an award across a process restart | A committed outbox entry and a receiver that deduplicates |

## Resume a committed tick

Use `scene.checkpoint(state)` to serialize a snapshot and `yield* scene.restore(json)` to validate and resume it. Compare the next tick of the restored run with uninterrupted play using the same input batch.

For a session or composed match, capture `yield* handle.checkpoint`. Resume in a fresh scope with `yield* Game.restore(game, json)` or `yield* BrowserHost.restore(screen, json, canvas)`. Restore the whole composition to preserve stack order, instance IDs and local scene clocks.

- A checkpoint captures committed state including seeded streams, future timers, prepared data and world snapshots. Queued requests, pending transitions and unfinished policies stay with the old runtime. Wait for required confirmations before capture.
- Restore validates the snapshot and skips initialization and data preparation. Live resources and view assets are acquired again. Keep any physics engine alive for the full restored session.
- Treat checkpoints as trusted, build-compatible data. Use stable names and bump the relevant scene, world or game version for incompatible changes. Handle an incompatible checkpoint explicitly, preserving recoverable progress.

Read [Save and resume a match](https://arcadekit.dev/guides/save/).

## Persist a versioned profile

Use `Save` from `arcadekit/save` for long-lived data. Keep settings and unlocked content recoverable even if a running match becomes incompatible.

1. Define the profile with `Save.define(name, { version, schema, migrations })`. The version identifies the data format. Describe each upgrade with `Save.migrate(from, to, priorSchema, transform)`.
2. Read with `yield* profile.read(slot)`. Handle the empty slot explicitly. Migrations upgrade decoded data on read. The next successful write persists the new format.
3. Write with `yield* profile.write({ slot, expectedRevision, value })`. Use the last read revision, or zero for a new slot. Keep the revision returned by a successful write for the next update.

For the browser, provide `IndexedDB.layer(databaseName)` from `arcadekit/save` around the program. In tests provide `Save.memory` once around related reads and writes. On `Save.Conflict`, reread and apply a game-specific merge rule. Use `readPrevious` for recovery. Test an old slot, competing writers and a fresh installation.

## Record and inspect a run

Use `Replay` from `arcadekit/replay` to isolate a failure and reproduce it without live input.

1. Attach `const recorder = yield* Replay.record(handle)` before the interaction. Capture `const recording = yield* recorder.stop` inside the scope.
2. Run `yield* Replay.verify(game, recording)` to check every retained tick. On divergence, locate the first mismatched tick and field. Compare the seed, action order, prepared data, code and content versions.
3. Use `Replay.seek` for one tick or `Replay.branch` to try new actions. Verification and seeking run rules without live policies or loaders. Supply compatible fixtures when branching into a scene that requires prepared data.
4. Bound the retained ticks and checkpoint interval. Only load trusted recordings. Check recorded props and model data before sharing a replay.

Read [Replay and debug a run](https://arcadekit.dev/guides/replay/).

## Deliver durable results

Attach `Policy.durable(box).on` with an `Outbox` from `arcadekit/outbox` when a result and delivery request must commit together. Choose a stable key for the award, such as match ID plus objective ID. Simulation confirmation happens before asynchronous storage may finish. Wait for `box.awaitStored(key)` with a timeout and monitor session failures before acknowledging persistence. Deliveries can repeat after interruption, so enforce key uniqueness at the receiver.

Read [Durable results and delivery](https://arcadekit.dev/guides/outbox/).
