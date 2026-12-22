---
title: "Run a match"
topics: [core]
---

A root scene can own a party, a search and several matches. Define its contract with `Scene.define`, write behavior with `.logic` and pass that logic to a session or a presentation. The rules run headlessly. A browser view uses Effect UI for layout and controls and a viewport for drawing the world.

## Play one session

[Play Lumen Court](/play/pong/). The [court module](../../../../../../examples/pong/court.ts) holds the contract, the compiled `CourtLogic`, the canvas view of the court and the HTML page around it. The [entry point](../../../../../../examples/pong/pong-view.ts) owns the lifetime of all of them.

```ts
import { Effect } from "effect"
import { Actions } from "arcadekit"
import { Screen } from "arcadekit/browser"
import { Pad, WebCourt } from "./examples/pong/court.ts"

const game = document.getElementById("game")!
const running = Effect.runFork(Effect.scoped(Screen.run(WebCourt, game, { actions: [Pad] })))
```

`Screen.run` owns the clock, the devices and the surfaces of one tree. The root is a local scene that holds the one
session this game plays, and `h.viewport(CourtView)` draws the same scene the HTML around it reads.

Interrupt the fiber to release the session and remove the UI. If a game on the old runtime must keep running between displays, start it in an outer scope with `Session.start(logic, {})` and call `yield* BrowserHost.attach(screen, session, game)` in the display scope. Closing that scope releases the canvas and its listeners. The session keeps its clock and progress. An attachment forwards discrete messages and exposes `awaitExit` for display failures. The caller supplies any continuous inputs to its own clock. Use `BrowserHost.run` or `BrowserHost.mountEffect` to sample held controls automatically.

## Keep practice playable while joining

[Play Slipstream](/play/rally/). Boost during matchmaking, cancel while connecting, try a bad snapshot and leave a race. The [application](../../../../../../examples/rally/rally.ts) binds a local arena once. The party, lobby and matchmaking services come from [the browser layer](../../../../../../examples/rally/rally-view.ts).

```ts
const arena = Scene.child(ArenaLogic, { props: { map: "training" } })

const Rally = Scene.define({
  name: "Rally", clock: Tick.fixed(30),
  messages: [Play, CancelSearch, Leave],
  children: () => ({ arena })
})

const RallyLogic = Rally.logic({
  update: {
    Play: ($, { playlist }) => $.run(arena.join(matchmake(playlist))),
    CancelSearch: $ => $.run(arena.cancelJoin()),
    Leave: $ => $.run(arena.leave())
  }
})
```

Each running parent owns its arena and pending join. The scoped `matchmake` Effect releases the search before acquiring a client with `ClientHost.join`. A failed or cancelled join leaves the same practice instance playable. Once the client validates its first snapshot, the parent installs it at a tick boundary. Only the client advances its online clock. The viewport forwards player messages such as Boost. For continuous network controls, supply the sampler to `ClientHost.join` so it runs once per predicted tick. Leaving or disconnecting starts fresh practice. Restoring a save never starts a search or reconnects.

## Place the arena in a view

In [Rally](../../../../../../examples/rally/rally-track.ts), the parent places two views of the same bound child. The track renders on a canvas and the scoreboard uses HTML. Both target the live arena. Only the search and leave buttons send messages to the parent.

```ts
import { Browser, BrowserHost, Canvas } from "arcadekit/browser"

const track = (rivals: boolean) => Canvas.scene(ArenaLogic).make({
  size: [800, 360],
  profiles: [{ name: "Controls", onPress: { Space: new Boost() } }],
  view: (h, model) => h.paint("track", ctx => draw(ctx, model, h, rivals))
})

const TrainingGround = track(false)
const RaceCircuit = track(true)

const ArenaHud = Browser.scene(ArenaLogic).make({
  view: (h, model) => h.button.on("click", new Boost()).children(`Boost · ${model.boosts}`)
})

const WebRally = Browser.scene(RallyLogic).make({
  view: h => {
    const { arena } = h.children
    return h.main(
      arena(arena.hosted ? RaceCircuit : TrainingGround, { label: "Track" }),
      arena(ArenaHud),
      arena.pending
        ? h.button.on("click", new CancelSearch()).children("Cancel search")
        : arena.hosted
        ? h.button.on("click", new Leave()).children("Leave match")
        : h.button.on("click", new Play({ playlist: "race" })).children("Find match")
    )
  }
})

const play = BrowserHost.run(WebRally, {}, element).pipe(Effect.provide(services))
```

Define renderer screens outside `view`. A pending search keeps the training canvas mounted. Once the hosted arena takes over, the browser releases the old canvas and mounts the circuit. Removing both views leaves the arena running. Its [child binding](/guides/composition/) controls its lifetime. Use `Session.open(RallyLogic, {})` with the same services to drive the tree headlessly.

## Draw the current scene alongside HTML

Use `h.viewport(Board)` to draw **this scene**. Use `h.children.arena(Board)` to draw **that child**. Build each renderer with the same logic as the instance it draws. Both forms use the same placement options.

[Domino Run](../../../../../../examples/dominoes/dominoes-view.ts) lays out its [Three.js board](../../../../../../examples/dominoes/dominoes-three.ts), timer and controls in one browser view. A positioned HTML overlay can use `pointer-events: none` on read-only text so clicks reach the board.

```ts
const DominoRun = Browser.scene(scene).make({
  view: (h, model) => h.main(
    h.div.class("table").children(
      h.viewport(Board, { label: "Domino Run" }),
      h.output.class("timer").children(String(model.fallen))
    ),
    h.button.disabled(model.running).on("click", new Push()).children("Push first tile")
  )
})

const play = BrowserHost.run(DominoRun, {}, element)
```

The host ticks the local game once per simulation step and draws all its canvases from committed frames. Swapping a renderer replaces its canvas while preserving the current game. An ordinary Effect UI component can hold a local preference such as the camera angle in [Lantern Hill](../../../../../../examples/lighting/lighting-view.ts).

## Show multiple cameras

[Star Census](../../../../../../examples/quality/quality-view.ts) draws the same sky twice. The overview keeps its resolution when the main camera reduces its rendering cost.

```ts
const WebSurvey = Browser.scene(Survey).make({
  view: h => h.main(
    h.viewport(sky, { label: "Star field" }),
    h.viewport(overview, { label: "Visible region", input: false })
  )
})
```

- Give repeated placements of the same renderer distinct `key` values. A stable instance, renderer, input mode and key keep the canvas mounted.
- A renderer with `bindings`, `onPress` or `triggers` takes input by default. One viewport per instance can own these controls. Set `input: false` on secondary views. Two instances of the same logic can each have controls.
- On the scene kernel a viewport has no `onMount`, because the work it carried is a scene or an action. Where a click lands on a surface is `Actions.press({ surface: true })` with `Actions.pointer("x", { surface: true })`, as in [picking a flower](../../../../../../examples/ai/ai.ts); rebinding is the built-in `Actions.Bindings` scene, as in [Gate Rush](../../../../../../examples/input/input-canvas.ts).
- Provide renderer services such as the asset store to the browser host. `BrowserHost.run` and the mounted handle's `awaitExit` report `Browser.ViewportError` with the scene name and underlying cause when a viewport fails.

## Drive a session manually

Pass the result of `Scene.define(spec).logic(program)` straight to `Session.open`. A leaf returns its own state from `read`. A parent returns a snapshot with `scenes` and `current`, as in [Wind Relay](/guides/composition/). Both have the same lifecycle.

Use `Race.pipe(Scene.withPolicy(SubmitResult))` for a ranked variant, as in [the score policy](../../../../../../examples/race/ranked.ts). The original `Race` stays available for practice. Pass the configured scene to `Session.open` or `Canvas.scene` and provide the required services with `Effect.provideService` or a Layer.

```ts
import { Effect } from "effect"
import { Session } from "arcadekit"
import { Boost, Race } from "./examples/race/race.ts"

const run = Effect.gen(function*() {
  const match = yield* Session.open(Race, { runId: "practice" })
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

One match-owned worker runs policies in fact order and then registration order. Its default queue holds 64 frames. Confirmation means the simulation committed the message. A policy can still be running or fail later. Wait for any required acknowledgment before leaving the scope. The queue is in memory. For persistent results see [durable results and delivery](/guides/outbox/).

## Read controls by player ID

Store a `Player.Id` in the model wherever a rule needs to remember who controls something. For example, a car can start empty and take its driver from the first authenticated `Drive` message.

```ts
import { Schema } from "effect"
import { Input, Message, Player, Scene } from "arcadekit"

class Drive extends Message.player("Drive") {}

const Car = Scene.define({
  name: "Car",
  input: Input.layout({ move: Input.axis() }),
  model: Schema.Struct({ driver: Schema.NullOr(Player.Id), x: Schema.Finite }),
  messages: [Drive]
}).logic({
  init: () => ({ driver: null, x: 0 }),
  update: {
    Drive: $ => $.model.driver === null ? $.evolve({ driver: $.player.member }) : $.model
  },
  step: $ => $.evolve({ x: x => x + $.inputOf($.model.driver).move })
})
```

`$.inputOf(id)` reads the controls already sampled for this tick. An empty car gets neutral controls. A driver who disconnects stops moving the car and can resume after reconnecting. If someone else takes the seat, the old ID stays neutral. The game decides when to release the car or assign another driver.

Use `$.input` for slot zero, `$.player.input` for the sender of a player message and `$.players` for all slots in order. Scene updates and steps can read any member's controls by ID. ECS systems can use the same lookup for the controls they declare.

The [relay example](../../../../../../examples/players/arena.ts) gives each member of the match its own runner, keyed by `Player.Id`, instead of reconciling an array of runners by hand. A member of the roster has a runner, a member that leaves takes its runner with it, and whoever holds that member next starts at the line. State that has to outlive a member is banked by the scene above it, which is where the relay keeps its laps.

```ts
import { Scene, Player } from "arcadekit"
import { Runner, RunnerLogic } from "./examples/players/arena.ts"

declare const players: readonly Player.Id[]
const runners = players.map(key => Scene.child(RunnerLogic, { key, props: { length: 40 } }))
// A parent banks what a member leaves behind: `on: { Runner: { Lap: $ => $.evolve({ laps: n => n + 1 }) } }`.
export { Runner, runners }
```

## Migrate the alpha API

Change `Scene.define(spec).make(program)` to `Scene.define(spec).logic(program)`. Move the inline view to `Browser.scene(logic).make({ view })` and pass the completed screen and a container element to `BrowserHost.run`.

Declare all local children in [`children` on the parent definition](/guides/composition/). Return a named entry for each child that should exist. Replace navigation commands with model changes and use `status` for pause and sleep. Bind keyboard shortcuts to messages with `onPress` and other button sources with `triggers`. The parent declaration handles restore automatically.

Replace `h.viewport(draw, options)` with a renderer built by `Canvas.scene(logic).make`. Move shortcuts and bindings into that renderer. For direct Canvas drawing, return `h.paint("board", ctx => draw(ctx, frame))` from its view. Replace a separately mounted board and attached controls with one browser scene containing `h.viewport(Board)` and the HTML controls.

Pass the scene directly to `Session.open`, `Session.restore`, `Session.start` and the replay functions. Move modifiers to `Scene.withPolicy` and `Scene.withPreparation`. Use `scene.pipe(Scene.withPrepared(data))` for a fixture. Handle `Session.TickFailed` for tick errors and use `Message.Ticket` for confirmation.

Use `Canvas.scene(root).make({ size, view })` for a [shared renderer surface](/guides/composition/#draw-several-scenes-on-one-canvas). Place each child with `h.children`. Pixi, Three and Vgpu use the same convention.

Declare player messages once with `Message.player`. Remove custom command schemas and intent mappings. Change client submissions to `client.player.send(message)` and move network-only selectors to `client.prediction.read` or `client.prediction.changes` on a managed client. Upgrade all peers together to wire version 7. Composed checkpoints use format 4. Replay format 8 records slot membership changes, player messages and named child requests. Make new saves and recordings for this release.
