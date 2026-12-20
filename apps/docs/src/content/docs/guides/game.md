---
title: "Run a match"
topics: [core]
---

A root scene can own a party, a search and several matches. Define its contract with `Scene.define`, write behavior with `.logic` and pass that logic to a session or a presentation. The rules run headlessly. A browser view uses Effect UI for layout and controls and a viewport for drawing the world.

## Play one session

[Play Lumen Court](/play/pong/). The [Pong module](../../../../../../examples/pong/pong.ts) exports the contract and the compiled `PongLogic`. Its [browser view](../../../../../../examples/pong/pong-court.ts) adds the court, input and score. The [entry point](../../../../../../examples/pong/pong-view.ts) owns both lifetimes.

```ts
import { Effect } from "effect"
import { BrowserHost } from "arcadekit/browser"
import { WebPong } from "./examples/pong/pong-court.ts"

const game = document.getElementById("game")!
const running = Effect.runFork(BrowserHost.run(WebPong, {}, game))
```

Interrupt the fiber to release the session and remove the UI. If the game must keep running between displays, start it in an outer scope with `Session.start(PongLogic, {})`. Call `yield* BrowserHost.attach(WebPong, session, game)` in the display scope. Closing that scope releases the canvas and its listeners. The session keeps its clock and progress. An attachment forwards discrete messages and exposes `awaitExit` for display failures. The caller supplies any continuous inputs to its own clock. Use `BrowserHost.run` or `BrowserHost.mountEffect` to sample held controls automatically.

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
- Use `onMount` for work tied to a canvas, such as [picking](../../../../../../examples/ai/ai-canvas.ts) or [rebinding controls](../../../../../../examples/input/input-canvas.ts). It receives `{ canvas, send, input, resize }` and returns a scoped Effect. `input` is available on interactive surfaces. Register cleanup with `Effect.addFinalizer`.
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

## Give each member a model

When each runner needs its own timers and state, define the runner once with `Player.define`. The [relay example](../../../../../../examples/players/arena.ts) uses one arena clock for local play, a fixed duel and up to 64 online players.

```ts
import { Session } from "arcadekit"
import { Arena, Sprint } from "./examples/players/arena.ts"

const race = yield* Session.open(Arena, { length: 40 }, { players: 2 })
const ticket = yield* race.players[1]!.send(new Sprint())
yield* race.step()
const receipt = yield* ticket.awaitConfirmed
const runner = yield* race.read(state => state.players[1]?.model)
```

The arena declares `players: Runner` and gets its input layout from the runner. Bind the implementation in `Arena.logic` with `Scene.player`. Derive player props from arena props and the slot. A player can use `$.self`, its own input, timers and the arena's tick and delta. Opt in to independent random streams with `random: true` on the binding.

Listen to player events with `onEmit` on the binding. As with `Scene.child`, return a message for the parent's `update` or `undefined` to ignore the event. With `Scene.player`, the second argument identifies the active player who emitted it. The same callback handles every runner.

```ts
players: Scene.player(running, {
  props: ({ props }) => props,
  onEmit: (event, { slot, member }) =>
    event._tag === "Crossed" ? new Finish({ slot, member }) : undefined
})
```

You can also give one handler per event tag. TypeScript flags missing handlers when you add an event to the runner. In plain JavaScript, an incomplete map causes a `TypeError` when the runner emits a tag the map omits.

```ts
players: Scene.player(running, {
  props: ({ props }) => props,
  onEmit: {
    Crossed: (_, { slot, member }) => new Finish({ slot, member }),
    Tired: () => undefined
  }
})
```

The arena handles `Finish` on the same tick. It checks the runner's identity, sends `Restart` to that slot and emits a public `Lap`. Only the runner can change its own model. Mapped messages and sends have a nesting limit of 32. Both `Crossed` and `Tired` remain in `frame.playerEvents?.[slot]`, even when the listener returns `undefined`. Read arena events such as `Lap` on `frame.events`. Every peer can see both.

A reserved member keeps its model and paused timers. A vacant slot has no model. Replacing the member starts fresh. For delayed messages, check the original member ID before sending to a slot that might have changed hands.

## Migrate the alpha API

Change `Scene.define(spec).make(program)` to `Scene.define(spec).logic(program)`. Move the inline view to `Browser.scene(logic).make({ view })` and pass the completed screen and a container element to `BrowserHost.run`.

Move child selection to [`children` on the parent definition](/guides/composition/). Return a named entry for each child that should exist. Replace navigation commands with model changes and use `status` for pause and sleep. Bind keyboard shortcuts to messages with `onPress` and other button sources with `triggers`. The parent declaration handles restore automatically.

Replace `h.viewport(draw, options)` with a renderer built by `Canvas.scene(logic).make`. Move shortcuts and bindings into that renderer. For direct Canvas drawing, return `h.paint("board", ctx => draw(ctx, frame))` from its view. Replace a separately mounted board and attached controls with one browser scene containing `h.viewport(Board)` and the HTML controls.

Pass the scene directly to `Session.open`, `Session.restore`, `Session.start` and the replay functions. Move modifiers to `Scene.withPolicy` and `Scene.withPreparation`. Use `scene.pipe(Scene.withPrepared(data))` for a fixture. Handle `Session.TickFailed` for tick errors and use `Message.Ticket` for confirmation.

Use `Canvas.scene(root).make({ size, view })` for a [shared renderer surface](/guides/composition/#mount-the-relay). Place each child with `h.children`. Pixi, Three and Vgpu use the same convention.

Declare player messages once with `Message.player`. Remove custom command schemas and intent mappings. Change client submissions to `client.player.send(message)` and move network-only selectors to `client.prediction.read` or `client.prediction.changes` on a managed client. Upgrade all peers together to wire version 7. Composed checkpoints use format 4. Replay format 8 records slot membership changes, player messages and named child requests. Make new saves and recordings for this release.
