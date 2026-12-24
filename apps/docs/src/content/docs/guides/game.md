---
title: "Run a match"
topics: [core]
---

A page is a tree with a local scene at its root. The root holds the menus and opens a simulation as a session. The rules run without a page, so a test, a server and a replay use the same logic.

[Play Ion Rush](/play/ion-rush/) or open its [source guide](../../../../../../examples/ion-rush/README.md) to follow a full race from the menu to the finish line. The shorter fixtures below isolate each step.

## Play one session

The [court fixture](../../../../../../test/fixtures/pong/court.ts) holds the contract, the logic, the canvas view of the court and the HTML page around it. The [entry point](../../../../../../test/fixtures/pong/pong-view.ts) runs them.

```ts
import { Effect } from "effect"
import { Browser } from "arcadekit/browser"
import { Pad, WebCourt } from "./test/fixtures/pong/court.ts"

const game = document.getElementById("game")!
const running = Effect.runFork(Effect.scoped(Browser.run(WebCourt, game, { actions: [Pad] })))
```

`Browser.run` owns the clock, the devices and the surfaces of one tree. It runs until you interrupt it, and fails when a tick, a policy or a drawing fails. Interrupting the fiber ends the session and removes the page. A hidden page stops the clock.

| Option | What it does |
| --- | --- |
| `actions` | The action sets the devices drive. |
| `clock` | Ticks per second. `Tick.fixed(60)` when you leave it out. |
| `seats` | Players on this machine. One when you leave it out. |
| `policies` | [Effects for confirmed messages](/guides/messages/#ask-a-service) of the sessions in the tree. |
| `record` | Keep a [recording](/guides/replay/) of every session. |

A rule or a view that throws ends the run and empties the element. `Browser.run` logs the cause first, so the console says which rule it was.

A page that shows one game and nothing else needs no root of its own. `Browser.run(Browser.game(BoardView), element, options)` opens the simulation of that view. Use `Browser.attach` when a test or another host owns the clock. It returns a handle with `tick`, `draw` and `shell`.

## Keep practice playable while joining

The [matchmaking fixture](../../../../../../test/fixtures/rally/rally.ts) runs one simulation in two sessions. Practice is local. The race belongs to a room.

```ts
import { Schema, Stream } from "effect"
import { Input, Message, Scene, Session } from "arcadekit"
import { ArenaLogic } from "./test/fixtures/rally/rally.ts"

const Desk = Input.actions("Desk", { Play: Input.button(), Leave: Input.button() })
class Found extends Message.make("Found", { room: Schema.String }) {}

declare const search: Stream.Stream<Found>

const Lobby = Scene.local({
  name: "Lobby", input: Desk, accepts: [Found],
  model: Schema.Struct({ room: Schema.NullOr(Schema.String), searching: Schema.Boolean })
})

const LobbyLogic = Lobby.logic({
  init: () => ({ room: null, searching: false }),
  children: ({ model }) => ({
    practice: Session.local(ArenaLogic, { props: { map: "training" }, frozen: model.room !== null }),
    race: model.room !== null &&
      Session.online(ArenaLogic, { props: { map: "circuit" }, room: model.room, seats: 2 })
  }),
  on: {
    Play: $ => $.evolve({ searching: true }).watch("queue", search),
    Leave: $ => $.evolve({ searching: false, room: null }).unwatch("queue"),
    Found: ($, { room }) => $.model.searching ? $.evolve({ searching: false, room }) : $
  }
})
```

`$.watch` runs the search for as long as the scene wants it. `$.unwatch` interrupts it, and its scope releases whatever the queue had reserved. Selecting `race` joins the room through the page's `Session.Transport`. Leaving it out of `children` leaves the room. A new `key` on the practice session starts practice afresh.

Read the state of the connection from the link. The race is mounted once its status is `live`.

```ts
import { Browser } from "arcadekit/browser"
import { ArenaScreen } from "./test/fixtures/rally/rally-track.ts"

const WebLobby = Browser.scene(LobbyLogic).make({
  view: (h, model) => {
    const { practice, race } = h.children
    return h.main(
      h.links.race?.status === "live" ? race?.(ArenaScreen) : practice(ArenaScreen),
      h.output(h.links.race?.status ?? (model.searching ? "searching" : "practice")),
      model.room !== null || model.searching
        ? h.button.on("click", Desk.Leave).children("Leave")
        : h.button.on("click", Desk.Play).children("Find a match")
    )
  }
})
```

A lost connection reads `lost` and stays that way. Decide in the scene whether to join again or to go back to practice.

## Draw a scene beside HTML

`h.viewport(View)` draws **this scene** on a canvas inside its HTML view. `h.children.arena(View)` shows **that child**. Both take an HTML view, or a view made with Canvas, Pixi, Three or VGPU, and both must be made from the logic of the scene they show. Define views outside `view`.

[Domino Run](../../../../../../test/fixtures/dominoes/dominoes-view.ts) lays out its [Three.js board](../../../../../../test/fixtures/dominoes/dominoes-three.ts), timer and controls in one page. An overlay on the board can use `pointer-events: none` on text, so clicks reach the board.

Replacing one view with another replaces its canvas and leaves the scene alone. Removing every view of a scene leaves it running. Its place in `children` decides how long it lives. Keep a preference of one player, such as a camera angle, in a local scene, as [Lantern Hill](../../../../../../test/fixtures/lighting/lighting-view.ts) does.

## Show multiple cameras

[Star Census](../../../../../../test/fixtures/quality/quality-view.ts) draws the same sky twice. The overview keeps its resolution when the main camera reduces its rendering cost.

```ts
import { Session } from "arcadekit"
import { Canvas } from "arcadekit/browser"
import { Race, RaceLogic } from "./test/fixtures/race/race.ts"

const camera = (scale: number) => Canvas.scene(RaceLogic).make({
  size: [320, 80],
  view: h => h.circle("skater", { x: 20 + h.lerp(model => model.distance) * scale, y: 40, radius: 6, fill: "teal" })
})
const near = camera(4), far = camera(1)

const Tv = Scene.local({ name: "Tv" })
const TvLogic = Tv.logic({
  uses: [Scene.optional(Race)],
  children: () => ({ race: Session.local(RaceLogic, { props: { runId: "tv" } }) })
})
const TvView = Browser.scene(TvLogic).make({
  view: h => h.main(
    h.children.race(near, { label: "The race" }),
    h.children.race(far, { label: "Overview" })
  )
})
```

- Both cameras draw the same commit. A canvas stays mounted while its scene and its view stay the same, also when the two trade places.
- To know where a click landed on a surface, declare `Input.press({ surface: true })` with `Input.pointer("x", { surface: true })`, as in [picking a flower](../../../../../../test/fixtures/ai/ai.ts). Every canvas of the page counts as a surface. Give an overview that should not take clicks `pointer-events: none` in CSS.
- Provide renderer services such as the asset store to `Browser.run`.

## Drive a session yourself

A session without a page advances when you say so.

```ts
import { Effect } from "effect"
import { Session } from "arcadekit"
import { Pad, Race, RaceLogic } from "./test/fixtures/race/race.ts"

const run = Effect.gen(function*() {
  const race = yield* Session.run(Session.local(RaceLogic, { props: { runId: "practice" } }))
  race.press("0", Pad.Boost)
  yield* race.tick()
  return race.model(Race)?.distance
})

console.log(await Effect.runPromise(run)) // 13
```

| Operation | What it does |
| --- | --- |
| `press(player, input)` | Press a button or make a choice on the next tick. |
| `tick(frames)` | Advance one tick. `frames` holds the controls of each player. |
| `model(Scene, key)`, `world(Scene, key)` | Read the newest commit. |
| `drain()` | What the scenes emitted and the session confirmed since the last call. Each message is handed out once. |
| `checkpoint()` | The newest confirmed commit as a string, for [saving](/guides/save/). |
| `recording()` | The recording so far, when the session was opened with `record: true`. |

A rule that throws fails the tick with `Session.TickFailed`, and the last commit stays readable. Pass `policies` as the second argument of `Session.run` to act on confirmed messages. A policy runs beside the ticks, and one that fails fails the next tick. The work it queued is in memory. For results that must survive a crash see [durable results and delivery](/guides/outbox/).

## Read controls by player ID

A scene with `key: Player.Id` hears one player. `$.input` holds that player's controls, and `on` gets nobody else's presses and choices. Select one child for each member of the match.

```ts
import { Scene, Session } from "arcadekit"
import { Runner, RunnerLogic } from "./test/fixtures/players/arena.ts"

const Field = Scene.simulation({ name: "Field" })
const FieldLogic = Field.logic({
  uses: [Runner],
  children: ({ players }) => ({
    runners: players.map(key => Scene.child(RunnerLogic, { key, props: { length: 40 } }))
  })
})
const match = Session.local(FieldLogic, { seats: 2 })
```

A member who joins gets a runner, and a member who leaves takes their runner with them. Whoever takes the seat next starts at the line. State that must outlive a member belongs to the scene above, which hears in `on` what the member's scene emits. The [relay](../../../../../../test/fixtures/players/arena.ts) keeps its laps that way.

A scene without a player key hears everybody. The strongest axis wins and any player presses a button. A handler of a press or a choice finds the player who acted in `$.player`. Store a `Player.Id` in the model when a rule must remember who that was.
