# Test gameplay

Choose the smallest test that can observe the failure. Use direct steps for exact frames, stories for behavior over time, a real session for policies and a browser for focus, rendering and teardown. Import `Story`, `Property`, `Devices`, `Leaks` and `TestNetwork` from `arcadekit/testing`.

Import `it` and `expect` from `@effect/vitest`. Use `it.effect` for Effect tests and return the Effect from the callback. Each test gets a fresh scope and test services. Advance simulation ticks explicitly with `step`, even when using Effect's `TestClock`. Plain `it` works for synchronous checks such as sampling device bindings.

## Specify behavior with a story

Start at tick zero with `yield* Story.make(scene, props, options)` inside `it.effect`. Include a known `seed` for random behavior and supply any required `prepared` data. The cursor uses the actual rules and an explicit clock.

| Cursor operation | What it checks or changes |
| --- | --- |
| `send(action)` | Queues a request. Several sends before stepping preserve submission order. |
| `step(n, input)` | Applies controls for all n ticks. Queued actions run on the first. `step()` advances a single tick with neutral controls. |
| `at(tick)` | Asserts the current tick. It does not advance time. |
| `expect(model)` | Checks the model. A record can specify just the top-level fields that matter. |
| `emitted(event)` and `rejected(reason)` | Consume the next outcome in their respective queues. Check payloads as well as tags. |
| `expectNoEvents()` | Checks for outstanding events. Refusals are tracked separately. |
| `done()` | Fails on outstanding actions, events or refusals. `Story.make` runs this check automatically on successful scope exit. |

For a synchronous story, use `Story.start(scene, props, options)` and call `done()` explicitly. For a specific receipt's action, tick and reason, inspect `scene.step(state, batch).receipts` directly. For timer actions inspect `frame.scheduled`.

In [Beacon Run](./building-blocks.md) the first cove beacon is at 280 with a reach of 12. At tick 114 the boat moves from 266 to 268. The lamp press still sees 266. At tick 115 the first press succeeds and the second sees the next target at 40.

```ts
// test/Run.test.ts
import { it } from "@effect/vitest"
import { Arbitrary, Effect } from "effect"
import { Property, Story } from "arcadekit/testing"
import { fogTick } from "../src/run/Course.ts"
import { Run } from "../src/run/Run.ts"
import { BeaconLit, LightBeacon, OutOfReach, RunClosed, RunEnded } from "../src/run/Run.actions.ts"

it.effect("the keeper can light each beacon once, in course order", () =>
  Effect.gen(function*() {
    const story = yield* Story.make(Run, { course: "cove" }, { seed: 7 })
    story.step(113, { move: 1 }).at(113).expect({ x: 266 })
      .send(new LightBeacon()).step(1, { move: 1 })
      .rejected(new OutOfReach({ targetX: 280 })).expect({ x: 268, lit: 0 })
      .send(new LightBeacon()).send(new LightBeacon()).step()
      .emitted(new BeaconLit({ index: 0 })).rejected(new OutOfReach({ targetX: 40 }))
      .step(114, { move: -1 }).send(new LightBeacon()).step()
      .emitted(new BeaconLit({ index: 1 }))
      .step(60, { move: 1 }).send(new LightBeacon()).step()
      .emitted(new BeaconLit({ index: 2 }))
      .emitted(new RunEnded({ course: "cove", ticks: 291, cleared: true }))
      .expect({ lit: 3, finishedAt: 291 })
  }))
```

Read [Test a scene](https://arcadekit.dev/guides/testing/).

## Choose cases that distinguish the rules

- Specify a legal path from the initial state to the goal, then restart. Check which values reset and which persist.
- Exercise each refusal and check that it leaves the protected values intact. Account for movement and other actions that still run on that tick.
- Test the tick before, on and after an expiry or crossing. A press that shares a tick with movement is decided before the scene's `step`.
- Submit two actions competing for the same resource on one tick. Verify order, receipts and the final balance. Check a due timer competing with a player action too.

Hold the boat at the first beacon until just before the deadline. The scheduled fog closes the course before the keeper's request on the same tick.

```ts
// test/Run.test.ts, alongside the clear
it.effect("the fog wins a tie with the lamp", () =>
  Effect.gen(function*() {
    const story = yield* Story.make(Run, { course: "cove" })
    story.step(fogTick - 1, { move: 1 }).expect({ x: 280, finishedAt: null })
      .send(new LightBeacon()).step().at(fogTick)
      .emitted(new RunEnded({ course: "cove", ticks: fogTick, cleared: false }))
      .rejected(new RunClosed()).expect({ lit: 0, finishedAt: fogTick })
  }))
```

## Generate inputs and reproduce failures

Put universal state constraints in scene `invariants`. Use `Property.check(scene, props, options)` for generated play. Supply `invariant(frame, previous)` for properties comparing consecutive snapshots. Limit `runs` and `maxTicks` to a useful budget.

`seed` controls generation and shrinking. `gameSeed` fixes simulation draws. `checkpointEvery` compares restored play with uninterrupted play. On failure, save the shrunk scenario and failing tick. Use `Property.run` to keep that case as a regression. For a bug from live play, [record and verify a replay](./persistence.md).

The boat moves at most two units per tick. Check this with generated analog input and checkpoint restores. By default `Property.batch` draws from every declared action. Restrict it to the player's `LightBeacon` so only the timer can send `CloseCourse`.

```ts
// test/Run.test.ts, alongside the story
it.effect("steering respects the speed limit", () =>
  Property.check(Run, { course: "cove" }, {
    seed: "cove-motion", runs: 30, maxTicks: 120, checkpointEvery: 20,
    batch: Property.batch(Run, { action: Arbitrary.schema(LightBeacon) }),
    invariant: (frame, previous) =>
      Math.abs(frame.state.model.x - previous.model.x) <= 2 + 1e-9
  }))
```

Read [Advanced testing](https://arcadekit.dev/guides/advanced/).

## Check actual controls

Drive the same profile used by the game with `Devices.make(scene.spec.input, profile)`. Use the rig's `key`, `tap`, `touch`, `axis` and `button` operations. Schedule changes with `rig.at(tick, event)` and take one `rig.sample()` per tick. Pass `sample.input` as controls and `sample.commands` as actions to a direct step.

Check a held control across ticks, a tap between ticks, and cancellation with `rig.blur()`. A held gamepad control at refocus must return to neutral before it can activate again. Test actual focus and pointer capture in a browser.

Import the [production profile](./browser.md). A second copy of the bindings in a test can keep passing after a real control breaks.

```ts
// test/controls.test.ts
import { expect, it } from "@effect/vitest"
import { Devices } from "arcadekit/testing"
import { Run } from "../src/run/Run.ts"
import { LightBeacon } from "../src/run/Run.actions.ts"
import { runControls } from "../src/web/controls.ts"

it("holding right steers continuously and tapping Space sends one request", () => {
  const rig = Devices.make(Run.spec.input, runControls)
  rig.key("ArrowRight", true).tap("Space")
  expect(rig.sample()).toEqual({ input: { move: 1 }, commands: [new LightBeacon()] })
  expect(rig.sample()).toEqual({ input: { move: 1 }, commands: [] })
  expect(rig.blur().sample().input.move).toBe(0)
})
```

## Test outside the scene

| Boundary | What to verify |
| --- | --- |
| Policies and services | Open the actual game inside an Effect scope with test services. Send, step and check the receipt. Wait for the service's own acknowledgement before asserting the side effect. A pure scene story never starts policies. |
| Browser | Focus the canvas, hold and release a control, try a fast tap, blur while moving, resize, win or lose and restart. Unmount, remount and check one press causes one action. |
| Cleanup | Use `Leaks.check` from `arcadekit/testing` with explicit resource trackers or counters. Check them after finalizers finish, including interrupted loads. |
| Multiplayer | Use `TestNetwork.pair` for delayed, duplicated or lost packets and `link.shape` to change them mid-test. Advance its clock independently of the simulation. Compare confirmed states after corrections and check that each command ticket settles once. |

For local diagnosis, mount `Inspector` from `arcadekit/inspector` on a scoped handle to pause and inspect a tick. Use `Profiler` to distinguish simulation cost from display cost. Keep diagnostic mounts in development builds.

Read the [inspector](https://arcadekit.dev/guides/inspector/) and [profiling](https://arcadekit.dev/guides/profiling/) guides.
