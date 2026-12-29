---
title: "Test a game"
topics: [testing]
---

`Story.simulate` runs a game without a browser. It is an Effect that opens a story, so write the test with `it.effect` from `@effect/vitest`. The story itself is synchronous. Time moves only when the test says so.

Consider a race that advances 60 units per second, which is one per tick. A boost adds twelve units, costs one of two charges and then loads for half a second.

```ts
import { Effect, Schema } from "effect"
import { Input, Message, Node } from "arcadekit"

const Pad = Input.actions("Race", { Boost: Input.button() })
class Boosted extends Message.make("Boosted") {}
class CoolingDown extends Message.make("CoolingDown") {}
class Finished extends Message.make("Finished", { runId: Schema.String, ticks: Schema.Int }) {}

class Race extends Node.Service<Race>()("Race", {
  props: Schema.Struct({ runId: Schema.String }),
  make: Effect.fn(function*({ runId }: { readonly runId: string }) {
    const distance = yield* Node.state(0), charges = yield* Node.state(2)
    const loading = yield* Node.timer("500 millis")
    const finished = Effect.map(distance.get, distance => distance >= 100)

    yield* Node.connect(Input.pressed(Pad.Boost), Effect.fn(function*() {
      if ((yield* finished) || (yield* charges.get) === 0) return
      if ((yield* loading.left) > 0) return yield* Node.announce(new CoolingDown())
      yield* distance.update(n => Math.min(99, n + 12))
      yield* charges.update(n => n - 1)
      yield* loading.start()
      yield* Node.announce(new Boosted())
    }))
    yield* Node.process(Effect.gen(function*() {
      if (yield* finished) return
      const dt = yield* Node.delta
      yield* distance.update(n => n + 60 * dt)
      if (yield* finished) yield* Node.announce(new Finished({ runId, ticks: yield* Node.tick }))
    }))

    return { distance: distance.get, charges: charges.get }
  })
}) {}
const RaceGame = Node.simulation(Race, { input: [Pad], emits: [Boosted, CoolingDown, Finished], players: 1 })
```

Press Boost twice in quick succession. The second press should leave the last charge available and explain why the boost failed.

```ts
import { expect, it } from "@effect/vitest"
import { Player } from "arcadekit"
import { Story } from "arcadekit/testing"

const you = Player.Id.make("you")

it.effect("boosts once, then waits until it is loaded", () => Effect.gen(function*() {
  const story = yield* Story.simulate(RaceGame, { props: { runId: "test" }, roster: [you] })
  const now = () => story.read(race => Effect.all({ distance: race.distance, charges: race.charges }))
  story.press(you, Pad.Boost)
  expect(now()).toEqual({ distance: 14, charges: 1 })
  story.press(you, Pad.Boost)
  expect(now()).toEqual({ distance: 16, charges: 1 })
  expect(story.emitted.map(({ tag }) => tag)).toEqual(["Boosted", "CoolingDown"])
}))
```

| Method | What it does |
| --- | --- |
| `tick(n)` | Advance. One tick by default. |
| `read(root => …)` | Ask the root node something, as of the last tick. The answer may be a value or an Effect. |
| `hold(player, action, value)` | Hold a control until it is set again. An axis takes a number and a button takes `true` or `false`. |
| `press(player, input)` | Hold a button for one tick and release it for one, so time moves by two. A third argument says [how many seconds before the end of the first tick](/guides/input/#judge-when-a-button-was-pressed) it went down. |
| `tell(player, message)` | Send [a message](/guides/input/#send-what-carries-data) for a player, such as `new Play({ card })`. It takes one tick. |
| `raise(player, input)` | Put a press or a message into the next tick without running it. Use it when several players act on the same tick. |
| `submit(message)` | Tell the game a [`Message.authority`](/guides/messages/#ask-a-service) on the next tick, as a policy would. |
| `roster(members)` | Set who plays from the next tick on, to test somebody who joins or leaves. |
| `drop(player)`, `back(player)` | Cut the link of a player and give it back. `here` of [`Player.all`](/guides/multiplayer/#know-who-is-in-the-match) says so to the game. |
| `emitted` | Every message the game announced so far, in order, as `{ tag, message }`. |
| `checkpoint()`, `restore(json)` | Save the match and go back to it. |

`props`, `roster`, `fill` and `seed` start the game. There are two players, `"0"` and `"1"`, when you leave out `roster`. `fill: 4` adds players that nobody controls until there are four, so [a bot](/guides/input/#let-a-bot-play) can play them. A game that asks for a service, such as the solver of [physics](/guides/physics2d/), needs it in the test too. End the test with `.pipe(Effect.provide(Rapier2D.layer))`.

The test reads what the root returns from `make`. If a rule deep in the tree is hard to reach from there, [test that node by itself](/guides/nodes/#test-one-node-by-itself) instead of adding answers to the root that only a test uses.

## Test a whole page

`Story.run` takes the view of a page. Give it the same layer as the page, so that `tap` finds the real keys. Menus, bindings, matches and services all run. Nothing is painted.

```ts
import { Seat, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"

const Keys = Input.actions("Keys", { Pause: Input.button() })
const controls = Input.layer(
  Input.bind(Pad, { Boost: [Input.key("Space")] }),
  Input.bind(Keys, { Pause: [Input.key("KeyP")] })
)

class Screen extends Node.Service<Screen>()("Screen", {
  make: Effect.gen(function*() {
    const paused = yield* Node.state(false)
    yield* Node.connect(Seat.anyone.pressed(Keys.Pause), () => paused.update(now => !now))
    const match = yield* Session.add("Match", RaceGame, { props: { runId: "today" }, frozen: paused.get })
    return { match, paused: paused.get }
  })
}) {}
const ScreenView = Browser.node(Screen, h => h.main(h.button.on("click", Keys.Pause).children("Pause")))

it.effect("stands still while it is paused", () => Effect.scoped(Effect.gen(function*() {
  const story = yield* Story.run(ScreenView).pipe(Effect.provide(controls))
  yield* story.tick(10)
  yield* story.tap(0, Input.key("KeyP"))
  const before = yield* story.look(Race, race => race.distance)
  yield* story.tick(60)
  expect(yield* story.look(Race, race => race.distance)).toBe(before)

  yield* story.click(Screen, Keys.Pause)
  yield* story.tick(60)
  expect(yield* story.look(Race, race => race.distance)).toBeGreaterThan(before!)
})))
```

Every method returns an Effect here, because a node of a page may start work that waits.

| Method | What it does |
| --- | --- |
| `tick(n)`, `now` | Advance the page, and how many ticks it has run. |
| `read(page => …)` | Ask the root node of the page. |
| `look(Class, node => …)` | Ask the first node of a class, on the page or in a match. The result is `undefined` when there is none. |
| `hold(seat, action, value)`, `press(seat, input)` | Drive an action, whatever it is bound to. Seats count from zero. `tell(seat, message)` sends a message for one. |
| `tap(seat, source)` | Press a physical key or pad button, so it goes through the player's bindings. |
| `click(Class, input)` | Do what a click in the view of that node would. Give a button, a message, or a function that takes the node and returns what to do, such as `hud => hud.close`. |
| `show("hidden")` | Put another tab in front of the page, and run the two last ticks that it gets. `"visible"` is another window with the page in view, and `"focused"` brings the player back. `tick` fails while the page is hidden. |
| `paint(surface)` | What a surface draws now, as data. It needs its layer, such as `Canvas.layer`. |
| `ui(surface)` | [Its controls](/guides/controls/#test-where-they-are), found by what they are and what they are called. |

A game that [pauses when the player leaves](/guides/page/#pause-when-the-player-leaves) is tested like this:

```ts
class Watched extends Node.Service<Watched>()("Watched", {
  make: Effect.gen(function*() {
    const paused = yield* Node.state(false)
    yield* Node.connect(Browser.away, () => paused.set(true))
    yield* Session.add("Match", RaceGame, { props: { runId: "today" }, frozen: paused.get })
    return { paused: paused.get }
  })
}) {}

it.effect("waits for a player who comes back", () => Effect.scoped(Effect.gen(function*() {
  const story = yield* Story.run(Browser.node(Watched, h => h.main())).pipe(Effect.provide(controls))
  yield* story.tick(10)
  const before = yield* story.look(Race, race => race.distance)
  yield* story.show("hidden")
  yield* story.show("focused")
  yield* story.tick(60)
  expect(yield* story.read(page => page.paused)).toBe(true)
  expect(yield* story.look(Race, race => race.distance)).toBe(before)
})))
```

Playwright says that every page has the focus. To test a leave there, use real tabs of a browser that you join with `chromium.connectOverCDP(url, { noDefaults: true })`.

Provide test layers around the Effect. Work that a node starts with `Node.fork` runs beside the page. If it has to wait for something, give it a turn with `yield* Effect.yieldNow` before you check what it did.

[Advanced testing](/guides/advanced/) covers generated play, devices, networks and leaks.
