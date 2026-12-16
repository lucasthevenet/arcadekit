# Test gameplay

Choose the smallest test that can observe the failure. Use direct steps for exact frames, stories for behavior over time, a real session for policies and a browser for focus, rendering and teardown. Import `Story`, `Property`, `Devices`, `Leaks` and `TestNetwork` from `arcadekit/testing`.

## Specify behavior with a story

Start at tick zero with `Story.start(scene, props, options)`. Include a known `seed` for random behavior and supply any required `prepared` data. The cursor uses the actual rules and an explicit clock.

| Cursor operation | What it checks or changes |
| --- | --- |
| `send(action)` | Queues a request. Several sends before stepping preserve submission order. |
| `step(n, input)` | Applies controls for all n ticks. Queued actions run on the first. `step()` advances a single tick with neutral controls. |
| `at(tick)` | Asserts the current tick. It does not advance time. |
| `expect(model)` | Checks the model. A record can specify just the top-level fields that matter. |
| `emitted(event)` and `rejected(reason)` | Consume the next outcome in their respective queues. Check payloads as well as tags. |
| `expectNoEvents()` | Checks for outstanding events. Refusals are tracked separately. |
| `done()` | Fails on outstanding actions, events or refusals. Finish every story. |

In a scoped Effect test, `yield* Story.make(scene, props, options)` performs the final check on successful scope exit. For a specific receipt's action, tick and reason, inspect `scene.step(state, batch).receipts` directly. For timer actions inspect `frame.scheduled`.

Read [Test a scene](https://arcadekit.dev/guides/testing/).

## Choose cases that distinguish the rules

- Specify a legal path from the initial state to the goal, then restart. Check which values reset and which persist.
- Exercise each refusal and check that it leaves the protected values intact. Account for movement and other actions that still run on that tick.
- Test the tick before, on and after an expiry or crossing. A press that shares a tick with movement is decided before the scene's `step`.
- Submit two actions competing for the same resource on one tick. Verify order, receipts and the final balance. Check a due timer competing with a player action too.

## Generate inputs and reproduce failures

Put universal state constraints in scene `invariants`. Use `yield* Property.check(scene, props, options)` for generated play. Supply `invariant(frame, previous)` for properties comparing consecutive snapshots. Limit `runs` and `maxTicks` to a useful budget. For correlated actions or private timer actions, supply a suitable `batch` generator.

`seed` controls generation and shrinking. `gameSeed` fixes simulation draws. `checkpointEvery` compares restored play with uninterrupted play. On failure, save the shrunk scenario and failing tick. Use `Property.run` to keep that case as a regression. For a bug from live play, [record and verify a replay](./persistence.md).

Read [Advanced testing](https://arcadekit.dev/guides/advanced/).

## Check actual controls

Drive the same profile used by the game with `Devices.make(scene.spec.input, profile)`. Use the rig's `key`, `tap`, `touch`, `axis` and `button` operations. Schedule changes with `rig.at(tick, event)` and take one `rig.sample()` per tick. Pass `sample.input` as controls and `sample.commands` as actions to a direct step.

Check a held control across ticks, a tap between ticks, and cancellation with `rig.blur()`. A held gamepad control at refocus must return to neutral before it can activate again. Test actual focus and pointer capture in a browser.

## Test outside the scene

| Boundary | What to verify |
| --- | --- |
| Policies and services | Open the actual game inside an Effect scope with test services. Send, step and check the receipt. Wait for the service's own acknowledgement before asserting the side effect. A pure scene story never starts policies. |
| Browser | Focus the canvas, hold and release a control, try a fast tap, blur while moving, resize, win or lose and restart. Unmount, remount and check one press causes one action. |
| Cleanup | Use `Leaks.check` from `arcadekit/testing` with explicit resource trackers or counters. Check them after finalizers finish, including interrupted loads. |
| Multiplayer | Use `TestNetwork.pair` for delayed, duplicated or lost packets. Advance its clock independently of the simulation. Compare confirmed states after corrections. |

For local diagnosis, mount `Inspector` from `arcadekit/inspector` on a scoped handle to pause and inspect a tick. Use `Profiler` to distinguish simulation cost from display cost. Keep diagnostic mounts in development builds.

Read the [inspector](https://arcadekit.dev/guides/inspector/) and [profiling](https://arcadekit.dev/guides/profiling/) guides.
