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

For a session or composed match, capture `yield* handle.checkpoint`. Resume in a fresh scope with `yield* Session.restore(game, json)` or `yield* BrowserHost.restore(screen, json, canvas)`. Restore the whole composition to preserve child order, status, instance IDs and local scene clocks. The parent’s `children` declaration rebuilds the bindings and event handlers.

- A checkpoint captures committed state including seeded streams, future timers, prepared data and world snapshots. Queued requests, in-flight loaders and unfinished policies stay with the original runtime. A restored model may cause a new load. Hosted children return to their declared local sessions. Wait for required confirmations before capture.
- Restore validates the snapshot and skips initialization and data preparation. Live resources and view assets are acquired again. Keep any physics engine alive for the full restored session.
- Treat checkpoints as trusted, build-compatible data. Use stable names and bump the relevant scene, world or game version for incompatible changes. Handle an incompatible checkpoint explicitly, preserving recoverable progress.

A player suspends a practice run at the edge of lamp range. Check that the restored run accepts the same press and keeps the same deadline.

```ts
// test/Resume.test.ts
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Run } from "../src/run/Run.ts"
import { LightBeacon } from "../src/run/Run.actions.ts"

it.effect("resuming in lamp range preserves the next tick", () =>
  Effect.gen(function*() {
    let state = Run.initial({ course: "cove" }, { seed: 7 })
    for (let i = 0; i < 114; i++) state = Run.step(state, { input: { move: 1 } }).state

    const restored = yield* Run.restore(Run.checkpoint(state))
    const batch = { actions: [Run.local(new LightBeacon())] }
    const next = Run.step(restored, batch)
    expect(next.state.model.lit).toBe(1)
    expect(Run.checkpoint(next.state)).toBe(Run.checkpoint(Run.step(state, batch).state))
  }))
```

Read [Save and resume a match](https://arcadekit.dev/guides/save/).

## Persist a versioned profile

Use `Save` from `arcadekit/save` for long-lived data. Keep settings and unlocked content recoverable even if a running match becomes incompatible.

1. Define the profile with `Save.define(name, { version, schema, migrations })`. The version identifies the data format. Describe each upgrade with `Save.migrate(from, to, priorSchema, transform)`.
2. Read with `yield* profile.read(slot)`. Handle the empty slot explicitly. Migrations upgrade decoded data on read. The next successful write persists the new format.
3. Write with `yield* profile.write({ slot, expectedRevision, value })`. Use the last read revision, or zero for a new slot. Keep the revision returned by a successful write for the next update.

For the browser, provide `IndexedDB.layer(databaseName)` from `arcadekit/save` around the program. In tests provide `Save.memory` once around related reads and writes. Use `readPrevious` for recovery. Test an old slot, competing writers and a fresh installation.

The [record policy](./runtime.md) passes the course and elapsed ticks from `RunEnded`. Each course has its own slot. A faster clear replaces the record while keeping the player's ghost preference.

```ts
// src/profile/BestTimes.ts
import { Effect, Option, Schema } from "effect"
import { Save } from "arcadekit/save"
import type { CourseId } from "../run/Course.ts"

const V1 = Schema.Struct({ bestTicks: Schema.Int })
export const BestTimes = Save.define("best-times", {
  version: 2,
  schema: Schema.Struct({ bestTicks: Schema.Int, showGhost: Schema.Boolean }),
  migrations: [Save.migrate(1, 2, V1, old => ({ ...old, showGhost: true }))]
})

export const recordBest = (course: CourseId, ticks: number) => Effect.gen(function*() {
  const prior = Option.getOrUndefined(yield* BestTimes.read(course))
  if (prior && prior.value.bestTicks <= ticks) return prior.revision
  return yield* BestTimes.write({
    slot: course, expectedRevision: prior?.revision ?? 0,
    value: { bestTicks: ticks, showGhost: prior?.value.showGhost ?? true }
  })
}).pipe(Effect.retry({ times: 2, while: error => error instanceof Save.Conflict }))
```

Retry the whole read and comparison on `Save.Conflict`. Repeating the write alone would reuse a stale revision and could miss a better time set in another tab. After two retries, or for any other storage error, the [campaign policy](./runtime.md) handles the failure.

## Record and inspect a run

Use `Replay` from `arcadekit/replay` to isolate a failure and reproduce it without live input.

1. Attach `const recorder = yield* Replay.record(handle)` before the interaction. Capture `const recording = yield* recorder.stop` inside the scope.
2. Run `yield* Replay.verify(game, recording)` to check every retained tick. On divergence, locate the first mismatched tick and field. Compare the seed, action order, prepared data, code and content versions.
3. Use `Replay.seek` for one tick or `Replay.branch` to try new actions. Verification and seeking run rules without live policies or loaders. Supply compatible fixtures when branching into a scene that requires prepared data.
4. Bound the retained ticks and checkpoint interval. Only load trusted recordings. Check recorded props and model data before sharing a replay.

To investigate a missed lamp press, record the [practice session](./runtime.md) through the suspect tick. This run presses on tick 114, one tick too early, just as in the [boundary test](./testing.md).

```ts
// test/LampReplay.test.ts
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Session } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { Practice } from "../src/game/Practice.ts"
import { LightBeacon } from "../src/run/Run.actions.ts"

it.effect("replay preserves a lamp press made one tick too early", () =>
  Effect.gen(function*() {
    const session = yield* Session.open(Practice, { course: "cove" })
    const recorder = yield* Replay.record(session)
    for (let i = 0; i < 113; i++) yield* session.step({ move: 1 })
    const ticket = yield* session.player.send(new LightBeacon())
    yield* session.step({ move: 1 })
    const receipt = yield* ticket.awaitConfirmed
    const end = yield* Replay.verify(Practice, yield* recorder.stop)
    expect(receipt._tag).toBe("Rejected")
    expect(end.state.model).toEqual({ x: 268, lit: 0, finishedAt: null })
  }))
```

Read [Replay and debug a run](https://arcadekit.dev/guides/replay/).

## Deliver durable results

Attach `Policy.durable(box).on` with an `Outbox` from `arcadekit/outbox` when a result and delivery request must commit together. Choose a stable key for the award, such as match ID plus objective ID. Simulation confirmation happens before asynchronous storage may finish. Wait for `box.awaitStored(key)` with a timeout and monitor session failures before acknowledging persistence. Deliveries can repeat after interruption, so enforce key uniqueness at the receiver.

Read [Durable results and delivery](https://arcadekit.dev/guides/outbox/).
