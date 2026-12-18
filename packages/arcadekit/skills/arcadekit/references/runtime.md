# Run a game and own its resources

Import `Game`, `Session`, `Simulation`, `Scene` and `Policy` from `arcadekit`. Choose one driver for each session. Run Effect operations in the scope that owns the game.

## Choose a driver

| Need | Entry point | Tick owner |
| --- | --- | --- |
| Pure simulation, preview or unit test | `scene.initial(props)` and `scene.step(state, batch)` | The caller passes the last committed state. |
| Automatically driven local play | `Session.start(scene, props)` | The session owns its fixed clock and reports failures through `awaitExit`. |
| A session with policies, streams or recording | `yield* Session.open(game, props)` in an Effect scope | The caller invokes `session.step(input)`. |
| Effect UI scene | `BrowserHost.run(screen, props, element)` | The session owns its fixed clock. The browser draws committed frames. |
| Renderer with sampled controls | `BrowserHost.mountEffect(screen, props, canvas)` | The browser host owns animation frames, input and stepping. |
| Dedicated worker | `WorkerHost.open` paired with `WorkerHost.serve` from `arcadekit/worker` | The main thread requests steps and owns DOM input. |
| Network play | [Multiplayer](./multiplayer.md), or `ClientHost.join` from `arcadekit/client` with `ServerHost.start` | Each client predicts ahead of the authority by a measured lead. The authority confirms. |

## Keep the application running

Use one root scene for the application. Bind a child with `const arena = Scene.child(ArenaLogic, { props })` and `children: () => ({ arena })` on `Scene.define`. Return `$.run(arena.join(matchmake(playlist)))`, `$.run(arena.cancelJoin())` or `$.run(arena.leave())` from the parent's update. Keep the party in the root scope. Acquire the assignment in a shorter scope before calling `ClientHost.join`. Practice stays playable until a validated snapshot is ready. Only the client drives its online clock. Bound children recover locally on restore.

Run the tree with `Session.start(rootLogic, props)` or complete a presentation with `Browser.scene(rootLogic).make({ view })`. Place a child with `h.children.arena(WebArena)` for HTML or `h.children.arena(Track)` for a renderer. They can share the instance. Read `arena.pending`, `arena.hosted`, `arena.active` and `arena.status` from the view's `h.children`. Use `BrowserHost.attach(screen, session, element)` to mount a scoped view on a longer-lived session.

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

## Derive the scene tree from the model

The parent handles navigation actions directly. Use `onEmit` for a reusable child fact such as the result of a run. The same fact can trigger a policy. Keep state that must outlive a child in the parent.

```ts
import { Schema } from "effect"
import { Action, Simulation, Scene } from "arcadekit"
import { Harbor } from "../harbor/Harbor.ts"
import { CourseId } from "../run/Course.ts"
import { Run } from "../run/Run.ts"
import { Pause } from "./Pause.ts"
import { Results } from "./Results.ts"
import { RecordBest } from "./RecordBest.ts"

export class Depart extends Action.make("Depart", { input: { course: CourseId } }) {}
export class PauseRun extends Action.make("PauseRun") {}
export class Resume extends Action.make("Resume") {}
export class Home extends Action.make("Home") {}

const Model = Schema.Union([
  Schema.TaggedStruct("Harbor", {}),
  Schema.TaggedStruct("Running", { course: CourseId, paused: Schema.Boolean }),
  Schema.TaggedStruct("Results", { course: CourseId, ticks: Schema.Int, cleared: Schema.Boolean })
])
export const Root = Scene.define({
  name: "BeaconRun", clock: Run.spec.clock, model: Model, actions: [Depart, PauseRun, Resume, Home],
  children: ({ model }) => ({
    harbor: model._tag === "Harbor" && Scene.child(Harbor, { props: {} }),
    run: model._tag === "Running" && Scene.child(Run, {
      props: { course: model.course }, key: model.course, status: model.paused ? "paused" : "active",
      onEmit: {
        RunEnded: ($, { course, ticks, cleared }) => $.set({ _tag: "Results", course, ticks, cleared })
      }
    }),
    pause: model._tag === "Running" && model.paused && Scene.child(Pause, { props: {} }),
    results: model._tag === "Results" && Scene.child(Results, {
      props: { course: model.course, ticks: model.ticks, cleared: model.cleared }
    })
  })
}).logic({
  init: () => ({ _tag: "Harbor" }),
  update: {
    Depart: ($, { course }) => $.set({ _tag: "Running", course, paused: false }),
    PauseRun: $ => $.model._tag === "Running" ? $.set({ ...$.model, paused: true }) : $.model,
    Resume: $ => $.model._tag === "Running" ? $.set({ ...$.model, paused: false }) : $.model,
    Home: $ => $.set({ _tag: "Harbor" })
  }
})
export const Campaign = Simulation.fromScene(Root).pipe(Simulation.withPolicy(RecordBest))
```

A stable name, scene and key keep a child alive. Change the key to restart, or return `false` to release it. A paused scene stays visible without local input or ticks. A sleeping scene is also hidden. Siblings appear in declaration order. Restore uses this same declaration. Read [Compose scenes](https://arcadekit.dev/guides/composition/).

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
- **Requests and streams.** Return `$.run(request)` and declare `subscriptions` on the scene. Map replies to actions with `Command.match`. The instance owns both commands and streams. `Command.latest` lets a new selection supersede an older request. Route accepted gameplay results back as typed actions so replay can reproduce them.

Read [Load assets](https://arcadekit.dev/guides/assets/) and [Commands and subscriptions](https://arcadekit.dev/guides/commands/).
