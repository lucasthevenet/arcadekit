---
title: "Compose scenes"
topics: [core, browser]
---

[Wind Relay](../../../../../../examples/relay.ts) connects a lobby, race, pause menu and results screen. The game declares its initial scene and the complete set of scenes it can enter. Use the same fixed tick rate for all scenes. Names must be unique, and a scene definition may have one live instance at a time.

```ts
import { Simulation, Route, Scene } from "arcadekit"
import { Finished, Race } from "./examples/race.ts"
import { Lobby, Pause, Results, Resumed, RunRequested } from "./examples/relay.ts"

const game = Simulation.make({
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

`Session.open(game, {})` takes the initial scene's props. Send actions with `match.send(Race, new Boost())`, and pass continuous input to `match.step` keyed by scene name. `match.read(s => s.current)` returns the foreground instance. Check its `name` to narrow its model and props. `s.scenes` includes all instances in draw order. Each instance has a unique ID, a status and a local simulation tick. The match has its own tick counter.

Each step evaluates active scenes from the bottom of the stack upward, with siblings in insertion order. All scenes must succeed before the match publishes anything. A route sees a fact and its scene's final state for that tick. The first route to return a transition wins. Return `undefined` to keep looking. A routed request supersedes any pending manual request. The resulting frame contains the source scenes' receipts and a snapshot of the new stack. A new scene starts at tick zero and first advances on the following step.

| Request | Effect at the boundary |
| --- | --- |
| `Scene.replace(scene, props)` | Replace the foreground layer and its siblings. Replacing a scene with itself starts a fresh instance. |
| `Scene.push(scene, props)` | Cover the previous layer. By default it stays visible and paused. Pass `{ below: "sleep" }` to hide it or `{ below: "continue" }` to keep it running. |
| `Scene.pop()` | Close the foreground layer and uncover the previous one, preserving its local activity and state. |
| `Scene.parallel(scene, props)` | Add an independently ticking sibling to the foreground layer. It closes with that layer. |
| `Scene.pause(scene)`, `Scene.sleep(scene)`, `Scene.resume(scene)` | Freeze visibly, freeze and hide, or restore local activity. A covering layer still takes precedence. |
| `Scene.stop(scene)` | Remove a sibling or a whole layer. Use `match.stop` to close the last layer. |

## Load and switch safely

For scenes without a `prepared` schema, `Simulation.withPreparation(Scene.prepare(Race, state => acquireCourse(state.props.runId)))` runs after initialization. These resource hooks run in registration order and discard their results. Use `Effect.acquireRelease` or `Effect.addFinalizer` to tie resource lifetimes to the instance. A scene that needs data in `init` can declare a `prepared` schema as shown below. `Scene.resources` adds an after-init hook to either kind of scene.

The initial scene finishes preparation before `Session.open` returns. Later loads run in the background while the old stack keeps ticking.

A manual driver can wait for readiness, advance the boundary, then observe the outcome.

```ts
const move = yield* match.transition(Scene.push(Pause, {}))
yield* move.awaitReady
yield* match.step()
yield* move.awaitCommitted
```

A browser driver advances automatically. Watch `snapshot.pending` and `snapshot.lastTransition` for routed requests. A failed load reports `Session.TransitionFailed` with its key and Effect cause. The old stack stays playable. A newer request interrupts the previous load and fails its outstanding waits with `Session.Superseded`. A late completion cannot install an obsolete scene. Retiring a scene starts cleanup in the background. Match shutdown joins outstanding cleanup. Match-owned policies, including a score submission, can outlive their source scene.

## Mount the relay

[The Canvas example](../../../../../../examples/relay-canvas.ts) supplies a typed view for every registered scene using `Canvas.game(Relay).make({ size, views })`. In a browser app, start `Effect.runFork(play(canvas))` and interrupt the returned fiber to unmount. Focus the canvas, press Enter to start, Space to boost, P to pause and Enter to resume or leave results.

Only the active foreground scene receives device input. Use `onPress` for keyboard actions and `onTransition` for local shortcuts. A transition can also use any button source, such as `onTransition: [Input.press(Input.gamepad("Start"), Scene.push(Pause, {}))]`. Input clears on a foreground change. On Canvas 2D, set `crossfadeMs: 150` beside `size` for an optional visual transition. The host blends the prior canvas bitmap with the incoming scene without retaining the old instance or delaying input. The WebGL and WebGPU adapters use immediate switches and report `Renderer.Unavailable` if a crossfade is requested.
