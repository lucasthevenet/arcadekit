---
title: "Run a match"
topics: [core]
---

Write your application as an Effect. Keep the application alive across a party, a search and several matches. A `Simulation` describes reusable rules. A `Session` owns one execution and its clock, queues and resources. `Game` connects a view to that execution.

## Play one session

[Play Lumen Court](/play/pong/) or read its [scene](../../../../../../examples/pong.ts) and [view](../../../../../../examples/pong-view.ts). A solo application only needs a view and a local session.

```ts
import { Game, Session } from "arcadekit"
import { PongSimulation, type Court } from "./examples/pong.ts"

export const solo = <E, R>(view: Game.View<Court, E, R>) =>
  Game.play(view, Session.start(PongSimulation, {}))
```

`Game.play` mounts the view, opens the session, waits for `awaitExit` and releases both. Its Effect preserves the exit value, failures and service requirements. `Session.start` samples `options.input` at the fixed tick rate. A slow policy retains the pending sample. Sampling, simulation and policy failures reach `awaitExit`. This handle has no `step`.

## Replace a session

[Play Slipstream](/play/rally/) and try canceling a search, selecting a bad snapshot, leaving a match and disconnecting. The [application](../../../../../../examples/rally.ts) gets its party, lobby and matchmaking services from [the browser layer](../../../../../../examples/rally-view.ts). Its practice run keeps accepting boosts until the client validates its first snapshot.

```ts
import { Effect } from "effect"
import { Game, Session } from "arcadekit"
import { ClientHost } from "arcadekit/client"
import { Arena, OnlineArena, type Gameplay } from "./examples/rally.ts"

export const round = (view: Game.View<Gameplay>, assignment: ClientHost.Assignment<string>) =>
  Effect.scoped(Effect.gen(function*() {
    const screen = yield* Game.viewport(view)
    const practice = Session.start(Arena, { map: "training" })
    yield* screen.show(practice)
    const joined = yield* Effect.result(screen.show(ClientHost.join(OnlineArena, assignment)))
    if (joined._tag === "Success") {
      yield* Effect.result(joined.success.awaitExit)
      yield* screen.show(practice)
    }
    // Keep the application scope alive until the user leaves.
    return yield* Effect.never
  }))
```

- The view mounts once. Read its `current()` getter on each frame. It returns `undefined` before first publication and while the previous session releases its resources.
- `show` acquires in a private scope. Concurrent calls serialize. Interrupt a search or a pending join to withdraw it. A failed or canceled acquisition closes its own resources and leaves the previous session playable.
- A successful swap detaches the old handle, closes owned tickets and resources, then publishes the ready session. Reusing the practice Effect starts a fresh run. To lend an outer-scoped handle to one or more views, use `screen.show(Effect.succeed(live))`. The original scope still owns it.
- `BrowserHost.view(canvas, options)` mounts the renderer and devices once. It clears previous input at the first repaint of a new owner. Deliver player actions through `session.player.send` and use `read` for confirmed state. Managed sessions already own their clocks.
- Keep searches in short scopes. A transferable [assignment](/guides/server/#join-from-the-client) acquires its connection during the join. A roster stays fixed within a match. Session replacement is outside deterministic scene routing and replay.

## Drive a session manually

`Simulation.fromScene(Race)` describes a single simulation. Attach an Effect with `Simulation.withPolicy`, as in [the score policy](../../../../../../examples/ranked.ts). Its service requirements follow the game into `Session.open` and `Canvas.game`. Supply services with `Effect.provideService` or an Effect Layer.

```ts
import { Effect } from "effect"
import { Simulation, Session } from "arcadekit"
import { Boost, Race } from "./examples/race.ts"

const run = Effect.gen(function*() {
  const match = yield* Session.open(Simulation.fromScene(Race), { runId: "practice" })
  const ticket = yield* match.send(new Boost())
  yield* match.step()
  return yield* ticket.awaitConfirmed
})

const receipt = await Effect.runPromise(Effect.scoped(run))
```

The caller drives a headless session. `BrowserHost.mountEffect` drives a manual session on animation frames. It returns a scoped handle. `BrowserHost.run` surfaces failures to the caller, and `mount` logs runtime failures while its Layer owns the host.

| Operation | Semantics |
| --- | --- |
| `send` | Enqueue for the next tick. `InputFull` signals the input bound, which defaults to 256. |
| `step` | Confirm one local tick. `PolicyBusy` leaves state and tickets untouched so a manual driver can retry. The browser host stops on overload. |
| `read(select)` and `changes(select)` | Read the latest state or stream the initial selection and distinct updates. Slow readers can skip intermediate states. |
| `events` | Stream new confirmed facts with a tick and zero-based index. `Lagged` identifies the first missed fact if the subscriber's buffer fills. The default is 256 facts. |
| `checkpoint` | Serialize the last committed state, including after a tick failure. |
| `awaitExit` and `stop` | Observe policy errors or a failed tick. Stopping interrupts outstanding work, closes pending tickets and ends active streams. |

One match-owned worker runs policies in fact order and then registration order. Its default queue holds 64 frames. Confirmation means the simulation committed the action. A policy can still be running or fail later. Wait for any required acknowledgment before leaving the scope. The queue is in memory. For persistent results see [durable results and delivery](/guides/outbox/).

## Migrate the alpha API

Move definition constructors and modifiers to `Simulation`, including `fromScene`, `make`, `withPolicy` and `withPreparation`. Move `open`, `restore`, runtime handles and lifecycle errors to `Session`. Use `Simulation.TickFailed` for tick errors and `Action.Ticket` for confirmation. Direct scene shorthand works for scenes without required prepared data. Use `Simulation.fromScene(scene, { prepared })` when initialization needs it.

Declare player actions once with `Action.player`. Remove custom command schemas and intent mappings. Change client submissions to `client.player.send(action)` and move network-only selectors to `client.prediction.read` or `client.prediction.changes` on a managed client. Upgrade all peers together to wire version 4. Replay format 2 records deterministic player slots. Make new recordings for this release.
