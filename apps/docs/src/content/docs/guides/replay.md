---
title: "Replay and debug a run"
topics: [replay]
---

Attach a recorder to an open session, composed match or browser handle. The [replay example](../../../../../../examples/race/play-replay.ts) records a race, closes it, then runs a second timeline from the same starting checkpoint.

```ts
import { Effect } from "effect"
import { Session } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { Boost, Race } from "./examples/race/race.ts"

const inspect = Effect.gen(function*() {
  const live = yield* Session.open(Race, { runId: "practice" })
  const recorder = yield* Replay.record(live, { checkpointInterval: 15 })
  for (let tick = 1; tick <= 76; tick++) {
    if (tick === 1 || tick === 31) yield* live.send(new Boost())
    yield* live.step()
  }
  const json = Replay.encode(yield* recorder.stop)
  const recording = yield* Replay.decode(json)
  const finish = yield* Replay.verify(Race, recording)
  const boost = yield* Replay.seek(Race, recording, 31)
  const fork = yield* Replay.branch(Race, recording, 30)
  const withoutBoost = yield* fork.step()
  return [finish.tick, boost.state.model.distance, withoutBoost.state.model.distance] // [76, 55, 43]
})

await Effect.runPromise(Effect.scoped(inspect))
```

Use the same logic that produced the recording. Verification, seeking and branching read the recorded data without starting live commands, acquiring resources or submitting confirmed scores. When a branch can enter a new child that needs prepared data, supply a pure fixture in `prepare`.

## What to inspect

| Operation | Result |
| --- | --- |
| `yield* recorder.snapshot` | An immutable recording so far. `yield* recorder.stop` also detaches the recorder. Closing the scope detaches it automatically. |
| `yield* Replay.verify(Race, recording)` | Re-executes every retained tick from the initial checkpoint, checking inputs, receipts, facts, state, routes and checkpoint fingerprints. Returns the final position. |
| `yield* Replay.seek(Race, recording, tick)` | Replays from the closest **earlier** checkpoint. Uses absolute ticks. The requested tick still runs, so its receipts and events are available. Use `verify` to check the entire prefix. |
| `yield* Replay.branch(Race, recording, tick)` | A fresh scoped headless handle at that position. Send new messages and step it independently. You can attach another recorder to this handle. |
| `Replay.diff(left, right)` | The first difference between two recordings with a common starting point, or `undefined`. |
| `Snapshot.hash(json)` and `Snapshot.diff(left, right)` | Fingerprint a checkpoint or locate its first different field, including nested scene and world data. Keys are compared in canonical order. Array order matters. |

A position contains `tick`, `state`, `hash` and a JSON `checkpoint`. Read the root model and its nested children through `state.model` and `state.children`, including when verifying a network recording. A single-scene position has `frame`. A composed position has `frames` for the source scenes that stepped, in simulation order. Its `state.current` and `state.scenes` show the committed tree after child selection. The initial position has no frame to report.

`Replay.Diverged` gives the first mismatching `tick`, the scene when applicable, a field `path` and the `expected` and `actual` values. `Replay.SimulationFailed` includes the tick, scene and thrown cause. Malformed, incompatible or out-of-range requests fail with `Replay.InvalidReplay`. If encoding a live tick fails, the recorder detaches and reports `Replay.RecordingError` through its snapshot and stop effects. The game keeps running.

## Recording boundaries and cost

- The recorder observes committed ticks, including the sampled controls and ordered messages with their outcomes. A failed tick or unprocessed command stays out of the recording. New children enter at the recorded tick with their loaded props and prepared data. Failed and pending loads have markers. The recording excludes loader errors, resources, policy results and browser timing.
- Verification and seeking run the synchronous scene rules and routes. They never call live policies, data loaders or resource hooks. Keep the simulation engine alive for Rapier scenes. A branch starts with fresh queues and no pending load. For future entries requiring prepared data, pass pure fixtures such as `{ prepare: { Course: props => ({ speed: props.index + 1 }) } }` as the fourth argument to `Replay.branch`.
- The default retains up to 3,600 ticks with a checkpoint every 60. Set `maxTicks` and `checkpointInterval` to change the budget. Old ticks expire in whole checkpoint intervals. Check `recording.initial.tick` and `recording.endTick` for the retained range.
- Recording computes a fingerprint every tick and stores model values and outcomes. ECS worlds use per-tick hashes and periodic full checkpoints. Use `{ worlds: "full" }` for exact world field paths on every tick. This can be expensive for large worlds and physics snapshots. Sessions without recorders skip this work.
- Supply the same optional `{ build: "rules-and-content-v2" }` to recording and playback when code or assets affect compatibility beyond the checkpoint versions. Fingerprints are diagnostic. Only load trusted recordings, and review props, messages and model data before sharing them.

Run `pnpm run test:replay` to replay a Node Rapier recording in Chromium and verify browser keyboard input in Node. This checks the installed builds on the same machine.

When a hosted child reports events, replay stores the confirmed snapshot the parent saw alongside those events. Offline verification can run the parent’s handlers without joining a session.

Replay format 8 stores the complete input of each slot. Ordered receipts carry commands once, so replay never submits a command twice. It records the ordered arena events once per frame. For deterministic children it verifies the binding path, encoded events, sources and nested checkpoint, including timers and random streams. Each emission range points to the submission, timer, step, system or reaction that produced it. Replay verifies these links even if the final state and event payloads match. Receipts record the submitted message and optional player, with the tick supplied by the frame.

The recording stores slot membership in checkpoints and records changes on the tick they took effect. Playback, verification, seeking and branching resolve each player message against that tick's roster. The recording includes public member IDs. Account keys, reconnect secrets, retry counters and connection generations stay outside the simulation. Committed tree edits still identify each join, cancellation or leave by its owner, binding name and instance ID. Earlier recordings require their original runtime.
