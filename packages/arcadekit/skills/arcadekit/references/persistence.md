# Saves, replay and durable results

Choose the data by what should survive.

| Goal | Representation |
| --- | --- |
| Resume a run on the same build | A checkpoint of its session |
| Keep settings, personal bests and unlocks across versions | A `Save.define` profile with migrations |
| Inspect why a run diverged | A recording |
| Deliver an award across a process restart | A committed outbox entry and a receiver that deduplicates |

## Resume a committed tick

A checkpoint is one session as a string. It holds the tick, the seed, who is in the match, and every node with its state, timers and children. It holds the props of the root too, and `make` gets those again. The page around it is not in it, so store what the page needs to open the session again.

- In a node of the page, `yield* match.checkpoint` returns the checkpoint as an `Option`.
- Pass it back as `Session.add("Run", RunGame, { props, at: Session.here({ resume }) })`. `resume` is read when the session opens. Spawn a new node that holds the session to load into a running page.
- The `props` beside `resume` do not change the match, because the saved ones win. A game with required props still needs them there for the types.
- The game goes on as if nothing had happened. `make` runs again to connect the handlers, and then every state gets its saved value back.
- A checkpoint this game cannot continue from is refused whole. `match.link` is then `refused` with the reason `checkpoint`. Handle it and keep what progress you can.
- Treat checkpoints as trusted data of one build. Changing the states of a node, its name or its children makes older ones unreadable.

A player suspends a run at the edge of lamp range. The restored run accepts the same press and keeps the same deadline.

```ts
// test/resume.test.ts
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Player } from "arcadekit"
import { Story } from "arcadekit/testing"
import { Helm } from "../src/run/controls.ts"
import { RunGame } from "../src/run/run.ts"

const keeper = Player.Id.make("keeper")
const options = { props: { course: "cove" }, roster: [keeper], seed: 7 } as const

it.effect("resuming in lamp range preserves the next tick", () => Effect.gen(function*() {
  const played = yield* Story.simulate(RunGame, options)
  played.hold(keeper, Helm.Steer, 1)
  played.tick(114)

  const resumed = yield* Story.simulate(RunGame, options)
  resumed.restore(played.checkpoint())
  for (const story of [played, resumed]) {
    story.hold(keeper, Helm.Steer, 0)
    story.press(keeper, Helm.Lamp)
  }
  expect(resumed.read(run => run.lit)).toBe(1)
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

The [page](./page.md) runs this for a clear, with the course and the time from `RunEnded`. Each course has its own slot. A faster clear replaces the record and keeps the player's ghost preference.

```ts
// src/profile/best-times.ts
import { Effect, Option, Schema } from "effect"
import { Save } from "arcadekit/save"
import type { CourseId } from "../run/course.ts"

const V1 = Schema.Struct({ bestMillis: Schema.Finite })
export const BestTimes = Save.define("best-times", {
  version: 2,
  schema: Schema.Struct({ bestMillis: Schema.Finite, showGhost: Schema.Boolean }),
  migrations: [Save.migrate(1, 2, V1, old => ({ ...old, showGhost: true }))]
})

export const recordBest = (course: CourseId, millis: number) => Effect.gen(function*() {
  const prior = Option.getOrUndefined(yield* BestTimes.read(course))
  if (prior && prior.value.bestMillis <= millis) return
  yield* BestTimes.write({
    slot: course, expectedRevision: prior?.revision ?? 0,
    value: { bestMillis: millis, showGhost: prior?.value.showGhost ?? true }
  })
}).pipe(
  Effect.retry({ times: 2, while: error => error instanceof Save.Conflict }),
  Effect.catch(error => Effect.logWarning("Could not save best time", course, error._tag))
)
```

Retry the whole read and comparison on `Save.Conflict`. Repeating the write alone would reuse a stale revision and could miss a better time set in another tab. After two retries, or for any other storage error, the failure is logged and play goes on.

## Record and inspect a run

Use `Replay` from `arcadekit/replay` to isolate a failure and reproduce it without live input. A recording holds who was in the match, the seed, the props and what each player did on each confirmed tick. The page and its services are outside it, so replaying needs neither. A game with physics still needs its solver layer.

1. Record with `yield* Session.run(session, { record: true })`, or pass `record: true` to `Browser.run` and take `yield* match.recording`. `Story.run` always records.
2. `yield* Replay.verify(Game, recording)` runs every tick and compares each checkpoint. On divergence, `Replay.Diverged` names the tick and what differs.
3. `yield* Replay.run(Game, recording, { at })` returns the position at one tick. Read it with `position.read(run => run.lit)`.
4. Only load trusted recordings. Check recorded props and data before sharing one.

This test plays a clear with the page around it, checks the saved record and replays the run without the page. The recording is taken before the last press, because the session closes when the results open.

```ts
// test/campaign.test.ts
import { expect, it } from "@effect/vitest"
import { Effect, Option } from "effect"
import { Input } from "arcadekit"
import { Canvas } from "arcadekit/browser"
import { Replay } from "arcadekit/replay"
import { Save } from "arcadekit/save"
import { Story } from "arcadekit/testing"
import { Results } from "../src/game/results.ts"
import { Voyage } from "../src/game/voyage.ts"
import { BestTimes } from "../src/profile/best-times.ts"
import { Helm, Menu } from "../src/run/controls.ts"
import { RunGame } from "../src/run/run.ts"
import { HelmKeys, MenuKeys } from "../src/web/keys.ts"
import { CampaignScreen } from "../src/web/views.ts"

const open = Story.run(CampaignScreen).pipe(Effect.provide(Input.layer(HelmKeys, MenuKeys)))

it.effect("a clear is saved, shown, and replays to the same end", () =>
  Effect.gen(function*() {
    const story = yield* open
    const recording = Effect.map(story.look(Voyage, ({ run }) => run.recording), it => Option.getOrThrow(it!))
    yield* story.press(0, Menu.Confirm)
    let played = yield* recording
    for (const [steer, ticks] of [[1, 118], [-1, 124], [1, 60]] as const) {
      yield* story.hold(0, Helm.Steer, steer)
      yield* story.tick(ticks)
      yield* story.hold(0, Helm.Steer, 0)
      played = yield* recording
      yield* story.press(0, Helm.Lamp)
    }
    yield* story.tick(2)
    const { millis, cleared } = (yield* story.look(Results, results => results))!
    expect(cleared).toBe(true)
    // The save runs beside the page, so give it a turn.
    yield* Effect.yieldNow
    const best = Option.getOrThrow(yield* BestTimes.read("cove"))
    expect(best.value.bestMillis).toBe(millis)
    const end = yield* Replay.verify(RunGame, played)
    expect(end.read(run => run.lit)).toBe(2)
  }).pipe(Effect.scoped, Effect.provide([Save.memory, Canvas.layer])))
```

Read [Replay and debug a run](https://arcadekit.dev/guides/replay/).

## Deliver durable results

Use an `Outbox` from `arcadekit/outbox` when a result and its delivery request must commit together. Choose a stable key for the award, such as match ID plus objective ID. Deliveries can repeat after interruption, so enforce key uniqueness at the receiver. Wait for storage with a timeout before you tell the player it is safe.

Read [Durable results and delivery](https://arcadekit.dev/guides/outbox/).
