# arcadekit

Write a game as a synchronous TypeScript scene. Step it in a test, drive it with a browser clock, or open a headless match with Effect services. The same rules run in each case.

This branch is the **1.0.0-alpha.0** remake. It targets Effect 4 and ships one ESM package. Earlier versions of `arcadekit` have a different API.

## Run the examples

Use Node 24 and npm in this checkout.

```sh
npm ci
npm test
npm run example
npm run example:relay
```

[The console example](examples/play.ts) queues boosts at ticks 1, 2 and 31. The middle boost is refused. The runner finishes at tick 76, and a score service prints the result. No graphics or external services are required.

The [relay example](examples/play-relay.ts) starts in a lobby, pauses the race for 20 match ticks, reaches results at match tick 97 and returns to the lobby. The race itself still takes 76 ticks.

To try this branch in another app, run `npm pack` here, then install the resulting tarball alongside `effect@^4.2.1`. The package exposes three entry points.

| Import | Use |
| --- | --- |
| `arcadekit` | Scenes, tick clocks, typed messages, policies and scoped sessions |
| `arcadekit/testing` | A story cursor with an explicit clock and assertions |
| `arcadekit/browser` | Canvas 2D views, keyboard input and a scoped animation loop |

## A first scene

```ts
import { Schema } from "effect"
import { Input, Scene, Tick } from "arcadekit"

const Rink = Scene.define({
  name: "Rink",
  clock: Tick.fixed(60),
  input: { steer: Input.axis() },
  model: Schema.Struct({ x: Schema.Finite })
}).logic({
  init: () => ({ x: 160 }),
  step: $ => $.evolve({
    x: x => Math.max(8, Math.min(312, x + $.input.steer * 120 * $.dt))
  })
})

const start = Rink.initial({})
const next = Rink.step(start, { input: { steer: 1 } })
console.log(next.state.model.x) // 162
```

A tick samples a complete input state. An omitted axis is zero and an omitted button is false. `$.dt` is the step duration in seconds. Use `$.random()` for seeded draws and keep wall time, I/O and mutable external data out of rules. The engine freezes committed records and arrays. Avoid mutable containers and use synchronous schemas with JSON-compatible encodings.

### Draw the same scene

```ts
import { Effect, Fiber, Layer } from "effect"
import { BrowserHost, Canvas } from "arcadekit/browser"

const screen = Canvas.scene(Rink).make({
  size: [320, 180],
  bindings: { steer: Input.keys("ArrowLeft", "ArrowRight") },
  view: (h, frame) => h.circle("skater", {
    x: frame.lerp(m => m.x), y: 90, radius: 8, fill: "#137c72"
  })
})

export function mount(canvas: HTMLCanvasElement) {
  const fiber = Effect.runFork(Layer.launch(BrowserHost.mount(screen, {}, canvas)))
  return () => Effect.runPromise(Fiber.interrupt(fiber))
}
```

Use `mount` with a canvas in a browser app and click or tab into it to steer. The [complete example](examples/rink.ts) exports the running fiber. The host samples held keys each tick. Map one-shot actions with `onPress` using keyboard codes such as `Space`. Repeats are ignored. Losing focus clears the keys and resets the clock.

The clock rounds absolute timestamps to microseconds. The local default runs up to five ticks per frame, discards any excess elapsed time and reports the dropped count to the view. Use `{ backlog: "retain" }` to catch up across frames. Drawing interpolates between the last two committed states.

## Decisions and facts

[The race](examples/race.ts) declares the facts that each action can emit and the reasons a player can be refused.

```ts
import { Action, Event, Rejection } from "arcadekit"

class Boosted extends Event.make("Boosted", { readyAt: Schema.Int }) {}
class CoolingDown extends Rejection.make("CoolingDown", { remaining: Schema.Int }) {}
class Boost extends Action.make("Boost", {
  events: [Boosted],
  rejects: [CoolingDown]
}) {}
```

1. `decide.Boost` reads the current state and returns an array of facts or one refusal.
2. `evolve.Boosted` applies each fact before the next action is decided. Each action gets its own receipt.
3. `step` advances the world once. It may record additional declared facts such as `Finished`.
4. The scene validates the final model and checks its invariants before publishing a frame. If a check fails, the previous state is still valid.

Use `scene.decodeAction(unknown)` at input boundaries. It checks the tag and rejects unexpected fields. Use `scene.checkpoint(state)` and `yield* scene.restore(json)` to replay from a validated snapshot. Checkpoints contain the scene name, version, frequency, props, tick, model and random state. They exclude pending actions, live services and policy work. Bump the scene version when changing the meaning of saved data.

## Run a match

`Game.fromScene(Race)` creates a local game. Attach an Effect with `Game.withPolicy`, as in [the score policy](examples/ranked.ts). Its service requirements follow the game into `Game.open` and `Canvas.game`. Supply services with `Effect.provideService` or an Effect Layer.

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

One match-owned worker runs policies in fact order and then registration order. Its default queue holds 64 frames. Confirmation means the simulation committed the action. A policy can still be running or fail later. Wait for any required acknowledgment before leaving the scope. The queue is in memory and provides no durable delivery guarantee.

## Compose scenes

[Wind Relay](examples/relay.ts) connects a lobby, race, pause menu and results screen. The game declares its initial scene and the complete set of scenes it can enter. Use the same fixed tick rate for all scenes. Names must be unique, and a scene definition may have one live instance at a time.

```ts
import { Game, Route, Scene } from "arcadekit"
import { Finished, Race } from "./examples/race.ts"
import { Lobby, Pause, Results, Resumed, RunRequested } from "./examples/relay.ts"

const game = Game.make({
  name: "WindRelay",
  initial: Lobby,
  scenes: [Lobby, Race, Pause, Results],
  routes: [
    Route.on(Lobby, RunRequested, e => Scene.replace(Race, { runId: e.runId })),
    Route.on(Pause, Resumed, () => Scene.pop()),
    Route.on(Race, Finished, (e, state) => Scene.replace(Results, {
      runId: state.props.runId, ticks: e.ticks
    }))
  ]
})
```

`Game.open(game, {})` takes the initial scene's props. Send actions with `match.send(Race, new Boost())`, and pass continuous input to `match.step` keyed by scene name. `match.read(s => s.current)` returns the foreground instance. Check its `name` to narrow its model and props. `s.scenes` includes all instances in draw order. Each instance has a unique ID, a status and a local simulation tick. The match has its own tick counter.

Each step evaluates active scenes from the bottom of the stack upward, with siblings in insertion order. All scenes must succeed before the match publishes anything. A route sees a fact and its scene's final state for that tick. The first route to return a transition wins. Return `undefined` to keep looking. A routed request supersedes any pending manual request. The resulting frame contains the source scenes' receipts and a snapshot of the new stack. A new scene starts at tick zero and first advances on the following step.

| Request | Effect at the boundary |
| --- | --- |
| `Scene.replace(scene, props)` | Replace the foreground layer and its siblings. Replacing a scene with itself starts a fresh instance. |
| `Scene.push(scene, props)` | Cover the previous layer. By default it stays visible and paused. Pass `{ below: "sleep" }` to hide it or `{ below: "continue" }` to keep it running. |
| `Scene.pop()` | Close the foreground layer and uncover the previous one, preserving its local activity and state. |
| `Scene.parallel(scene, props)` | Add an independently ticking sibling to the foreground layer. It closes with that layer. |
| `Scene.pause(scene)`, `Scene.sleep(scene)`, `Scene.resume(scene)` | Freeze visibly, freeze and hide, or restore local activity. A covering layer still takes precedence. |
| `Scene.stop(scene)` | Remove a sibling or a whole layer. Use `match.stop` to close the last layer. |

### Load and switch safely

Use `Game.withPreparation(Scene.prepare(Race, state => acquireCourse(state.props.runId)))` with a scoped Effect to load required resources. Hooks run in registration order. Use `Effect.acquireRelease` or `Effect.addFinalizer` to tie resource lifetimes to the instance. Preparation results stay outside the simulation. The initial scene finishes preparation before `Game.open` returns. Later loads run in the background while the old stack keeps ticking.

A manual driver can wait for readiness, advance the boundary, then observe the outcome.

```ts
const move = yield* match.transition(Scene.push(Pause, {}))
yield* move.awaitReady
yield* match.step()
yield* move.awaitCommitted
```

A browser driver advances automatically. Watch `snapshot.pending` and `snapshot.lastTransition` for routed requests. A failed load reports `Game.TransitionFailed` with its key and Effect cause. The old stack stays playable. A newer request interrupts the previous load and fails its outstanding waits with `Game.Superseded`. A late completion cannot install an obsolete scene. Retiring a scene starts cleanup in the background. Match shutdown joins outstanding cleanup. Match-owned policies, including a score submission, can outlive their source scene.

### Mount the relay

[The Canvas example](examples/relay-canvas.ts) supplies a typed view for every registered scene using `Canvas.game(Relay).make({ size, views })`. In a browser app, start `Effect.runFork(play(canvas))` and interrupt the returned fiber to unmount. Focus the canvas, press Enter to start, Space to boost, P to pause and Enter to resume or leave results.

Only the active foreground scene receives keyboard input. Use `onPress` for actions and `onTransition` for local shortcuts. Input clears on a foreground change. Set `crossfadeMs: 150` beside `size` for an optional visual transition. The host blends the prior canvas bitmap with the incoming scene without retaining the old instance or delaying input.

## Test a scene

```ts
import { Story } from "arcadekit/testing"

Story.start(Rink, {})
  .step(30, { steer: 1 })
  .at(30)
  .expect({ x: 220 })
  .done()
```

`yield* Story.make(scene, props)` checks outstanding actions, events and refusals automatically on successful scope exit. [The race tests](test/race.test.ts) cover two actions on the same tick, the exact cooldown boundary and 5,565 schedules with checkpoint restores. [The type tests](test/contract.ts) exercise the public declarations, including invalid programs that must keep failing compilation.

This alpha supports locally authoritative matches. Checkpoints capture individual scene state. Whole-stack persistence, multiplayer rollback, ECS, physics, audio and additional renderers remain future work.
