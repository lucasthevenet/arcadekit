---
title: "Run a match"
topics: [core]
---

`Game.fromScene(Race)` creates a local game. Attach an Effect with `Game.withPolicy`, as in [the score policy](../../../../../../examples/ranked.ts). Its service requirements follow the game into `Game.open` and `Canvas.game`. Supply services with `Effect.provideService` or an Effect Layer.

```ts
import { Game } from "arcadekit"
import { Boost, Race } from "./examples/race.ts"

const run = Effect.gen(function*() {
  const match = yield* Game.open(Game.fromScene(Race), { runId: "practice" })
  const ticket = yield* match.send(new Boost())
  yield* match.step()
  return yield* ticket.awaitConfirmed
})

const receipt = await Effect.runPromise(Effect.scoped(run))
```

The caller drives a headless session. A browser host drives its own session. `BrowserHost.mountEffect` returns a scoped handle, `run` surfaces failures to the caller, and `mount` logs runtime failures while its Layer owns the host.

| Operation | Semantics |
| --- | --- |
| `send` | Enqueue for the next tick. `InputFull` signals the input bound, which defaults to 256. |
| `step` | Confirm one local tick. `PolicyBusy` leaves state and tickets untouched so a manual driver can retry. The browser host stops on overload. |
| `read(select)` and `changes(select)` | Read the latest state or stream the initial selection and distinct updates. Slow readers can skip intermediate states. |
| `events` | Stream new confirmed facts with a tick and zero-based index. `Lagged` identifies the first missed fact if the subscriber's buffer fills. The default is 256 facts. |
| `checkpoint` | Serialize the last committed state, including after a tick failure. |
| `awaitExit` and `stop` | Observe policy errors or a failed tick. Stopping interrupts outstanding work, closes pending tickets and ends active streams. |

One match-owned worker runs policies in fact order and then registration order. Its default queue holds 64 frames. Confirmation means the simulation committed the action. A policy can still be running or fail later. Wait for any required acknowledgment before leaving the scope. The queue is in memory. For persistent results see [durable results and delivery](/guides/outbox/).
