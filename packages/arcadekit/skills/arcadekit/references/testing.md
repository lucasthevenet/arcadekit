# Test gameplay

Choose the smallest test that can observe the failure. Use `Story.simulate` for a game or a single node, `Story.run` for bindings, menus and services, and a browser for focus, drawing and teardown. Import `Story` and `Property` from `arcadekit/testing`.

Import `it` and `expect` from `@effect/vitest` and write each test as `it.effect` with a generator. `Story.simulate` is an Effect, and after that `tick`, `hold` and `read` are plain calls on the story. Every method of a `Story.run` story is an Effect. For a game with physics, end the test with `.pipe(Effect.provide(Rapier2D.layer))`.

## Specify behavior with a story

`yield* Story.simulate(Game, { props, roster, fill, seed })` starts a game at tick zero and moves only when told to. `fill: 4` adds players that nobody controls until there are four, for bots to play.

| Method | What it does |
| --- | --- |
| `hold(player, action, value)` | Holds a control from the next tick until it is set again |
| `press(player, input)` | Holds a button for one tick and releases it for one tick, so time moves by two. |
| `tell(player, message)` | Sends a message for a player, such as `new Buy({ item })`, and takes one tick |
| `raise(player, input)` | Puts a press or a message into the next tick without running it |
| `submit(message)` | Puts a `Message.authority` into the next tick, as a policy would |
| `drop(player)`, `back(player)` | Cuts the link of a player and gives it back, which the game sees in `here` of `Player.all` |
| `tick(n)` | Advances |
| `read(root => ...)` | Asks the root node something, as of the last tick |
| `state.model` | What the game `shows` |
| `emitted` | Every announcement so far, as `{ tick, tag, message }` |
| `checkpoint()`, `restore(json)` | Saves the state and returns to it |

In [Beacon Run](./nodes.md) the first cove beacon is at 280 with a reach of 12. After 113 ticks the boat is at 266. A press on tick 114 is decided before the boat moves, so it is out of reach. The next press sees 270.

```ts
// test/run.test.ts
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Player } from "arcadekit"
import { Story } from "arcadekit/testing"
import { Helm } from "../src/run/controls.ts"
import { fog } from "../src/run/course.ts"
import { RunGame } from "../src/run/run.ts"

const keeper = Player.Id.make("keeper")
const run = Story.simulate(RunGame, { props: { course: "cove" }, roster: [keeper], seed: 7 })
const look = (story: Effect.Success<typeof run>) => story.read(({ boat, lit }) => Effect.all({ boat, lit }))

it.effect("lights each beacon once, in course order", () => Effect.gen(function*() {
  const story = yield* run
  story.hold(keeper, Helm.Steer, 1)
  story.tick(113)
  expect(look(story)).toEqual({ boat: 266, lit: 0 })

  // The lamp is decided before the boat moves, so tick 114 still sees 266. The next press sees 270.
  story.press(keeper, Helm.Lamp)
  story.press(keeper, Helm.Lamp)
  expect(look(story)).toEqual({ boat: 274, lit: 1 })

  story.hold(keeper, Helm.Steer, -1)
  story.tick(112)
  story.press(keeper, Helm.Lamp)
  story.hold(keeper, Helm.Steer, 1)
  story.tick(56)
  story.press(keeper, Helm.Lamp)
  expect(look(story).lit).toBe(3)
  expect(story.read(({ over }) => over)).toBe(true)
  expect(story.emitted.map(({ tag }) => tag))
    .toEqual(["OutOfReach", "BeaconLit", "BeaconLit", "BeaconLit", "RunEnded"])
}))

it.effect("a press on the last tick counts before the fog closes", () => Effect.gen(function*() {
  const story = yield* run
  story.hold(keeper, Helm.Steer, 1)
  story.tick(fog * 60 - 1)
  expect(story.read(({ over }) => over)).toBe(false)
  story.press(keeper, Helm.Lamp)
  story.press(keeper, Helm.Lamp)
  expect(look(story)).toEqual({ boat: 280, lit: 1 })
  expect(story.emitted.map(({ tag }) => tag)).toEqual(["BeaconLit", "RunEnded"])
}))
```

## Test one node by itself

A node runs without the game around it. `Node.simulation(Boat, { input: [Helm] })` makes a game of the boat alone. When a node asks for one above it, implement that contract with a small root that adds the node and records what it is asked for.

```ts
// test/node.test.ts
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Node, Player } from "arcadekit"
import { Story } from "arcadekit/testing"
import { Boat } from "../src/run/boat.ts"
import { Helm } from "../src/run/controls.ts"

const keeper = Player.Id.make("keeper")

it.effect("the boat stops at the pier", () => Effect.gen(function*() {
  const story = yield* Story.simulate(Node.simulation(Boat, { input: [Helm] }), { roster: [keeper] })
  story.hold(keeper, Helm.Steer, -1)
  story.tick(10)
  expect(story.read(boat => boat.x)).toBe(40)
}))
```

Read [Test gameplay](https://arcadekit.dev/guides/testing/).

## Choose cases that distinguish the rules

- Specify a legal path from the initial state to the goal, then restart. Check which values reset and which persist.
- Exercise each refusal and check that it leaves the protected values intact. Account for movement and other handlers that still run on that tick.
- Test the tick before, on and after an expiry or crossing. Presses are heard first, then timers, then `Node.process`.
- Raise two messages that compete for the same resource on one tick. Verify order and the final balance.

## Generate inputs and reproduce failures

Use `Property.check(Game, options)` for generated play. It draws controls from the `input` of the game and messages from its `accepts`, so every input is one a player could make. `invariant(now, before)` compares consecutive ticks. Return `false` or throw when a rule is broken. Limit `runs` and `maxTicks` to a useful budget.

`seed` controls generation and shrinking. `simulationSeed` fixes the game's own randomness. `checkpointEvery` compares restored play with uninterrupted play, which finds state kept outside `Node.state`. A failure prints a `replay` string. Pass it back as `replay` to run that case again.

The boat moves at most two units per tick.

```ts
// test/property.test.ts
import { it } from "@effect/vitest"
import { Player } from "arcadekit"
import { Property } from "arcadekit/testing"
import { RunGame } from "../src/run/run.ts"

it.effect("steering respects the speed limit", () =>
  Property.check(RunGame, {
    props: { course: "cove" }, roster: [Player.Id.make("keeper")], seed: "cove-motion",
    runs: 30, maxTicks: 120, checkpointEvery: 20,
    invariant: (now, before) => {
      const moved = Math.abs(now.read(run => run.boat) - before.read(run => run.boat))
      if (moved > 2 + 1e-9) throw new Error(`Moved ${moved} in one tick`)
    }
  }))
```

For a bug from live play, [record and verify a replay](./persistence.md). Read [Advanced testing](https://arcadekit.dev/guides/advanced/).

## Check the real screens and controls

`Story.run(view)` runs the whole page headless, with its menus, bindings and services. Give it the same tables of keys as the entry.

| Method | What it does |
| --- | --- |
| `tap(seat, source)` | Presses a physical button, so it finds a control bound to the wrong key |
| `hold(seat, action, value)`, `press(seat, input)` | Drives an action directly |
| `click(Harbor, Menu.Confirm)` | Does what a click in the view of that node does |
| `read(page => ...)` | Asks the root node of the page |
| `look(Boat, boat => ...)` | Asks the first node of a class, on the page or in what a session of it predicts. `undefined` when there is none. |

```ts
// test/campaign.test.ts
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Input } from "arcadekit"
import { Canvas } from "arcadekit/browser"
import { Save } from "arcadekit/save"
import { Story } from "arcadekit/testing"
import { Boat } from "../src/run/boat.ts"
import { Helm, Menu } from "../src/run/controls.ts"
import { HelmKeys, MenuKeys } from "../src/web/keys.ts"
import { CampaignScreen } from "../src/web/views.ts"

const open = Story.run(CampaignScreen).pipe(Effect.provide(Input.layer(HelmKeys, MenuKeys)))

it.effect("the real keys depart, steer, and pause without moving the boat", () =>
  Effect.gen(function*() {
    const story = yield* open
    const boat = story.look(Boat, ({ x }) => x)
    yield* story.tap(0, Input.key("Enter"))
    yield* story.hold(0, Helm.Steer, 1)
    yield* story.tick(30)
    yield* story.tap(0, Input.key("Escape"))
    const paused = yield* boat
    expect(paused).toBeGreaterThan(40)
    yield* story.tick(30)
    expect(yield* boat).toBe(paused)
    yield* story.tap(0, Input.key("Space"))
    yield* story.tap(0, Input.key("Enter"))
    yield* story.tick(5)
    expect(yield* boat).toBeGreaterThan(paused!)
  }).pipe(Effect.scoped, Effect.provide([Save.memory, Canvas.layer])))
```

`story.show("hidden")` puts another tab in front, `"visible"` another window, and `"focused"` brings the player back. Use it to test a pause with `Browser.away`.

A held key across ticks, rebinding and a pad are worth a test each. Test actual focus, touch and pointer capture in a browser.

## Test outside the game

| Boundary | What to verify |
| --- | --- |
| Services | Provide a test Layer around `Story.run`. Work started with `Node.fork` runs beside the page, so yield before asserting its result. |
| Browser | Focus the game, hold and release a control, try a fast tap, blur while moving, resize, win or lose and restart. Unmount, remount and check that one press acts once. |
| Cleanup | Use `Leaks.check` from `arcadekit/testing` with explicit resource trackers or counters. Check them after finalizers finish, including interrupted loads. |
| Multiplayer | Test late inputs, a dropped member and a reconnect. Compare confirmed states after corrections. See [Multiplayer](./multiplayer.md). |

Read the [inspector](https://arcadekit.dev/guides/inspector/) and [profiling](https://arcadekit.dev/guides/profiling/) guides for local diagnosis. Both tools are in `@arcadekit/devtools`.
