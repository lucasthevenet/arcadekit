# Saves, replay and durable results

Choose the data by what should survive.

| Goal | Representation |
| --- | --- |
| Resume a run on the same build | A checkpoint of its session |
| Keep settings, personal bests and unlocks across versions | A `Save.define` profile with migrations |
| Inspect why a run diverged | A recording |
| Deliver an award across a process restart | A committed outbox entry and a receiver that deduplicates |

## Resume a committed tick

A checkpoint is one session as a string. It holds the tick, seed and roster, and every scene with its model, timers, random stream and world. The menus around it are local and are not in it. Props are not in it either, so store what the parent needs to select the session again.

- In a local scene, `$.checkpoint("run")` returns the checkpoint of the session its `children` calls `run`, or `undefined` while it is closed.
- Pass it back as `Session.local(RunLogic, { props, resume })`. `resume` is read when the session opens. Change the `key` to load into a running tree.
- `init` does not run again. The next tick continues as if nothing had happened.
- A checkpoint this logic cannot continue from is refused whole. The view reads the reason from `h.links.run`. Handle it and keep what progress you can.
- Treat checkpoints as trusted data of one build. Changing a model, a scene's name or its children makes older ones unreadable.

A player suspends a run at the edge of lamp range. The restored run accepts the same press and keeps the same deadline.

```ts
// test/Resume.test.ts
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Player } from "arcadekit"
import { Story } from "arcadekit/testing"
import { Boat } from "../src/run/controls.ts"
import { Run, RunLogic } from "../src/run/Run.ts"

const keeper = Player.Id.make("keeper")
const options = { props: { course: "cove" }, roster: [keeper], seed: 7 } as const

it.effect("resuming in lamp range preserves the next tick", () => Effect.gen(function*() {
  const played = yield* Story.simulate(RunLogic, options)
  played.hold(keeper, Boat.Steer, 1)
  played.tick(114)

  const resumed = yield* Story.simulate(RunLogic, options)
  resumed.restore(played.checkpoint())
  for (const story of [played, resumed]) {
    story.hold(keeper, Boat.Steer, 0)
    story.press(keeper, Boat.Lamp)
  }
  expect(resumed.model(Run)!.lit).toBe(1)
  expect(resumed.checkpoint()).toBe(played.checkpoint())
}))
```

Read [Save and resume a match](https://arcadekit.dev/guides/save/).

## Persist a versioned profile

Use `Save` from `arcadekit/save` for long-lived data. Keep settings and unlocked content recoverable even if a running match becomes incompatible.

1. Define the profile with `Save.define(name, { version, schema, migrations })`. The version identifies the data format. Describe each upgrade with `Save.migrate(from, to, priorSchema, transform)`.
2. Read with `yield* profile.read(slot)`. Handle the empty slot explicitly. Migrations upgrade decoded data on read. The next successful write persists the new format.
3. Write with `yield* profile.write({ slot, expectedRevision, value })`. Use the last read revision, or zero for a new slot. Keep the revision returned by a successful write for the next update.

For the browser, provide `IndexedDB.layer(databaseName)` from `arcadekit/save` around the program. In tests provide `Save.memory` once around related reads and writes. Use `readPrevious` for recovery. Test an old slot, competing writers and a fresh installation.

The [campaign](./runtime.md) runs this for a clear, with the course and ticks from `RunEnded`. Each course has its own slot. A faster clear replaces the record and keeps the player's ghost preference.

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
  if (prior && prior.value.bestTicks <= ticks) return
  yield* BestTimes.write({
    slot: course, expectedRevision: prior?.revision ?? 0,
    value: { bestTicks: ticks, showGhost: prior?.value.showGhost ?? true }
  })
}).pipe(
  Effect.retry({ times: 2, while: error => error instanceof Save.Conflict }),
  Effect.catch(error => Effect.logWarning("Could not save best time", course, error._tag))
)
```

Retry the whole read and comparison on `Save.Conflict`. Repeating the write alone would reuse a stale revision and could miss a better time set in another tab. After two retries, or for any other storage error, the failure is logged and play goes on.

## Record and inspect a run

Use `Replay` from `arcadekit/replay` to isolate a failure and reproduce it without live input. A recording holds the roster, the seed and what each player did on each confirmed tick. Menus and services are outside it, so replaying needs neither. A scene with physics still needs its solver layer.

1. Record with `yield* Session.run(child, { record: true })`, or pass `record: true` to `Browser.run`. `Story.run` always records.
2. `yield* Replay.verify(logic, recording)` runs every tick and compares each checkpoint. On divergence, `Replay.Diverged` names the tick, the scene and the field.
3. `yield* Replay.run(logic, recording, { at })` returns the position at one tick. Read it with `position.model(Run)`.
4. Only load trusted recordings. Check recorded props and model data before sharing one.

This test plays a clear with the menus around it, checks the saved record and replays the run without them. The recording is taken before the last press, because the session closes when the campaign moves to results.

```ts
// test/Campaign.test.ts, continued
it.effect("a clear is saved, shown, and replays to the same end", () =>
  Effect.gen(function*() {
    const story = yield* open
    yield* story.press(0, Menu.Confirm)
    let recording = yield* story.recording(Run)
    for (const [steer, ticks] of [[1, 118], [-1, 124], [1, 60]] as const) {
      yield* story.hold(0, Boat.Steer, steer)
      yield* story.tick(ticks)
      yield* story.hold(0, Boat.Steer, 0)
      recording = yield* story.recording(Run)
      yield* story.press(0, Boat.Lamp)
    }
    yield* story.tick(2)
    const model = yield* story.model(Campaign)
    expect(model).toMatchObject({ _tag: "Results", cleared: true })
    // The save runs beside the tree, so give it a turn.
    yield* Effect.yieldNow
    const best = Option.getOrThrow(yield* BestTimes.read("cove"))
    expect(best.value.bestTicks).toBe((model as { readonly ticks: number }).ticks)
    const end = yield* Replay.verify(RunLogic, recording!)
    expect(end.model(Run)!.lit).toBe(2)
  }).pipe(Effect.scoped, Effect.provide(Save.memory)))
```

Read [Replay and debug a run](https://arcadekit.dev/guides/replay/).

## Deliver durable results

Use an `Outbox` from `arcadekit/outbox` when a result and its delivery request must commit together. Choose a stable key for the award, such as match ID plus objective ID. Deliveries can repeat after interruption, so enforce key uniqueness at the receiver. Wait for storage with a timeout before you tell the player it is safe.

Read [Durable results and delivery](https://arcadekit.dev/guides/outbox/).
