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
import { Input, Message, Node, Session } from "arcadekit"

const Pad = Input.actions("Relay", {
  Boost: Input.button([Input.key("Space")]),
  Pause: Input.button([Input.key("KeyP")]),
  Confirm: Input.button([Input.key("Enter")])
})

class Finished extends Message.make("Finished", { ticks: Schema.Int }) {}

class Race extends Node.Service<Race>()("Race", {
  make: Effect.fnUntraced(function*() {
    const distance = yield* Node.state(0)
    const over = Effect.map(distance.get, distance => distance >= 100)
    yield* Node.connect(Node.pressed(Pad.Boost), () => distance.update(n => n + 12))
    yield* Node.process(Effect.gen(function*() {
      if (yield* over) return
      yield* distance.update(n => n + 1)
      if (yield* over) yield* Node.announce(new Finished({ ticks: yield* Node.tick }))
    }))
    return { distance: distance.get }
  })
}) {}
const RaceGame = Node.simulation(Race, { input: [Pad], emits: [Finished] })
```

The page shows one screen at a time. Each screen is a node that asks the page for the next one, so the page is a [contract](/guides/nodes/#ask-for-a-node-above) first.

```ts
class App extends Node.Contract<App, {
  readonly race: Effect.Effect<void>
  readonly title: (ticks: number | null) => Effect.Effect<void>
}>()("App") {}

class Title extends Node.Service<Title>()("Title", {
  make: Effect.fnUntraced(function*({ ticks }: { readonly ticks: number | null }) {
    yield* Node.connect(Node.pressed(Pad.Confirm), () => Effect.flatMap(App, app => app.race))
    return { ticks }
  })
}) {}

class PauseMenu extends Node.Service<PauseMenu>()("PauseMenu", {
  make: Effect.fnUntraced(function*() {
    yield* Node.capture("all")
    yield* Node.connect(Node.pressed(Pad.Confirm), () => Node.free)
    yield* Node.connect(Node.pressed(Pad.Pause), () => Node.free)
  })
}) {}

class Run extends Node.Service<Run>()("Run", {
  make: Effect.fnUntraced(function*() {
    const menu = yield* Node.group("Menu", PauseMenu)
    const match = yield* Session.add("Match", Session.local(RaceGame), {
      frozen: Effect.map(menu.all, open => open.length > 0)
    })
    yield* Node.connect(Node.pressed(Pad.Pause), () => menu.spawn())
    yield* Node.connect(match.heard(Finished), ({ ticks }) => Effect.flatMap(App, app => app.title(ticks)))
    return { match }
  })
}) {}

const AppScene = Node.implement(App, {
  make: Effect.fnUntraced(function*() {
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

`Session.add` opens a match as a child of the node. The match runs as long as that node lives, and ends with it. So a **new race is a new `Run`**: free the old node and spawn another. Nothing of the last race can be left over, because its state, its timers and its match are gone.

`Session.local(RaceGame, { seats: 2, seed: 7 })` takes the number of players at this machine and the seed of its chance. `Session.online` opens a match that is [shared with other machines](/guides/rooms/).

## Pause a match

The pause menu above is one node, and it does both halves of a pause.

- `Node.capture("all")` holds every control back from what is outside of the menu, as long as the menu exists. The race needs no flag that says "do not listen".
- `frozen` stops the clock of the match. It is an Effect that is read before every tick, so it follows the group: while there is a menu, the match stands still.

Leave `frozen` out for a menu that lets the race run on behind it. An online match belongs to everybody in it, so there `frozen` asks the room to [pause it for all](/guides/multiplayer/#pause-a-match-together).

The [input guide](/guides/input/#decide-who-receives-input) has more about captures.

## Show the page

`Browser.node` says how a node looks in HTML. `h.nodes` shows the nodes below that have a view in the list, and `h.session` shows the match with a view of its root node.

```ts
import { Browser, Canvas } from "arcadekit/browser"

const RaceView = Canvas.node(Race, { size: [480, 160] }, h => [
  h.rect("sky", { x: 0, y: 0, width: 480, height: 160, fill: "#102a43" }),
  h.circle("runner", { x: 24 + h.lerp(race => race.distance) * 4.32, y: 80, radius: 9, fill: "#7cedcf" })
])

const TitleView = Browser.node(Title, (h, { ticks }) => h.main(
  h.h1("Relay"),
  ticks !== null && h.p(`Finished in ${ticks} ticks.`),
  h.button.on("click", Pad.Confirm).children("Start")
))
const PauseView = Browser.node(PauseMenu, h => h.div(
  h.p("Paused"),
  h.button.on("click", Node.free).children("Go on")
))
const RunView = Browser.node(Run, (h, { match }) => h.main(
  h.session(match, RaceView, { label: "The race. Press Space to boost." }),
  h.button.on("click", Pad.Pause).children("Pause"),
  ...h.nodes(PauseView)
))
const AppView = Browser.node(AppScene, h => h.div(...h.nodes(TitleView, RunView)))

export const play = (element: Element) =>
  Effect.runFork(Effect.scoped(Browser.run(AppView, element, { actions: [Pad] })))
```

`on("click", …)` takes a button, a choice or an Effect. The Effect runs in the node of the view, so `Node.free` in the view of the menu closes the menu. A view inside a match can only press a button or make a choice, because the rules decide what happens.

A click counts only where a key would. While the menu captures everything, the buttons outside of it do nothing. `h.inert` is true in such a view, to draw it faded.

A page that is only one game needs no node of its own. `Browser.game(RaceGame, RaceView)` makes one. Give it a class of nodes that [follows](/api/core/node/#follow) the root of the game, and a `size`, to show the game on a [surface](/guides/renderers/#nodes-that-draw-themselves).

Define views outside of other views. A view that is made again on every draw is a new view each time, and its canvas starts over.

## Read the match

`Session.add` returns what the page may know of the match. Every entry is an Effect.

| Read | What it gives |
| --- | --- |
| `match.read(race => race.distance)` | An answer from the root node, as of the **confirmed** tick. An `Option`, because there may be no match |
| `match.predicted(race => race.distance)` | The same for the tick the player is shown. An online match is [drawn a few ticks ahead](/guides/multiplayer/#show-what-is-confirmed-or-predicted) of what is confirmed |
| `match.model` | What the game [`shows`](/guides/nodes/#say-what-the-page-may-show), confirmed |
| `match.heard(Finished)` | A signal, for each message the game announces. It comes once, when it is confirmed |
| `match.players`, `match.seats`, `match.tick` | Who plays, who of them sits here, and the confirmed tick |
| `match.link` | How an online match stands with its room: `connecting`, `live`, `lost` and why |
| `match.checkpoint`, `match.recording` | What [a save](/guides/save/) and [a replay](/guides/replay/) keep |

Use `predicted` for a speedometer, which has to match the picture. Use `heard` and `read` for what counts, such as a sound, a result or a save. In a match of one machine they are the same.

A HUD is a node of the page that is given the match. `Session.MatchOf` is its type.

```ts
import { Option } from "effect"

class Hud extends Node.Service<Hud>()("Hud", {
  make: Effect.fnUntraced(function*({ match }: { readonly match: Session.MatchOf<typeof RaceGame> }) {
    const left = match.predicted(race => Effect.map(race.distance, distance => Math.max(0, 100 - distance)))
    return { left: Effect.map(left, Option.getOrElse(() => 100)) }
  })
}) {}

export const HudView = Browser.node(Hud, Effect.fnUntraced(function*(h, hud) {
  return h.output(`${yield* hud.left} m to go`)
}))
```

Add it where the match is, with `yield* Hud.add("Hud", { match })`, and put `HudView` into the `h.nodes` of that view. [Interface](/guides/ui/) has a HUD for each player.

## Press a control from the page

A page cannot call a method of a node in the match. What it may do there is what its player may do, so it presses a control. `Node.press(Pad.Boost)` counts for the first player of this machine, and `Node.press(Pad.Boost, player)` for another one.

```ts
import type { Player } from "arcadekit"

class Panel extends Node.Service<Panel>()("Panel", {
  make: Effect.fnUntraced(function*({ player }: { readonly player: Player.Id }) {
    return { player, boost: Node.press(Pad.Boost, player) }
  })
}) {}

export const PanelView = Browser.node(Panel, (h, { boost }) =>
  h.button.on("click", boost).children("Boost"))
```

The next tick hears it like a key, unless something captures it.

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
  make: Effect.fnUntraced(function*({ gates }: { readonly gates: readonly number[] }) {
    return { match: yield* Session.add("Match", Session.local(CourseGame, { props: { gates } })) }
  })
}) {}

export class Loading extends Node.Service<Loading>()("Loading", {
  make: Effect.fnUntraced(function*({ name }: { readonly name: string }) {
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

Provide the service where the page runs, as in `Browser.run(...).pipe(Effect.provide(layer))`. A program that lacks one does not compile. An Effect that fails in `Node.fork` is logged and changes nothing else, so handle a failure the player should see. [Commands](/guides/commands/) covers requests that replace or wait for each other.

## Draw the page and the match on one canvas

`h.session` works in every view of a renderer too. The page can then draw around and over the match on the same canvas. What comes first in the list is at the back.

```ts
const Banner = Canvas.node(PauseMenu, h => h.text("paused", {
  x: 24, y: 48, font: "bold 20px sans-serif", fill: "#fff", value: "Enter to go on"
}))
const RunnerLayer = Canvas.node(Race, h =>
  h.circle("runner", { x: 24 + h.lerp(race => race.distance) * 4.32, y: 80, radius: 9, fill: "#7cedcf" }))

export const Framed = Canvas.node(Run, { size: [480, 160] }, (h, { match }) => [
  h.rect("sky", { x: 0, y: 0, width: 480, height: 160, fill: "#102a43" }),
  ...h.session(match, RunnerLayer),
  h.rect("frame", { x: 0, y: 156, width: 480, height: 4, fill: "#fff" }),
  ...h.nodes(Banner)
])
```

The view does not need a canvas of its own. When one canvas shows the whole page, the node that holds the match draws it there. Two such nodes, such as two boards side by side, each draw their own match where their `Node2D` place is.

```ts
const TitleLayer = Canvas.node(Title, h => h.text("title", {
  x: 24, y: 64, font: "bold 32px sans-serif", fill: "#fff", value: "Relay"
}))
const RunLayer = Canvas.node(Run, (h, { match }) => h.session(match, RunnerLayer))

export const WholePage = Canvas.node(AppScene, { size: [480, 160] }, h => h.nodes(TitleLayer, RunLayer, Banner))
```

Such a canvas stays while the node at its back is replaced, first the title and then the race. Set `crossfadeMs: 150` beside `size` to blend the old picture into the new one. Only Canvas 2D can do this. The other renderers fail with `Renderer.Unavailable`.

## Test the whole page

`Story.run` plays the page without a browser. Controls take the same route as hardware.

```ts
import { Story } from "arcadekit/testing"

const walkthrough = Effect.scoped(Effect.gen(function*() {
  const story = yield* Story.run(AppView, { actions: [Pad] })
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
}))
Effect.runPromise(walkthrough).then(console.log)
```

`story.look` asks the first node of a class, wherever it is. It gives `undefined` when there is none. The boost pressed under the menu never reaches the race. The one after it does. [Test a game](/guides/testing/#test-a-whole-page) lists the other calls.
