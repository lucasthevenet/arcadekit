---
title: "Replay and debug a run"
topics: [replay]
---

A recording captures the seed, the props, who was in the match, and each player's input on every tick. Replay runs the same rules with that input to reproduce the session.

Use `Pad` and `RaceGame` from [Test a game](/guides/testing/). The two boosts add 24 units to the 31 travelled by tick 31, so the replay should show a distance of 55.

```ts
import { Effect } from "effect"
import { Session } from "arcadekit"
import { Replay } from "arcadekit/replay"

const inspect = Effect.gen(function*() {
  const live = yield* Session.run(
    Session.local(RaceGame, { props: { runId: "practice" } }),
    { record: true, checkpointInterval: 15 }
  )
  for (let tick = 1; tick <= 76; tick++) {
    if (tick === 1 || tick === 31) live.press("0", Pad.Boost)
    yield* live.tick()
  }

  const recording = yield* Replay.decode(Replay.encode(live.recording()!))
  const finish = yield* Replay.verify(RaceGame, recording)
  const boost = yield* Replay.run(RaceGame, recording, { at: 31, seek: true })
  return [finish.tick, boost.read(race => race.distance)] // [76, 55]
})

await Effect.runPromise(inspect)
```

Player `"0"` is seat 0 of a local session. A page records its matches when `Browser.run` or `Browser.attach` receives `record: true`, and `Story.run` always does. The node that added the match reads the tape with `yield* match.recording`. It is an `Option`, which is `None` while an online match is still connecting.

Use the same rules that produced the recording. Replaying starts no effects and submits no scores, because the nodes of a game have neither. A game with [physics](/guides/physics2d/) needs its solver layer here too, at the version that made the recording.

## What to inspect

| Operation | Result |
| --- | --- |
| `Replay.run(game, recording, { at, seek })` | The position at a tick, or at the end when you leave out `at`. With `seek` it starts from the closest earlier checkpoint. Without it, every tick runs. |
| `Replay.verify(game, recording)` | Runs every tick and compares each checkpoint the recording carries. Returns the final position. |
| `Replay.diff(left, right)` | Where two recordings first part, or `undefined`. |
| `Snapshot.hash(json)` and `Snapshot.diff(left, right)` | Fingerprint a checkpoint, or find its first different field. Keys are compared in canonical order. Array order matters. |

A position has `tick`, `hash`, a JSON `checkpoint` and the `facts` of its last tick, which are the messages the game announced in it. Ask the root node something with `position.read(race => race.distance)`.

`Replay.Diverged` gives the `tick`, the path of the `node`, the `path` in the checkpoint and the `expected` and `actual` values. A path that ends in `cells, 0` means the first `Node.state` that the node creates. It reports the first checkpoint that no longer matches. Record with `checkpointInterval: 1` to learn the exact tick. `Replay.SimulationFailed` carries the tick and the cause when a rule throws. A damaged recording, a recording of another game and a tick outside the recording fail with `Replay.InvalidReplay`.

## Try another ending

A position's checkpoint starts a new session. Send different input and compare the two runs.

```ts
const branch = Effect.gen(function*() {
  const run = (resume?: string) => Effect.gen(function*() {
    const race = yield* Session.run(
      Session.local(RaceGame, { props: { runId: "practice" }, ...(resume !== undefined && { resume }) }),
      { record: true }
    )
    if (resume === undefined) race.press("0", Pad.Boost)
    for (let tick = 0; tick < 30; tick++) yield* race.tick()
    return race.recording()!
  })
  const original = yield* run()
  const start = yield* Replay.run(RaceGame, original, { at: 0 })
  const without = yield* run(start.checkpoint)
  return Replay.diff(original, without)?.tick // 1
})

await Effect.runPromise(branch)
```

## What a recording holds

- Only confirmed ticks. A prediction that rollback takes back is never recorded, and neither is a tick that failed.
- Only the match. Menus, the HUD, key bindings and browser timing are outside it. So are the requests a [policy](/guides/messages/#ask-a-service) makes. Its answer enters as a message, and the recording holds that message in `told` of its tick.
- A checkpoint every 60 ticks. Change it with `checkpointInterval`, or pass `0` for none. Checkpoints make seeking fast and give `Replay.verify` something to compare. Large ECS worlds and physics snapshots make them expensive.
- The whole session. Ticks do not expire, so leave recording off in a game that runs for hours.
- Public member IDs. Account keys, reconnect secrets and connection details stay outside the simulation. Review the props, the input and the state of the nodes before you share a recording, and only load recordings you trust.

This is replay format 12, which carries checkpoint format 7. Earlier recordings need the version of ArcadeKit that made them.

Run `pnpm run test:replay` to replay a Node Rapier recording in Chromium and a browser keyboard run in Node.
