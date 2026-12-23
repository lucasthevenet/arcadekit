---
title: "Replay and debug a run"
topics: [replay]
---

A recording holds what went into a session: the seed, the props, who was in the match and what each player did on each tick. The rules are deterministic, so the logic turns the same input back into the same run. The [replay example](../../../../../../examples/race/play-replay.ts) records a race and replays it.

```ts
import { Effect } from "effect"
import { Session } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { Boost, Race, RaceLogic } from "./examples/race/race.ts"

const inspect = Effect.gen(function*() {
  const live = yield* Session.run(
    Session.local(RaceLogic, { props: { runId: "practice" } }),
    { record: true, checkpointInterval: 15 }
  )
  for (let tick = 1; tick <= 76; tick++) {
    if (tick === 1 || tick === 31) live.send("0", Race, new Boost())
    yield* live.tick()
  }

  const recording = yield* Replay.decode(Replay.encode(live.recording()!))
  const finish = yield* Replay.verify(RaceLogic, recording)
  const boost = yield* Replay.run(RaceLogic, recording, { at: 31, seek: true })
  return [finish.tick, boost.model(Race)?.distance] // [76, 55]
})

await Effect.runPromise(inspect)
```

Player `"0"` is seat 0 of a local session. `Story.run` records every session, so a test gets a recording from `yield* story.recording(Race)`. A page records when `Browser.run` or `Browser.attach` receives `record: true`. With `attach`, read it from `handle.shell.sessions`.

Use the same logic that produced the recording. Replaying starts no effects and submits no scores, because a simulation has neither. A scene with [physics](/guides/physics2d/) needs its solver layer here too, at the version that made the recording.

## What to inspect

| Operation | Result |
| --- | --- |
| `Replay.run(logic, recording, { at, seek })` | The position at a tick, or at the end when you leave out `at`. With `seek` it starts from the closest earlier checkpoint. Without it, every tick runs. |
| `Replay.verify(logic, recording)` | Runs every tick and compares each checkpoint the recording carries. Returns the final position. |
| `Replay.diff(left, right)` | Where two recordings first part, or `undefined`. |
| `Snapshot.hash(json)` and `Snapshot.diff(left, right)` | Fingerprint a checkpoint, or find its first different field. Keys are compared in canonical order. Array order matters. |

A position has `tick`, `hash`, a JSON `checkpoint` and the `facts` of its last tick, which are the events that tick emitted. Read a scene with `position.model(Race)` and its ECS world with `position.world(Race)`. Pass the key as a second argument for one member of a collection.

`Replay.Diverged` gives the `tick`, the `scene`, a field `path` and the `expected` and `actual` values. It reports the first checkpoint that no longer matches. Record with `checkpointInterval: 1` to learn the exact tick. `Replay.SimulationFailed` carries the tick and the cause when a rule throws. A damaged recording, a recording of another scene and a tick outside the recording fail with `Replay.InvalidReplay`.

## Try another ending

A position's checkpoint starts a new session. Send different input and compare the two runs.

```ts
const branch = Effect.gen(function*() {
  const run = (resume?: string) => Effect.gen(function*() {
    const race = yield* Session.run(
      Session.local(RaceLogic, { props: { runId: "practice" }, ...(resume !== undefined && { resume }) }),
      { record: true }
    )
    if (resume === undefined) race.send("0", Race, new Boost())
    for (let tick = 0; tick < 30; tick++) yield* race.tick()
    return race.recording()!
  })
  const original = yield* run()
  const start = yield* Replay.run(RaceLogic, original, { at: 0 })
  const without = yield* run(start.checkpoint)
  return Replay.diff(original, without)?.tick // 1
})

await Effect.runPromise(branch)
```

## What a recording holds

- Only confirmed ticks. A prediction that rollback takes back is never recorded, and neither is a tick that failed.
- Only the simulation. Menus, the HUD, key bindings and browser timing are outside it. So are the requests a [policy](/guides/messages/#ask-a-service-about-an-event) makes. Its answer enters as a message, and the recording holds that message.
- A checkpoint every 60 ticks. Change it with `checkpointInterval`, or pass `0` for none. Checkpoints make seeking fast and give `verifySession` something to compare. Large ECS worlds and physics snapshots make them expensive.
- The whole session. Ticks do not expire, so leave recording off in a game that runs for hours.
- Public member IDs. Account keys, reconnect secrets and connection details stay outside the simulation. Review the props, messages and model before you share a recording, and only load recordings you trust.

This is replay format 9, which carries checkpoint format 5. Earlier recordings need the version of ArcadeKit that made them.

Run `pnpm run test:replay` to replay a Node Rapier recording in Chromium and a browser keyboard run in Node.
