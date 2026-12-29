---
title: "Build the page around a game"
topics: [core, browser]
---

A title, a pause menu, a score and sound are not part of the rules. They belong to the page of one player. A page is a tree of nodes too, written like [the nodes of a game](/guides/nodes/), and it can do a few things that a game cannot.

| | A node of a game | A node of a page |
| --- | --- | --- |
| Runs | The same on every machine, and again after a rollback | Once per tick, on this machine |
| Saved, replayed and sent to others | Yes | No |
| Can hold a match | No | Yes, with `Session.add` |
| Can wait for a file or a server | No | Yes, with `Node.fork` |
| `Random` and `Clock` | Those of the match | Those of the machine |
| Keeps in `Node.state` | Plain data | Anything |

The types keep the two apart. A game with a `Node.fork` in it does not compile.

## Build a small game

This runner has a title, a race, a pause menu and a result. Start with the race, which knows nothing about the rest.

```ts
import { Effect, Schema } from "effect"
import { Input, Message, Node, Seat, Session } from "arcadekit"

const Pad = Input.actions("Relay", {
  Boost: Input.button(),
  Pause: Input.button(),
  Confirm: Input.button()
})

class Finished extends Message.make("Finished", { ticks: Schema.Int }) {}

class Race extends Node.Service<Race>()("Race", {
  make: Effect.gen(function*() {
    const distance = yield* Node.state(0)
    const over = Effect.map(distance.get, distance => distance >= 100)
    yield* Node.connect(Input.pressed(Pad.Boost), () => distance.update(n => n + 12))
    yield* Node.process(Effect.gen(function*() {
      if (yield* over) return
      const dt = yield* Node.delta
      yield* distance.update(n => n + 60 * dt)
      if (yield* over) yield* Node.announce(new Finished({ ticks: yield* Node.tick }))
    }))
    return { distance: distance.get }
  })
}) {}
const RaceGame = Node.simulation(Race, { input: [Pad], emits: [Finished], players: 1 })
```

The page shows one screen at a time. Each screen is a node that asks the page for the next one, so the page is a [contract](/guides/nodes/#ask-for-a-node-above) first.

```ts
class App extends Node.Contract<App, {
  readonly race: Effect.Effect<void>
  readonly title: (ticks: number | null) => Effect.Effect<void>
}>()("App") {}

class Title extends Node.Service<Title>()("Title", {
  make: Effect.fn(function*({ ticks }: { readonly ticks: number | null }) {
    yield* Node.connect(Seat.anyone.pressed(Pad.Confirm), () => Effect.flatMap(App, app => app.race))
    return { ticks }
  })
}) {}

class PauseMenu extends Node.Service<PauseMenu>()("PauseMenu", {
  make: Effect.gen(function*() {
    yield* Seat.anyone.capture("all")
    yield* Node.connect(Seat.anyone.pressed(Pad.Confirm), () => Node.free)
    yield* Node.connect(Seat.anyone.pressed(Pad.Pause), () => Node.free)
  })
}) {}

class Run extends Node.Service<Run>()("Run", {
  make: Effect.gen(function*() {
    const menu = yield* Node.group("Menu", PauseMenu)
    const match = yield* Session.add("Match", RaceGame, {
      frozen: Effect.map(menu.all, open => open.length > 0)
    })
    yield* Node.follow(Race, RaceView, { in: match })
    yield* Node.connect(Seat.anyone.pressed(Pad.Pause), () => menu.spawn())
    yield* Node.connect(match.heard(Finished), ({ ticks }) => Effect.flatMap(App, app => app.title(ticks)))
    return { match }
  })
}) {}

const AppScene = Node.implement(App, {
  make: Effect.gen(function*() {
    const titles = yield* Node.group("Titles", Title), runs = yield* Node.group("Runs", Run)
    const clear = Effect.andThen(titles.free(), runs.free())
    yield* titles.spawn({ ticks: null })
    return {
      race: Effect.andThen(clear, Effect.asVoid(runs.spawn())),
      title: ticks => Effect.andThen(clear, Effect.asVoid(titles.spawn({ ticks })))
    }
  })
})
```

`Session.add` opens a match as a child of the node. The match runs as long as that node lives, and ends with it. So a **new race is a new `Run`**: free the old node and spawn another. Nothing of the last race can be left over, because its state, its timers and its match are gone. [What draws the race](#show-the-page) goes with it.

`Seat.anyone` is everybody at this machine. [The menu of one person](#give-each-person-a-part-of-the-page) hears that person alone.

The third argument has the `props` of the game and what the page can change:

- `at` says where the match runs. `Session.here({ seed: 7 })` is this machine, and the default. `Session.room("harbor")` is a match that is [shared with other machines](/guides/multiplayer/#join-from-a-page). The rest of the page is the same for both.
- `playing` says which seats of this machine play, all of them by default. See [several people at one machine](/guides/multiplayer/#play-with-several-people-at-one-machine).
- `frozen` stops the clock.

`Session.here` also takes `fill`, for [players that nobody controls](/guides/input/#let-a-bot-play), and `resume`, for [a saved match](/guides/save/).

## Pause a match

The pause menu above is one node, and it does both halves of a pause.

- `Seat.anyone.capture("all")` holds every control back from what is outside of the menu, as long as the menu exists. The race needs no flag that says "do not listen".
- `frozen` stops the clock of the match. It is an Effect that is read before every tick, so it follows the group: while there is a menu, the match stands still.

Leave `frozen` out for a menu that lets the race run on behind it. An online match belongs to everybody in it, so there `frozen` asks the room to [pause it for all](/guides/multiplayer/#pause-a-match-together). To stop only a part of a match, use a [time scale](/guides/time-scale/#let-a-part-go-on).

The [input guide](/guides/input/#decide-who-receives-input) has more about captures.

## Pause when the player leaves

`Browser.away` is told when the player turns away: they open another tab, minimize the window, or go to another window. This `Run` opens the menu then, too.

```ts
import { Browser } from "arcadekit/browser"

export class PausingRun extends Node.Service<PausingRun>()("PausingRun", {
  make: Effect.gen(function*() {
    const menu = yield* Node.group("Menu", PauseMenu)
    const paused = Effect.map(menu.all, open => open.length > 0)
    const pause = Effect.flatMap(paused, open => open ? Effect.void : menu.spawn())
    const match = yield* Session.add("Match", RaceGame, { frozen: paused })
    yield* Node.connect(Seat.anyone.pressed(Pad.Pause), () => pause)
    yield* Node.connect(Browser.away, () => pause)
    return { match }
  })
}) {}
```

The match stands still from the tick that hears of it, and the menu stays until the player closes it. They can leave again while it is open, so `pause` opens only one. In a [mode](/guides/modes/) that has a pause of its own, connect to `Browser.away` in the mode that plays, and it needs no such check.

Two readings say where the player is now:

| Read | When it is true |
| --- | --- |
| `Browser.visible` | The player can see the page: no other tab is in front of it, and its window is not minimized |
| `Browser.focused` | What the player types goes to the page. It is false while the page is hidden, too |

- **To wait without a menu**, write `frozen: Effect.map(Browser.focused, focused => !focused)`. The match goes on by itself when they are back. A game in a frame of another page has no focus until the player clicks in it, so it waits for that click.
- **To save as they leave**, connect to `Browser.away` and write to a store that is done at once, such as `localStorage`. When the tab is closed, nothing runs after it.
- **A click in a frame of the page**, such as the [inspector](/guides/inspector/), is no leave.
- **A page that opens in a background tab** hears no `Browser.away`, because nobody has left it.

A hidden page runs no ticks. It gets two last ones in the moment it is hidden, so that its nodes hear of it and [a room](/guides/multiplayer/#pause-a-match-together) is still asked for the pause. Only a node of the page can ask any of this. A game cannot, because its machines would not agree.

[Test a whole page](/guides/testing/#test-a-whole-page) shows how to leave in a test.

## Show the page

This node draws the race.

```ts
import { Canvas, Draw2D } from "arcadekit/browser"

class RaceView extends Node.Service<RaceView>()("RaceView", {
  make: Effect.fn(function*({ distance }: Node.Observed<typeof Race>) {
    const x = Effect.map(Node.between(distance), distance => 24 + distance * 4.32)
    yield* Draw2D.Rect.add("Sky", { x: 0, y: 0, width: 480, height: 160, fill: "#102a43" })
    yield* Draw2D.Circle.add("Runner", { x, y: 80, radius: 9, fill: "#7cedcf" })
  })
}) {}
```

`Browser.surface` shows what a node and those below it draw. `Browser.node` says how a node looks in HTML. There, `h.viewport` shows the surface of the same node, and `h.nodes` the nodes below with a view in the list. Make a surface once, outside the view, because a new one also opens a new canvas.

```ts
const picture = Browser.surface(Run, { size: [480, 160], label: "The race. Press Space to boost." })

const TitleView = Browser.node(Title, (h, { ticks }) => h.main(
  h.h1("Relay"),
  ticks !== null && h.p(`Finished in ${ticks} ticks.`),
  h.button.on("click", Pad.Confirm).children("Start")
))
const PauseView = Browser.node(PauseMenu, h => h.div(
  h.p("Paused"),
  h.button.on("click", Node.free).children("Go on")
))
const RunView = Browser.node(Run, h => h.main(
  h.viewport(picture),
  h.button.on("click", Pad.Pause).children("Pause"),
  ...h.nodes(PauseView)
))
const AppView = Browser.node(AppScene, h => h.div(...h.nodes(TitleView, RunView)))

const PadKeys = Input.bind(Pad, { Boost: [Input.key("Space")], Pause: [Input.key("KeyP")], Confirm: [Input.key("Enter")] })

export const play = (element: Element) => Effect.runFork(
  Browser.run(AppView, element).pipe(Effect.provide([Canvas.layer, Input.layer(PadKeys)]), Effect.scoped)
)
```

`on("click", …)` takes a button, [a message](/guides/input/#send-what-carries-data) or an Effect. The Effect runs in the node of the view, so `Node.free` in the view of the menu closes the menu. `h.session(match, View)` shows the root of a match in HTML. That view can only press a button or send a message, because the rules decide what happens.

A click counts only where a key would. While the menu captures everything, the buttons outside of it do nothing. `h.inert` is true in such a view, to draw it faded.

A page that is only one game needs no node of its own. `Browser.game(RaceGame, RaceView, { size: [480, 160] })` makes one.

Define views and surfaces at the top of a module. One that is made again on every draw is new each time, and its canvas starts over.

## Read the match

`Session.add` returns what the page may know of the match. Every entry is an Effect.

| Read | What it gives |
| --- | --- |
| `match.read(race => race.distance)` | An answer from the root node, as of the **confirmed** tick. An `Option`, because there may be no match |
| `match.predicted(race => race.distance)` | The same for the tick the player is shown. An online match is [drawn a few ticks ahead](/guides/multiplayer/#show-what-is-confirmed-or-predicted) of what is confirmed |
| `match.model` | What the game [`shows`](/guides/nodes/#say-what-the-page-may-show), confirmed |
| `match.heard(Finished)` | A signal, for each message the game announces. It comes once, when it is confirmed |
| `match.players`, `match.tick` | Everybody in the match with their `id`, `slot` and `here`, and the confirmed tick |
| `match.mine` | The seats of this machine that play, and the player of each |
| `match.link` | How the match stands with its room: `connecting`, `live`, `lost` or `refused` and why |
| `match.checkpoint`, `match.recording` | What [a save](/guides/save/) and [a replay](/guides/replay/) keep |

Use `predicted` for a speedometer, which has to match the picture. Use `heard` and `read` for what counts, such as a result or a save. [A sound](/guides/audio/) for what the game announced is `Audio.cue(match.heard(Finished), clip)`. In a match of one machine they are the same.

A HUD is a node of the page that is given the match. `Session.MatchOf` is its type.

```ts
import { Option } from "effect"

class Hud extends Node.Service<Hud>()("Hud", {
  make: Effect.fn(function*({ match }: { readonly match: Session.MatchOf<typeof RaceGame> }) {
    const left = match.predicted(race => Effect.map(race.distance, distance => Math.max(0, 100 - distance)))
    return { left: Effect.map(left, Option.getOrElse(() => 100)) }
  })
}) {}

export const HudView = Browser.node(Hud, Effect.fn(function*(h, hud) {
  return h.output(`${yield* hud.left} m to go`)
}))
```

Add it where the match is, with `yield* Hud.add("Hud", { match })`, and put `HudView` into the `h.nodes` of that view. [Interface](/guides/ui/) has a HUD for each person.

## Press a control from the page

A page cannot call a method of a node in the match. What it may do there is what its player may do, so it presses a control. `Seat.of(Seat.first).press(Pad.Boost)` counts for the first seat of this machine.

The next tick hears it like a key, unless something captures it.

## Give each person a part of the page

A **seat** is a place at this machine. It has devices and key bindings of its own, and [`Input.layerSeats`](/guides/input/#several-players-on-one-machine) says how many there are. Part of a page can belong to a seat, as [a part of a game belongs to a player](/guides/nodes/#give-each-player-a-branch).

```ts
class Panel extends Node.Service<Panel>()("Panel", {
  make: Effect.gen(function*() {
    const { id } = yield* Seat.Me
    const open = yield* Node.state(false)
    yield* Node.connect(Input.pressed(Pad.Confirm), () => open.update(open => !open))
    return { id, open: open.get, boost: Input.press(Pad.Boost) }
  })
}) {}

export const PanelView = Browser.node(Panel, Effect.fn(function*(h, { boost, open }) {
  return h.section((yield* open) && h.button.on("click", boost).children("Boost"))
}))

export class Panels extends Node.Service<Panels>()("Panels", { make: Seat.each("Panels", Panel) }) {}
```

Every node in the branch has the controls of its seat. `Input.read`, `Input.pressed`, `Input.press` and `Input.capture` need no word about who it is, and a click in its view counts for that seat.

| Call | What it is for |
| --- | --- |
| `Seat.each("Panels", Panel)` | One branch for each seat, as long as the page is there |
| `Seat.each("Huds", Hud, { in: match })` | One for each seat that plays in the match. `Player.Me` is whom it plays |
| `Seat.follow(Car, CarHud, { in: match })` | A follower for the car of each person who sits here. [`Node.follow`](#show-the-page) has one for every car |
| `Seat.group("Menus", Menu)` | Branches that you open, with `menus.spawn(seat)` |
| `Seat.of(seat)` | The controls of a seat you name, for a node that is about several |
| `Seat.anyone` | Everybody at this machine. A press brings `{ by }` |

`in` takes a match whose game runs on this machine, alone or online. The match of a [view the server sends](/guides/replication/) does not say yet who sits where.

A menu that belongs to whoever opened it is a group. Nobody else can move it.

```ts
class OwnMenu extends Node.Service<OwnMenu>()("OwnMenu", {
  make: Effect.gen(function*() {
    yield* Input.capture("all")
    yield* Node.connect(Input.pressed(Pad.Pause), () => Node.free)
  })
}) {}

export class Menus extends Node.Service<Menus>()("Menus", {
  make: Effect.gen(function*() {
    const menus = yield* Seat.group("Menus", OwnMenu)
    yield* Node.connect(Seat.anyone.pressed(Pad.Pause), ({ by }) => menus.spawn(by))
  })
}) {}
```

`Input.capture` holds back the controls of that seat, and the others play on. When seats share a keyboard, a menu over everything takes `Seat.anyone.capture("all")`.

## Use a service and wait for it

A node of a page can ask for the services of the program with `yield*`, also in its `make`. What takes time goes into `Node.fork`. It runs beside the page, sees every node above, and is interrupted when its node ends.

This screen loads a course before the race starts. The course goes into the game as props, so every machine and every replay begins from the same data.

```ts
import { Context } from "effect"

class Courses extends Context.Service<Courses, {
  readonly load: (name: string) => Effect.Effect<readonly number[]>
}>()("guide/Courses") {}

class Course extends Node.Service<Course>()("Course", {
  make: ({ gates }: { readonly gates: readonly number[] }) => Effect.succeed({ gates })
}) {}
const CourseGame = Node.simulation(Course)

class Ride extends Node.Service<Ride>()("Ride", {
  make: Effect.fn(function*({ gates }: { readonly gates: readonly number[] }) {
    return { match: yield* Session.add("Match", CourseGame, { props: { gates } }) }
  })
}) {}

export class Loading extends Node.Service<Loading>()("Loading", {
  make: Effect.fn(function*({ name }: { readonly name: string }) {
    const rides = yield* Node.group("Rides", Ride)
    yield* Node.fork(Effect.gen(function*() {
      const courses = yield* Courses
      yield* rides.spawn({ gates: yield* courses.load(name) })
    }))
    return { ready: Effect.map(rides.all, rides => rides.length > 0) }
  })
}) {}
```

Take a service in `make`, as in `const courses = yield* Courses`, when the node offers an Effect that a button runs. The Effect then has all it needs, wherever a view uses it.

If the player leaves the screen while the file loads, the node ends, the load is interrupted and no race starts.

Provide the service where the page runs, as in `Browser.run(...).pipe(Effect.provide(layer))`. A program that lacks one does not compile. For one part of the page, provide it around that part. A match gets the services around `Session.add` in the same way, at home and in a room:

```ts
const match = yield* Effect.provideService(Session.add("Match", PinballGame), Physics2D.Engine, engine)
```

A game gets nothing else of the page, neither its nodes nor the seat it is in. In a room every machine provides its own service, so all of them have to give the same answers.

An Effect that fails in `Node.fork` is logged and changes nothing else, so handle a failure the player should see.

To listen to a stream, run it in the same way, with `Node.fork(Stream.runForEach(stream, handler))`. It is heard as long as the node lives.

### Decide what overlapping requests do

A player can ask again before the first answer is there. Make each request a node. Who is in the group then decides which answers count.

```ts
class Forecast extends Context.Service<Forecast, {
  readonly of: (route: string) => Effect.Effect<string, "Offline">
}>()("guide/Forecast") {}

/** One request. It ends with its answer, or when somebody frees it before. */
class Lookup extends Node.Service<Lookup>()("Lookup", {
  make: Effect.fn(function*({ route }: { readonly route: string }) {
    const answered = yield* Node.signal<string>()
    yield* Node.fork(Effect.gen(function*() {
      const forecast = yield* Forecast
      yield* answered.emit(yield* forecast.of(route).pipe(Effect.catch(reason => Effect.succeed(reason))))
      yield* Node.free
    }))
    return { answered }
  })
}) {}

export class Radio extends Node.Service<Radio>()("Radio", {
  make: Effect.gen(function*() {
    const weather = yield* Node.state("")
    const lookups = yield* Node.group("Lookups", Lookup, ({ answered }) => Node.connect(answered, weather.set))
    return {
      weather: weather.get,
      tune: Effect.fn("Radio.tune")(function*(route: string) {
        yield* lookups.free()
        yield* weather.set("Tuning…")
        yield* lookups.spawn({ route })
      })
    }
  })
}) {}
```

| Rule | What `tune` does |
| --- | --- |
| The newest wins | `lookups.free()`, then `spawn`. A slow old answer can never overwrite a fast new one |
| Ignore a new one while one runs | Look at `lookups.all` first, and `spawn` only when it is empty |
| Let them all run | Only `spawn` |
| One for each route | `lookups.free(it => it.route === route)`, then `spawn` |

A request that never overlaps needs no node. Call `Node.fork` in the method.

A replay starts none of this, because a recording holds only the game. When the rules themselves need an answer, use [a policy](/guides/messages/#ask-a-service).

## Draw the page and the match on one canvas

A node of the page can draw by itself too.

```ts
class Banner extends Node.Service<Banner>()("Banner", {
  make: Effect.fn(function*({ value }: { readonly value: string }) {
    yield* Draw2D.layer
    yield* Draw2D.Text.add("Text", { x: 24, y: 48, value, font: "bold 20px sans-serif", fill: "#fff" })
  })
}) {}
```

Give the title a `yield* Banner.add("Banner", { value: "Relay" })` and the menu one that says "Enter to go on". One canvas shows it all.

```ts
export const WholePage = Browser.surface(AppScene, { size: [480, 160], crossfadeMs: 150 })
```

What comes later in the tree is in front. `Run` adds its menu before the race, so the banner needs `Draw2D.layer`, which puts it over everything. Two nodes that hold a match, such as two boards side by side, each draw their own where their `Node2D` place is.

`crossfadeMs` blends the old picture into the new one when the node at the back changes from the title to the race. Only Canvas 2D can do this. The other renderers fail with `Renderer.Unavailable`.

## Test the whole page

`Story.run` plays the page without a browser. Controls take the same route as hardware.

```ts
import { Story } from "arcadekit/testing"

const walkthrough = Effect.gen(function*() {
  const story = yield* Story.run(AppView).pipe(Effect.provide(Input.layer(PadKeys)))
  const distance = story.look(Race, race => race.distance)
  yield* story.press(0, Pad.Confirm)
  yield* story.tick(10)
  const before = yield* distance
  yield* story.press(0, Pad.Pause)
  yield* story.press(0, Pad.Boost)
  const paused = yield* distance
  yield* story.press(0, Pad.Confirm)
  yield* story.press(0, Pad.Boost)
  return { before, paused, resumed: yield* distance }
}).pipe(Effect.provide(Canvas.layer), Effect.scoped)
Effect.runPromise(walkthrough).then(console.log)
```

`story.look` asks the first node of a class, wherever it is. It gives `undefined` when there is none. The boost pressed under the menu never reaches the race. The one after it does. [Test a game](/guides/testing/#test-a-whole-page) lists the other calls.
