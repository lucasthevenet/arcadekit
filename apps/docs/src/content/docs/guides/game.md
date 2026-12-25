---
title: "Run a match"
topics: [core, browser]
---

The rules of a game run without a page, so a test, a server and a replay use the same nodes. This guide covers the program that runs a page, a practice match beside an online one, several cameras on one match, and a match without any page.

## Play one game

Start with `RinkView`, `RinkGame` and `Pad` from [A first node](/guides/first-node/). `Browser.game` makes a page of one game. Give `Browser.run` that page and an empty element.

```ts
import { Effect } from "effect"
import { Browser } from "arcadekit/browser"

const element = document.getElementById("game")!
const page = Browser.game(RinkGame, RinkView, { seed: 7, label: "The rink" })
const running = Effect.runFork(Effect.scoped(Browser.run(page, element, { actions: [Pad] })))
```

`Browser.run` owns the clock, the devices and the canvases of one page. It runs until you interrupt it. Then the match ends and the element is empty again. A hidden page stops the clock.

| Option | What it does |
| --- | --- |
| `actions` | The controls that the devices drive |
| `props` | The props of the root node, when it has any |
| `clock` | Ticks per second. `Tick.fixed(60)` when you leave it out |
| `seats` | Players at this machine. One when you leave it out |
| `pads` | Which gamepad each seat reads, such as `{ 0: 1 }`. Every seat reads all of them when you leave it out |
| `policies` | [Effects for what a game announces](/guides/messages/#ask-a-service) |
| `record` | Keep a [recording](/guides/replay/) of every match |

A rule or a view that throws ends the run and empties the element. `Browser.run` logs the cause first, so the console names the node it happened in.

Use `Browser.attach` when a test or another host owns the clock. It returns a handle with `tick` and `draw`.

## Keep practice playable while joining

A page can hold two matches of the same game. This lobby starts a practice match on the training map. When the search finds a room, practice stands still and the online match opens.

```ts
import { Context, Effect, Schema } from "effect"
import { Input, Node, Session } from "arcadekit"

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
  make: Effect.fnUntraced(function*() {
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
  make: Effect.fnUntraced(function*({ room }: { readonly room: string }) {
    const match = yield* Session.add("Match", Session.online(ArenaGame, { props: { map: "circuit" }, room }))
    return { match, link: match.link }
  })
}) {}

class Lobby extends Node.Service<Lobby>()("Lobby", {
  make: Effect.fnUntraced(function*() {
    const races = yield* Node.group("Races", Online)
    const searches = yield* Node.group("Searches", Search, ({ found }) =>
      Node.connect(found, room => races.spawn({ room })))
    const practice = yield* Session.add("Practice", Session.local(ArenaGame, { props: { map: "training" } }), {
      frozen: Effect.map(races.all, races => races.length > 0)
    })
    yield* Node.connect(Node.pressed(Desk.Play), () => searches.spawn())
    yield* Node.connect(Node.pressed(Desk.Leave), () =>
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

export const LobbyView = Browser.node(Lobby, Effect.fnUntraced(function*(h, lobby) {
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

A match can be shown more than once. Use the race from [Test a game](/guides/testing/), and give two views of it different scales, for a close-up of the start beside the whole course.

```ts
import { Session } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"

const camera = (scale: number) => Canvas.node(Race, { size: [320, 80] }, h =>
  h.circle("skater", { x: 20 + h.lerp(race => race.distance) * scale, y: 40, radius: 6, fill: "teal" }))
const near = camera(4), far = camera(2)

class Tv extends Node.Service<Tv>()("Tv", {
  make: Effect.fnUntraced(function*() {
    return { match: yield* Session.add("Match", Session.local(RaceGame, { props: { runId: "tv" } })) }
  })
}) {}

export const TvView = Browser.node(Tv, (h, { match }) => h.main(
  h.session(match, near, { label: "The race" }),
  h.session(match, far, { label: "Overview" })
))
```

- Both cameras draw the same tick. A canvas stays while its node and its view stay the same, also when the two trade places.
- Replacing one view with another replaces its canvas and leaves the match alone. A match that nothing shows runs on.
- Keep what only one player sees, such as the angle of a camera, in a node of the page.
- To know where a click landed on a canvas, declare `Input.press({ surface: true })` with `Input.pointer("x", { surface: true })`. Every canvas of the page counts. Give an overview that should not take clicks `pointer-events: none` in CSS. Do the same for text that lies over a canvas.

## Drive a match yourself

You can also run the same race without a page, such as in a tool or on a server. One boost adds 12 units to the usual one unit per tick.

```ts
import { Effect } from "effect"
import { Player, Session } from "arcadekit"

const run = Effect.gen(function*() {
  const race = yield* Session.run(Session.local(RaceGame, { props: { runId: "practice" } }))
  race.press(Player.Id.make("0"), Pad.Boost)
  yield* race.tick()
  return race.read(race => race.distance)
})

console.log(await Effect.runPromise(run)) // 13
```

| Operation | What it does |
| --- | --- |
| `press(player, input)` | Press a button or make a choice on the next tick. |
| `tick(frames)` | Advance one tick. `frames` holds the controls of each player. |
| `read(root => …)` | Ask the root node something, as of the newest tick. |
| `drain()` | What the game announced and the session confirmed since the last call, as `{ tag, message }`. Each message is handed out once. |
| `checkpoint()` | The newest confirmed tick as a string, for [saving](/guides/save/). |
| `recording()` | The recording so far, when the session was opened with `record: true`. |

A rule that throws fails the tick with `Session.TickFailed`, and the last tick stays readable. Pass `policies` as the second argument of `Session.run` to act on what the game announces. A policy runs beside the ticks, and one that fails fails the next tick. The work it queued is in memory. For results that must survive a crash see [durable results and delivery](/guides/outbox/).
