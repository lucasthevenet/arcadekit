---
title: "Compose scenes"
topics: [core, browser]
---

## Share a simulation tick

Select one instance with `Scene.child` or a group with `Scene.childMany`. Each child has its own model, timers and random streams. The parent supplies the tick duration. A composed scene still has one `initial`, `step` and `checkpoint`, so you can use it directly with rollback, replay and workers.

```ts
import { Schema } from "effect"
import { Message, Scene, Tick } from "arcadekit"

class Reset extends Message.make("Reset") {}
const Counter = Scene.define({
  name: "Counter", model: Schema.Int, messages: [Reset]
}).logic({
  init: () => 0,
  step: $ => $.model + 1,
  update: { Reset: () => 0 }
})

const Board = Scene.define({
  name: "Board", clock: Tick.fixed(30), messages: [Reset],
  children: () => ({
    round: Scene.child(Counter, {}),
    lanes: Scene.childMany(Counter, { keys: ["north", "south"] })
  })
}).logic({
  update: { Reset: $ => $.children.lanes.send("north", new Reset()) }
})

const frame = Board.step(Board.initial({}))
const north = frame.state.children.lanes.north?.model
```

The selector receives `{ model, props, roster }`. Keep the binding name, scene and key stable to retain an instance. Props apply at creation. Changes to the roster take effect before submissions. Changes to the parent model select the children for the next tick. Keys must be unique within each group and run in the supplied order. A paused child keeps its state and skips timers, sends and steps. Removing a key discards its state.

Each active child steps before its parent. Use `$.children.round.get()` or `$.children.lanes.get(key)` to read a child's current model. Sends and `onEmit` reactions run in the same tick with a nesting limit of 32. An error aborts the whole tick. Child facts remain in `frame.childEvents` as encoded events with their paths and producer information. The parent can expose a fact to its own consumers with `$.emit`. Read committed children from `h.children` in a view. For example, `h.children.lanes.north?.model` reads one instance and `h.children.lanes.north?.(LaneView)` places its renderer. See [per-member scenes](/guides/game/#give-each-member-a-scene) for input routing and reconnects.

## Run the same tree in a session

A single `children({ model, props, roster })` declaration can mix conditional children, keyed groups and children with subscriptions. Direct calls to `step` compute state, events and command requests synchronously. A session owns the effects associated with each committed instance.

- Local play commits a successful tick immediately. Each child can own resources, policies, command requests and subscriptions. A failed tick publishes no partial state.
- In rollback, the authority commits those effects on confirmation. A prediction discarded before confirmation never opens a subscription or runs a command. Clients reconstruct the same child state without acquiring authority resources.
- Replay verifies the recorded inputs and transitions without running effects. A child that needs data in `init` must have it before simulation. For rollback, bind that data with `Scene.withPrepared` or pass it as props. A local session can also prepare new children asynchronously.

Adding children preserves the root session's `scene`, `player`, `players`, `send(message)`, `step(input)` and `read` operations. For example, `session.read(s => s.children.round.model)` reads the round in the board above. When a session manages multiple instances, use `session.send(scene, message, { instance })` to address one of them. A single binding can use `join`, `cancelJoin` and `leave` to switch to a session with its own clock. Keep that connection in the local parent outside the rollback simulation.

In [Wind Relay](../../../../../../examples/relay/relay.ts), the parent starts in the lobby. Starting a run selects the race. Pausing keeps the racer in place and adds a menu. The race reports `Finished` and the parent switches to results on the same tick.

```ts
import { Effect, Schema } from "effect"
import { Message, Scene, Session } from "arcadekit"
import { Race } from "./examples/race/race.ts"
import { Lobby, Pause, Results, Start, PauseRun, Continue, ReturnHome } from "./examples/relay/relay.ts"

class ShowResults extends Message.make("ShowResults", { input: { ticks: Schema.Int } }) {}
const Model = Schema.Union([
  Schema.TaggedStruct("Lobby", { paused: Schema.Boolean }),
  Schema.TaggedStruct("Racing", { runId: Schema.String, paused: Schema.Boolean }),
  Schema.TaggedStruct("Results", { runId: Schema.String, ticks: Schema.Int })
])
const home = () => ({ _tag: "Lobby", paused: false } as const)

const WindRelay = Scene.define({
  name: "WindRelay", model: Model, clock: Race.spec.clock,
  messages: [Start, PauseRun, Continue, ReturnHome, ShowResults],
  children: ({ model }) => ({
    lobby: model._tag === "Lobby" && Scene.child(Lobby, {
      props: {}, status: model.paused ? "sleeping" : "active"
    }),
    race: model._tag === "Racing" && Scene.child(Race, {
      key: model.runId, props: { runId: model.runId },
      status: model.paused ? "paused" : "active",
      onEmit: event => event._tag === "Finished" ? new ShowResults({ ticks: event.ticks }) : undefined
    }),
    pause: model._tag !== "Results" && model.paused && Scene.child(Pause, { props: {} }),
    results: model._tag === "Results" && Scene.child(Results, {
      props: { runId: model.runId, ticks: model.ticks }
    })
  })
}).logic({
  init: home,
  update: {
    Start: ($, { runId }) => $.set({ _tag: "Racing", runId, paused: false }),
    ShowResults: ($, { ticks }) => $.model._tag === "Racing"
      ? $.set({ _tag: "Results", runId: $.model.runId, ticks }) : $.model,
    PauseRun: $ => $.model._tag === "Results" ? $.model : $.set({ ...$.model, paused: true }),
    Continue: $ => $.model._tag === "Results" ? $.model : $.set({ ...$.model, paused: false }),
    ReturnHome: $ => $.set(home())
  }
})
```

## Handle child events

The child reports what happened with `$.emit`. Its parent listens through `onEmit` on that child binding. The callback receives the event and the child key. Return a message declared by the parent to run its `update`, or `undefined` to ignore the event. Wind Relay maps `Finished` to `ShowResults` and ignores the other race events. The same `Finished` event remains available to a score policy or an audio cue.

You can also provide a handler map. TypeScript requires one handler for every event tag. ArcadeKit looks up the handler when the child emits the event. In [Landing](../../../../../../examples/landing/landing-canvas.ts), the child emits only `Landed` and includes the elapsed ticks in its payload.

```ts
const landing = Scene.child(scene, {
  props: {},
  onEmit: {
    Landed: ({ ticks }) => new ShowResult({ ticks })
  }
})
```

During simulation, the parent processes mapped messages as the child emits them, before the parent finishes its step. An independent session delivers its confirmed events at the local tick boundary. Replay derives them from the child events, so they have no separate input receipts. Only ordinary parent messages can be returned. Player messages require an authenticated sender.

## Child lifetimes

The runtime keeps a child while its **binding name, scene and key** stay the same. Props initialize the instance. Change the key to start a new run with new props. Return `false`, `null` or `undefined` to remove a child and release its resources.

| Child status | Local ticks and player input | Visible | Keeps state and resources |
| --- | --- | --- | --- |
| `"active"` (default) | Yes | Yes | Yes |
| `"paused"` | No | Yes | Yes |
| `"sleeping"` | No | No | Yes |

A paused parent also pauses active descendants. A sleeping parent hides the entire subtree. An independently hosted session keeps its own network clock. To keep gameplay running under a menu, leave its status active and declare the menu alongside it.

```ts
const play = Effect.scoped(Effect.gen(function*() {
  const match = yield* Session.open(WindRelay, {})
  yield* match.send(WindRelay, new Start({ runId: "practice" }))
  const race = (yield* match.step()).state.current
  yield* match.send(WindRelay, new PauseRun())
  const paused = (yield* match.step()).state
  // WindRelay (active), Race (paused), Pause (active)
  yield* match.send(WindRelay, new Continue())
  const resumed = (yield* match.step()).state.current
  return { menu: paused.current.name, sameRace: resumed.id === race.id }
}))

await Effect.runPromise(play) // { menu: "Pause", sameRace: true }
```

Children step before their parent. The committed state applies to the next tick. `snapshot.scenes` lists parents before children and siblings in declaration order. `snapshot.current` follows the last active child at each level. Give different scene definitions unique names and share one fixed tick rate across the local tree. For multiple instances of one scene, use `match.send(scene, message, { instance: id })`.

## Place the child in a browser view

The parent owns the child even if its view is absent. In `Browser.scene`, place a renderer or an Effect UI view alongside HTML. Use `h.children.race(Track)` for a renderer and `h.children.race(WebRace)` for an HTML scene. Both can present the same instance, as in [Rally](/guides/game/#place-the-arena-in-a-view). `h.children.race.active` reports whether the child exists. Read `h.children.race.status` for its activity. Keyed groups use the same paths. For example, `h.children.lanes.north?.model` reads the north lane, and `h.children.lanes.north?.(LaneView)` places its view when present. A temporary tooltip can be an ordinary Effect UI component.

## Load and switch safely

For scenes without a `prepared` schema, `Scene.withPreparation(Scene.prepare(Race, state => acquireCourse(state.props.runId)))` runs after initialization. These resource hooks run in registration order and discard their results. Use `Effect.acquireRelease` or `Effect.addFinalizer` to tie resource lifetimes to the instance. A scene that needs data in `init` can declare a `prepared` schema as shown in [assets](/guides/assets/). `Scene.resources` adds an after-init hook to either kind of scene.

`Session.open` waits for the initial tree. Later changes prepare new siblings together while the previous children keep running. They switch together on a tick boundary. A browser host drives those ticks automatically. With `Session.open`, keep calling `match.step()` while work is pending.

`snapshot.pending` identifies outstanding work. A failed load leaves the previous children installed and reports `Session.TransitionFailed` through `snapshot.lastTransition`. Change the key to retry. Choosing a different set of children cancels obsolete work. A match-owned policy such as a score submission can finish after its source scene exits.

[Save and resume](/guides/save/) explains how a save made during a load preserves the installed children. For a persistent child that switches between a local and a hosted session, see [Rally](/guides/game/).

## Mount the relay

[The Canvas example](../../../../../../examples/relay/relay-canvas.ts) uses the same `WindRelay` logic as the headless session. A child view borrows the root's surface and clock. Only the root needs a size. Define a view for each binding you want to show.

```ts
import { BrowserHost, Canvas } from "arcadekit/browser"
import { Boost } from "./examples/race/race.ts"

const Home = Canvas.scene(Lobby).make({
  view: h => h.text("start", {
    x: 24, y: 80, font: "bold 20px sans-serif", fill: "#fff", value: "Enter to start"
  })
})

const Track = Canvas.scene(Race).make({
  profiles: [{ name: "Controls", onPress: { Space: new Boost() } }],
  view: h => h.circle("runner", {
    x: 24 + h.lerp(m => m.distance) * 4.32, y: 80, radius: 9, fill: "#7cedcf"
  })
})

const Menu = Canvas.scene(Pause).make({
  view: h => h.text("resume", {
    x: 24, y: 48, font: "bold 20px sans-serif", fill: "#fff", value: "Enter to resume"
  })
})

const Finish = Canvas.scene(Results).make({
  view: h => h.text("time", {
    x: 24, y: 80, font: "bold 20px sans-serif", fill: "#fff",
    value: `Finished in ${h.props.ticks} ticks. Enter to return`
  })
})

const screen = Canvas.scene(WindRelay).make({
  size: [480, 160],
  view: (h, model) => [
    h.rect("sky", { x: 0, y: 0, width: h.size[0], height: h.size[1], fill: "#102a43" }),
    h.children.lobby(Home, { profiles: [{ name: "Shortcuts", onPress: { Enter: new Start({ runId: "practice" }) } }] }),
    h.children.race(Track, { profiles: [{ name: "Shortcuts", onPress: { Space: new Boost(), KeyP: new PauseRun() } }] }),
    model._tag === "Racing" && !model.paused ? h.text("hint", {
      x: 24, y: 132, font: "14px sans-serif", fill: "#fff", value: "P to pause"
    }) : null,
    h.children.pause(Menu, { profiles: [{ name: "Shortcuts", onPress: { Enter: new Continue() } }] }),
    h.children.results(Finish, { profiles: [{ name: "Shortcuts", onPress: { Enter: new ReturnHome() } }] })
  ]
})

const mount = (canvas: HTMLCanvasElement) => BrowserHost.run(screen, {}, canvas)
```

The host paints the result of `view(h, model)` in order. Wind Relay draws the sky, places the current child, adds a hint during play and places the pause menu on top. A paused track stays visible. An absent or sleeping child returns `null`. Omitting a placement leaves the underlying game running.

Each named helper exposes `active` (a binding exists), `status` (`"active"`, `"paused"`, `"sleeping"` or `undefined`), `pending` (a session change is loading) and `hosted`. Use these to choose a different view of an existing child. Define those views once so the host can reuse their assets and native objects. A shared surface accepts one placement per child. A [browser scene](/guides/game/#place-the-arena-in-a-view) can display multiple viewports for the same child.

Keep `view` pure. The host can call a parent view with the proposed state to prepare an incoming child's [assets](/guides/assets/#give-each-view-its-own-assets) before committing a transition. Headless sessions never evaluate views.

In a browser app, start `Effect.runFork(mount(canvas))` and interrupt the returned fiber to unmount. Focus the canvas, press Enter to start, Space to boost, P to pause and Enter to resume or leave results.

The active panel supplies input bindings. Messages go to the nearest scene that declares them, starting with the focused child and moving up the tree. The track binds Space to `Boost`. Its placement replaces the defaults with Space for `Boost` and P for `PauseRun`. Race handles `Boost` and WindRelay handles `PauseRun`. A gamepad can send the same message with `triggers: [Input.press(Input.pad("Start"), new PauseRun())]`.

Input clears on a foreground change. On Canvas 2D, set `crossfadeMs: 150` beside `size` for an optional visual transition. The host blends the prior canvas bitmap with the incoming scene without retaining the old instance or delaying input. The WebGL and WebGPU adapters use immediate switches and report `Renderer.Unavailable` if a crossfade is requested.
