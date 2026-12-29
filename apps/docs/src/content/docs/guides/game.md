---
title: "Run a match"
topics: [core, browser]
---

The rules of a game run without a page, so a test, a server and a replay use the same nodes. This guide covers the program that runs a page, a practice match beside an online one, several cameras on one match, and a match without any page.

## Play one game

Start with `RinkView`, `RinkGame` and `Pad` from [A first node](/guides/first-node/). `Browser.game` makes a page of one game. Give `Browser.run` that page and an empty element.

```ts
import { Effect } from "effect"
import { Input } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"

const PadKeys = Input.bind(Pad, { Steer: [Input.keys("ArrowLeft", "ArrowRight")] })
const element = document.getElementById("game")!
const page = Browser.game(RinkGame, RinkView, { size: [320, 180], seed: 7, label: "The rink" })
const running = Effect.runFork(
  Browser.run(page, element).pipe(Effect.provide([Canvas.layer, Input.layer(PadKeys)]), Effect.scoped)
)
```

`Browser.run` owns the clock, the devices and the canvases of one page. It runs until you interrupt it. Then the match ends and the element is empty again. A page that gets hidden runs two last ticks and then stops the clock, so it can [pause by itself](/guides/page/#pause-when-the-player-leaves).

| Option | What it does |
| --- | --- |
| `props` | The props of the root node, when it has any |
| `clock` | Ticks per second. `Tick.fixed(60)` when you leave it out |
| `policies` | [Effects for what a game announces](/guides/messages/#ask-a-service) |
| `record` | Keep a [recording](/guides/replay/) of every match |

`Input.layer` says [which keys do what](/guides/input/#say-which-keys-do-it). A page that listens to an action without a table does not compile. For several people at this machine, `Input.layerSeats` has [a table for each](/guides/input/#several-players-on-one-machine).

A rule or a view that throws ends the run and empties the element. So does an asset that a node draws and that cannot be loaded, or a renderer that the machine does not have. `Browser.run` logs the cause first, with all that led to it, so the console says why the page is empty.

Use `Browser.attach` when a test or another host owns the clock. It returns a handle with `tick` and `draw`.

## Keep practice playable while joining

A page can hold two matches of the same game. This lobby starts a practice match on the training map. When the search finds a room, practice stands still and the online match opens.

```ts
import { Context, Effect, Schema } from "effect"
import { Input, Node, Seat, Session } from "arcadekit"

const Course = Schema.Literals(["training", "circuit"])
class Arena extends Node.Service<Arena>()("Arena", {
  props: Schema.Struct({ map: Course }),
  make: ({ map }: { readonly map: typeof Course.Type }) => Effect.succeed({ map })
}) {}
const ArenaGame = Node.simulation(Arena)

/** Waits in the queue and answers with a room. */
class Matchmaker extends Context.Service<Matchmaker, { readonly find: Effect.Effect<string> }>()("guide/Matchmaker") {}

const Desk = Input.actions("Desk", { Play: Input.button(), Leave: Input.button() })

class Search extends Node.Service<Search>()("Search", {
  make: Effect.gen(function*() {
    const found = yield* Node.signal<string>()
    yield* Node.fork(Effect.gen(function*() {
      const matchmaker = yield* Matchmaker
      yield* found.emit(yield* matchmaker.find)
      yield* Node.free
    }))
    return { found }
  })
}) {}

class Online extends Node.Service<Online>()("Online", {
  make: Effect.fn(function*({ room }: { readonly room: string }) {
    const match = yield* Session.add("Match", ArenaGame, {
      at: Session.room(room), props: { map: "circuit" }
    })
    return { match, link: match.link }
  })
}) {}

class Lobby extends Node.Service<Lobby>()("Lobby", {
  make: Effect.gen(function*() {
    const races = yield* Node.group("Races", Online)
    const searches = yield* Node.group("Searches", Search, ({ found }) =>
      Node.connect(found, room => races.spawn({ room })))
    const practice = yield* Session.add("Practice", ArenaGame, {
      props: { map: "training" },
      frozen: Effect.map(races.all, races => races.length > 0)
    })
    yield* Node.connect(Seat.anyone.pressed(Desk.Play), () => searches.spawn())
    yield* Node.connect(Seat.anyone.pressed(Desk.Leave), () =>
      Effect.andThen(searches.free(), races.free()))
    return {
      practice,
      race: Effect.map(races.all, races => races[0]),
      searching: Effect.map(searches.all, searches => searches.length > 0)
    }
  })
}) {}
```

The search lives as long as its node. Leaving frees the node, which interrupts the search. The online match works the same way: spawning `Online` joins the room through the page's [`Session.Transport`](/guides/multiplayer/#join-from-a-page), and freeing it leaves.

`match.link` says how the match stands with its room. There is nothing to draw until its `status` is `live`.

```ts
import { Browser } from "arcadekit/browser"

const ArenaView = Browser.node(Arena, (h, { map }) => h.p(map))

export const LobbyView = Browser.node(Lobby, Effect.fn(function*(h, lobby) {
  const race = yield* lobby.race, searching = yield* lobby.searching
  const status = race && (yield* race.link).status
  return h.main(
    race && status === "live" ? h.session(race.match, ArenaView) : h.session(lobby.practice, ArenaView),
    h.output(status ?? (searching ? "searching" : "practice")),
    race || searching
      ? h.button.on("click", Desk.Leave).children("Leave")
      : h.button.on("click", Desk.Play).children("Find a match")
  )
}))
```

A link that is `lost` stays lost. Decide in the lobby whether to join again, by freeing the node and spawning another, or to go back to practice.

## Show multiple cameras

A match can be shown more than once. Use the race from [Test a game](/guides/testing/), and look at it with two cameras, for a close-up of the start beside the whole course.

```ts
import { Session } from "arcadekit"
import { Browser, Draw2D } from "arcadekit/browser"

class RaceView extends Node.Service<RaceView>()("RaceView", {
  make: ({ distance }: Node.Observed<typeof Race>) =>
    Draw2D.Circle.add("Skater", { x: Node.between(distance), y: 0, radius: 2, fill: "teal" })
}) {}

class Shot extends Node.Service<Shot>()("Shot", {
  make: Effect.fn(function*({ match, zoom, label }: {
    readonly match: Session.MatchOf<typeof RaceGame>; readonly zoom: number; readonly label: string
  }) {
    yield* Draw2D.Camera.add("Camera", { zoom })
    yield* Node.follow(Race, RaceView, { in: match })
    return { label }
  })
}) {}
const picture = Browser.surface(Shot, { size: [320, 80] })
const ShotView = Browser.node(Shot, (h, { label }) => h.viewport(picture, { label }))

class Tv extends Node.Service<Tv>()("Tv", {
  make: Effect.gen(function*() {
    const match = yield* Session.add("Match", RaceGame, { props: { runId: "tv" } })
    yield* Shot.add("Near", { match, zoom: 4, label: "The race" })
    yield* Shot.add("Far", { match, zoom: 1.5, label: "Overview" })
  })
}) {}
export const TvView = Browser.node(Tv, h => h.main(...h.nodes(ShotView)))
```

- Both cameras draw the same tick. A canvas stays while its node does, also when the two trade places.
- Replacing one camera with another replaces its canvas and leaves the match alone. A match that nothing shows runs on.
- Keep what only one player sees, such as the angle of a camera, in a node of the page.
- To know where a click landed, give `Input.pointerDown()` to a button and ask `Browser.pointer` in the node that a surface shows. It is nothing in the others. [The camera](/guides/camera/#ask-the-camera) turns it into a point of the world. A click on any surface presses the button, so give text that lies over a canvas `pointer-events: none` in CSS.
- For two views on one canvas, [split the screen](/guides/camera/#split-the-screen).

## Drive a match yourself

You can also run the same race without a page, such as in a tool or on a server. One boost adds 12 units to the usual one unit per tick.

```ts
import { Effect } from "effect"
import { Player, Session } from "arcadekit"

const run = Effect.gen(function*() {
  const race = yield* Session.run(RaceGame, { props: { runId: "practice" } })
  race.press(Player.Id.make("0"), Pad.Boost)
  yield* race.tick()
  return race.read(race => race.distance)
})

console.log(await Effect.runPromise(run)) // 13
```

| Operation | What it does |
| --- | --- |
| `press(player, input)` | Press a button on the next tick. |
| `tick(frames)` | Advance one tick. `frames` holds the controls of each player. |
| `read(root => …)` | Ask the root node something, as of the newest tick. |
| `drain()` | What the game announced and the session confirmed since the last call, as `{ tag, message }`. Each message is handed out once. |
| `checkpoint()` | The newest confirmed tick as a string, for [saving](/guides/save/). |
| `recording()` | The recording so far, when the session was opened with `record: true`. |

A rule that throws fails the tick with `Session.TickFailed`, and the last tick stays readable. Its `cause` is a `Session.NodeFailed` that names the node. Write a helper with `Effect.fn("name")` to find it in the stack of that error, with its file and line. Pass `policies` to `Session.run` to act on what the game announces. A policy runs beside the ticks, and one that fails fails the next tick. The work it queued is in memory. For results that must survive a crash see [durable results and delivery](/guides/outbox/).
