# Run a game and own its resources

Import `Game`, `Session`, `Simulation`, `Scene`, `Route` and `Policy` from `arcadekit`. Choose one driver for each session. Run Effect operations in the scope that owns the game.

## Choose a driver

| Need | Entry point | Tick owner |
| --- | --- | --- |
| Pure simulation, preview or unit test | `scene.initial(props)` and `scene.step(state, batch)` | The caller passes the last committed state. |
| Automatically driven local play | `Session.start(scene, props)` | The session owns its fixed clock and reports failures through `awaitExit`. |
| A session with policies, streams or recording | `yield* Session.open(game, props)` in an Effect scope | The caller invokes `session.step(input)`. |
| Local browser play | `BrowserHost.run` or `BrowserHost.mountEffect` from `arcadekit/browser` | The browser host owns animation frames, input and stepping. |
| Dedicated worker | `WorkerHost.open` paired with `WorkerHost.serve` from `arcadekit/worker` | The main thread requests steps and owns DOM input. |
| Network play | [Multiplayer](./multiplayer.md), or `ClientHost.join` from `arcadekit/client` with `ServerHost.start` | Each client predicts ahead of the authority by a measured lead. The authority confirms. |

## Keep the application running

Use `Game.play(view, Session.start(scene, props))` for one scoped run. For multiple sessions, open `const screen = yield* Game.viewport(view)` in the application scope. Let the view read `current()` on each frame. Call `yield* screen.show(practice)`, then run a scoped search and call `screen.show(ClientHost.join(online, assignment))`. Failures and cancellations preserve practice. A successful swap releases the prior session. Reuse the practice Effect for a new run. A parent can lend a live session to multiple views with `Effect.succeed(live)`.

## Drive a manual session

1. Build a game with `Simulation.fromScene(scene)`. Open `yield* Session.open(game, props)` in an Effect scope. Supply any required services around the scope.
2. Queue an action with `const ticket = yield* session.send(action)`. This reserves a place for the next tick.
3. Advance with `yield* session.step(input)`. Read the receipt with `yield* ticket.awaitConfirmed` after stepping. Waiting on a ticket before a manual step would stall this driver.
4. Use `session.read(select)` for the latest selection and `session.changes(select)` for distinct updates. A slow consumer can skip intermediate selections. Use `session.events` for confirmed facts and handle `Session.Lagged` if a reader falls behind.

`Session.InputFull` means the queue is full. `Session.PolicyBusy` on a manual step leaves queued work intact so the driver can retry. A browser host stops on overload. Observe `awaitExit` for a failed tick or policy.

A practice driver can check a player's first interaction without the campaign, a renderer or a profile store. The keeper tries the lamp at the starting position. The request is refused and the pilot still moves the boat to 42.

```ts
// src/game/Practice.ts
import { Effect } from "effect"
import { Simulation, Session } from "arcadekit"
import { Run } from "../run/Run.ts"
import { LightBeacon } from "../run/Run.actions.ts"

export const Practice = Simulation.fromScene(Run)

export const firstTick = Effect.scoped(Effect.gen(function*() {
  const session = yield* Session.open(Practice, { course: "cove" })
  const ticket = yield* session.player.send(new LightBeacon())
  yield* session.step({ move: 1 })
  const receipt = yield* ticket.awaitConfirmed
  return { receipt, x: yield* session.read(s => s.model.x) }
}))
```

Read [Run a match](https://arcadekit.dev/guides/game/) and [worker simulation](https://arcadekit.dev/guides/worker/).

## Compose scenes when lifetimes differ

Use `Simulation.make({ name, initial, scenes, routes })` when a menu, level or results screen needs its own lifecycle. Define event-driven transitions with `Route.on(scene, EventClass, handler)`. A route can return a transition such as `Scene.push(menu, props)` or `Scene.pop()`.

- Register every scene, including the initial one. Use unique names, one live instance per definition and a shared tick rate. Pass the initial scene's props when opening the game.
- `Scene.push` pauses the visible layer underneath by default. Choose `below: "sleep"` to hide it or `below: "continue"` to keep it ticking. `Scene.pop()` uncovers it. `Scene.replace` creates a fresh foreground, even when replacing a scene with itself.
- `Route.on` sees the source event and that scene's final state for the tick. The first route that returns a transition wins. A new scene starts at local tick zero when the transition commits. It first advances on the following tick.
- Address a composed match with `yield* match.send(scene, action)`. Pass controls keyed by scene name to `match.step` for manual ticks. Inspect `snapshot.current.name` to narrow the active scene.
- For a manual transition, request `const ticket = yield* match.transition(Scene.push(menu, props))`, wait on `ticket.awaitReady`, advance a tick, then wait on `ticket.awaitCommitted`. In the browser the host steps automatically.

If the destination needs loading, the old stack keeps ticking during preparation. Watch `snapshot.pending` and `snapshot.lastTransition` for progress and failures. Keep the current scene usable or give the player a way to retry if the destination fails to load.

The campaign starts in the harbor. Choosing a course replaces it with `Run`. The [browser](./browser.md) pushes a pause menu over play. Both a clear and a timeout lead to results. The menu and results definitions are omitted here.

```ts
// src/game/Campaign.ts
import { Simulation, Route, Scene } from "arcadekit"
import { Harbor, Departed } from "../harbor/Harbor.ts"
import { Run } from "../run/Run.ts"
import { RunEnded } from "../run/Run.actions.ts"
import { Pause, Resumed } from "./Pause.ts"
import { Results, Returned } from "./Results.ts"
import { RecordBest } from "./RecordBest.ts"

export const Campaign = Simulation.make({
  name: "BeaconRun", initial: Harbor, scenes: [Harbor, Run, Pause, Results],
  routes: [
    Route.on(Harbor, Departed, e => Scene.replace(Run, { course: e.course })),
    Route.on(Pause, Resumed, () => Scene.pop()),
    Route.on(Run, RunEnded, e => Scene.replace(Results, {
      course: e.course, ticks: e.ticks, cleared: e.cleared
    })),
    Route.on(Results, Returned, () => Scene.replace(Harbor, {}))
  ]
}).pipe(Simulation.withPolicy(RecordBest))
```

Read [Compose scenes](https://arcadekit.dev/guides/composition/).

## React to confirmed facts

Use `Policy.on(scene, EventClass).make(handler)` for an Effect that should run after confirmation. Install it on the game with `game.pipe(Simulation.withPolicy(policy))`. Supply services around `Session.open` or the [browser host](./browser.md). Use `Canvas.game(gameWithPolicies)` to retain the policies. `Canvas.scene(scene)` constructs a fresh game from the scene.

Policies run in confirmed event order on the authority. Their context includes the committed model for the tick. If a handler needs a per-event value, include it in the fact. A confirmed ticket means the simulation committed. A policy can still be running or fail later. Wait for any required acknowledgement before scope exit. For work that must survive a process restart, see [durable results](./persistence.md).

An unhandled policy failure ends the session. Decide which effects are essential. In Beacon Run, the results screen can show the finish time immediately. The campaign tries to [save a personal best](./persistence.md) only for a clear. A failed write should leave the crew free to play again. Report that failure and avoid claiming a record was saved until the write succeeds.

```ts
// src/game/RecordBest.ts
import { Effect } from "effect"
import { Policy } from "arcadekit"
import { Run } from "../run/Run.ts"
import { RunEnded } from "../run/Run.actions.ts"
import { recordBest } from "../profile/BestTimes.ts"

export const RecordBest = Policy.on(Run, RunEnded).make(({ event }) => {
  if (!event.cleared) return Effect.void
  return recordBest(event.course, event.ticks).pipe(
    Effect.asVoid,
    Effect.catch(error => Effect.logWarning("Could not save best time", event.course, error._tag))
  )
})
```

## Bind resources to the right lifetime

- **Data required by the rules.** In a composition, declare `prepared` and attach a loader with `Simulation.withPreparation(Scene.prepare(scene, load))`. The result is validated before `init` and included in checkpoints. For direct play or `Simulation.fromScene`, pass prepared data in the initialization options.
- **Per-instance resources.** Attach `Scene.resources(scene, acquire)` with `Simulation.withPreparation` on the composition. Use `Effect.acquireRelease` or `Effect.addFinalizer` inside the hook. Resources are acquired after initialization and reacquired on restore.
- **Requests and streams.** Use `Command` and `Subscription` from `arcadekit/commands` in the owning scope. `Command.latest` lets a new selection supersede an older request. Route accepted gameplay results back as typed actions so replay can reproduce them.

Read [Load assets](https://arcadekit.dev/guides/assets/) and [Commands and subscriptions](https://arcadekit.dev/guides/commands/).
