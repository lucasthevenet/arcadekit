---
title: "Compose scenes"
topics: [core, browser]
---

## Bind children to a scene

Use a child binding for gameplay that must keep running while its view is hidden or detached. [Slipstream](/guides/game/) uses one persistent arena. A parent can also select a child from its model.

```ts
const Campaign = Scene.define({
  name: "Campaign",
  clock: Race.spec.clock,
  model: Schema.Struct({ runId: Schema.NullOr(Schema.String) }),
  children: ({ model }) => ({
    race: model.runId === null ? undefined : Scene.child(Race, {
      key: model.runId, props: { runId: model.runId }
    })
  })
})
```

The runtime keeps an instance while its binding name, scene and key stay the same. Change the key to start a new run. Return `false`, `null` or `undefined` to remove it. Restore evaluates the same declaration against the saved parent state. There is no separate list of scenes or recovery callback for these children.

In a browser view, `h.children.race(WebRace)` places the existing run or returns `null` when absent. Place a matching renderer directly with `h.children.race(Track)`. Both can appear together as in [Rally](/guides/game/#place-the-arena-in-a-view). Use `h.children.race.active` to check presence. A temporary tooltip or menu can be an ordinary Effect UI component.

## Push and pop layers

Use a manual stack when covering and revealing layers must pause, hide or resume their simulations. A single parent uses one composition model.

[Wind Relay](../../../../../../examples/relay.ts) is a root scene. The lobby, race, pause menu and results screen are its children. The parent handles navigation. Race reports a finish, which can also trigger scoring or audio when Race runs alone.

```ts
import { Scene, Session } from "arcadekit"
import { Race } from "./examples/race.ts"
import { Lobby, Pause, Results, Start, PauseRun, Continue, ReturnHome } from "./examples/relay.ts"

const lobby = Scene.child(Lobby, { props: {} })
const run = ({ runId }: Scene.Props<typeof Race.spec>) => Scene.child(Race, {
  props: { runId },
  onEmit: {
    Finished: ($, { ticks }) => $.run(Scene.replace(Results, { runId, ticks }))
  }
})

const Relay = Scene.define({
  name: "WindRelay", actions: [Start, PauseRun, Continue, ReturnHome]
}).logic({
  initial: lobby,
  children: [Race, Pause, Results],
  restoreChild: { Race: run },
  update: {
    Start: ($, { runId }) => $.run(Scene.replace(run({ runId }))),
    PauseRun: $ => $.run(Scene.push(Pause, {})),
    Continue: $ => $.run(Scene.pop()),
    ReturnHome: $ => $.run(Scene.replace(lobby))
  }
})

const match = yield* Session.open(Relay, {})
yield* match.send(Relay, new Start({ runId: "practice" }))
yield* match.step()
```

The initial child belongs to the parent automatically. List other reachable definitions in `children`. A dynamic binding such as `run` can close over props. Supply it in `restoreChild` so loading a paused race restores its finish handler. Fixed initial bindings need no resolver.

## Child lifetimes

A manual stack belongs to its parent. `Scene.replace` retires the foreground layer. `Scene.push` covers it and `Scene.pop` reveals the same instances. The default is to pause covered scenes. Use `{ below: "sleep" }` to hide them or `{ below: "continue" }` to keep updating. `Scene.parallel` adds a sibling to the current layer. Control one member with `Scene.pause`, `Scene.sleep`, `Scene.resume` or `Scene.stop`.

The runtime updates children before parents so a parent can act on a fact in the same tick. `snapshot.scenes` lists the root and descendants in draw order. Use `parentId` to identify the owner, `current` for the focused child and `match.send(scene, action, { instance })` to target one specific generation. Give scenes unique names. Local children share a fixed tick rate.

## Load and switch safely

For scenes without a `prepared` schema, `Simulation.withPreparation(Scene.prepare(Race, state => acquireCourse(state.props.runId)))` runs after initialization. These resource hooks run in registration order and discard their results. Use `Effect.acquireRelease` or `Effect.addFinalizer` to tie resource lifetimes to the instance. A scene that needs data in `init` can declare a `prepared` schema as shown in [assets](/guides/assets/). `Scene.resources` adds an after-init hook to either kind of scene.

The initial scene finishes preparation before `Session.open` returns. Later loads run in the background while the old stack keeps ticking.

A manual driver can wait for readiness, advance the boundary, then observe the outcome.

```ts
const move = yield* match.transition(Scene.push(Pause, {}))
yield* move.awaitReady
yield* match.step()
yield* move.awaitCommitted
```

A browser driver advances automatically. Watch `snapshot.pending` and `snapshot.lastTransition` for pending replacements. A failed load reports `Session.TransitionFailed` with its key and Effect cause. The old stack stays playable. A newer request interrupts the previous load and fails its outstanding waits with `Session.Superseded`. A late completion cannot install an obsolete scene. Retiring a scene starts cleanup in the background. Match shutdown joins outstanding cleanup. Match-owned policies, including a score submission, can outlive their source scene.

## Mount the relay

[The Canvas example](../../../../../../examples/relay-canvas.ts) supplies a typed view for every registered scene using `Canvas.game(Relay).make({ size, views })`. In a browser app, start `Effect.runFork(play(canvas))` and interrupt the returned fiber to unmount. Focus the canvas, press Enter to start, Space to boost, P to pause and Enter to resume or leave results.

The active panel supplies input bindings. Actions go to the nearest scene that declares them, starting with the focused child and moving up the tree. Use `onPress` for keyboard actions and `onTransition` for local shortcuts. A transition can also use any button source, such as `onTransition: [Input.press(Input.gamepad("Start"), Scene.push(Pause, {}))]`. Input clears on a foreground change. On Canvas 2D, set `crossfadeMs: 150` beside `size` for an optional visual transition. The host blends the prior canvas bitmap with the incoming scene without retaining the old instance or delaying input. The WebGL and WebGPU adapters use immediate switches and report `Renderer.Unavailable` if a crossfade is requested.
