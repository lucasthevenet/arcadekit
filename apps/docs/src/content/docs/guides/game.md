---
title: "Run a match"
topics: [core]
---

A root scene can own a party, a search and several matches. Define its contract with `Scene.define`, write behavior with `.logic` and pass that logic to a session or a presentation. The rules run headlessly. A browser view uses Effect UI for layout and controls and a viewport for drawing the world.

## Play one session

[Play Lumen Court](/play/pong/). The [Pong module](../../../../../../examples/pong.ts) exports the contract and the compiled `PongLogic`. Its [browser view](../../../../../../examples/pong-court.ts) adds the court, input and score. The [entry point](../../../../../../examples/pong-view.ts) owns both lifetimes.

```ts
import { Effect } from "effect"
import { BrowserHost } from "arcadekit/browser"
import { WebPong } from "./examples/pong-court.ts"

const game = document.getElementById("game")!
const running = Effect.runFork(BrowserHost.run(WebPong, {}, game))
```

Interrupt the fiber to release the session and remove the UI. If the game must keep running between displays, start it in an outer scope with `Session.start(PongLogic, {})`. Call `yield* BrowserHost.attach(WebPong, session, game)` in the display scope. Closing that scope releases the canvas and input listeners. The session keeps its clock and progress.

## Keep practice playable while joining

[Play Slipstream](/play/rally/). Boost during matchmaking, cancel while connecting, try a bad snapshot and leave a race. The [application](../../../../../../examples/rally.ts) binds a local arena once. The party, lobby and matchmaking services come from [the browser layer](../../../../../../examples/rally-view.ts).

```ts
const arena = Scene.child(ArenaLogic, { props: { map: "training" } })

const Rally = Scene.define({
  name: "Rally", clock: Tick.fixed(30),
  actions: [Play, CancelSearch, Leave],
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

Each running parent owns its arena and pending join. The scoped `matchmake` Effect releases the search before acquiring a client with `ClientHost.join`. A failed or cancelled join leaves the same practice instance playable. Once the client validates its first snapshot, the parent installs it at a tick boundary. Only the client advances its online clock. Leaving or disconnecting starts fresh practice. Restoring a save never starts a search or reconnects.

## Place the arena in a view

The [browser presentation](../../../../../../examples/rally-track.ts) completes each scene separately. The parent places the existing child and chooses the next action from its session state.

```ts
import { Browser, BrowserHost } from "arcadekit/browser"

const WebArena = Browser.scene(ArenaLogic).make({
  view: (h, model) => h.section(
    h.viewport(draw, { onPress: { Space: new Boost() } }),
    h.button.on("click", new Boost()).children(`Boost · ${model.boosts}`)
  )
})

const WebRally = Browser.scene(RallyLogic).make({
  view: h => {
    const { arena } = h.children
    return h.main(
      arena(WebArena),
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

`draw` gets a 2D canvas context and the latest committed scene state. A click inside the arena goes to the instance that rendered the button. Removing the arena from the view leaves it alive. To end its lifetime, change the parent's [child binding](/guides/composition/).

Use `Session.open(RallyLogic, {})` with the same services to drive the complete tree headlessly. `Game.play` and `Game.viewport` are lower-level tools for custom hosts.

## Share one game between a renderer and HTML

When Three.js or Canvas owns the drawing surface, give the board and the HTML controls the same scene logic. [Domino Run](../../../../../../examples/dominoes-view.ts) mounts its [Three.js board](../../../../../../examples/dominoes-three.ts) once. The controls read the latest committed model and send the same actions as the keyboard.

```ts
const Controls = Browser.scene(scene).make({
  view: (h, model) => h.section(
    h.button.disabled(model.running).on("click", new Push()).children("Push first tile"),
    h.output(String(model.fallen))
  )
})

// Inside a scoped Effect, with Board built from the same scene.
const game = yield* BrowserHost.mountEffect(Board, {}, canvas)
yield* BrowserHost.attach(Controls, game, panel)
yield* game.awaitExit
```

The board advances the clock. Attaching the controls starts no additional simulation. Put the attachment in a shorter scope to remove the controls while the board keeps running.

An ordinary Effect UI component can hold a local preference such as camera angle. [Skybloom](../../../../../../examples/abilities-canvas.ts) keeps the selected island in the UI and includes its value in the recorded cast. [Lantern Hill](../../../../../../examples/lighting-view.ts) only needs display preferences, so its HTML component sends those straight to the renderer.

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

Change `Scene.define(spec).make(program)` to `Scene.define(spec).logic(program)`. Move the inline view to `Browser.scene(logic).make({ view })` and pass the completed screen and a container element to `BrowserHost.run`.

Move definition constructors and modifiers to `Simulation`, including `fromScene`, `withPolicy` and `withPreparation`. Move `open`, `restore`, runtime handles and lifecycle errors to `Session`. Use `Simulation.TickFailed` for tick errors and `Action.Ticket` for confirmation. Direct scene shorthand works for scenes without required prepared data. Use `Simulation.fromScene(scene, { prepared })` when initialization needs it.

Declare player actions once with `Action.player`. Remove custom command schemas and intent mappings. Change client submissions to `client.player.send(action)` and move network-only selectors to `client.prediction.read` or `client.prediction.changes` on a managed client. Upgrade all peers together to wire version 4. Replay format 3 records deterministic player slots. Make new recordings for this release.
