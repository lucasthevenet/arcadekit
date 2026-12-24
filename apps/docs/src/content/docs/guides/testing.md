---
title: "Test a scene"
topics: [testing]
---

`Story.simulate` runs a simulation without a browser. It is an Effect that opens a story, so write the test with `it.effect` from `@effect/vitest`. The story itself is synchronous. Time moves only when the test says so. `race.ts` is [the race the library tests run](../../../../../../test/fixtures/race/race.ts).

```ts
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Player } from "arcadekit"
import { Story } from "arcadekit/testing"
import { Pad, Race, RaceLogic } from "./race.ts"

const you = Player.Id.make("you")

it.effect("boosts once, then waits for the cooldown", () => Effect.gen(function*() {
  const story = yield* Story.simulate(RaceLogic, { props: { runId: "test" }, roster: [you] })
  story.press(you, Pad.Boost)
  expect(story.model(Race)).toMatchObject({ distance: 14, charges: 1 })
  story.press(you, Pad.Boost)
  expect(story.model(Race)).toMatchObject({ distance: 16, charges: 1 })
  expect(story.emitted.map(message => message.tag)).toEqual(["Boosted", "CoolingDown"])
}))
```

| Method | What it does |
| --- | --- |
| `tick(n)` | Advance. One tick by default. |
| `hold(player, action, value)` | Hold a control until it is set again. An axis takes a number and a button takes `true` or `false`. |
| `press(player, input)` | Hold a button for one tick and release it for one, so time moves by two. A choice such as `Draw.Play({ card })` takes one tick. |
| `raise(player, input)` | Put a press or a choice into the next tick without running it. Use it when several players act on the same tick. |
| `submit(Scene, message)` | Send a [`Message.authority`](/guides/messages/#ask-a-service) on the next tick, as a policy would. |
| `model(Scene, key)`, `world(Scene, key)` | Read the last commit. Leave out the key for a scene that has none. The result is `undefined` when the scene does not exist. |
| `emitted` | Every message the scenes emitted so far, in order, with its `scene`, `key`, `tag` and `body`. |
| `checkpoint()`, `restore(json)` | Save the state and go back to it. |

`props`, `roster` and `seed` start the simulation. There are two players, `"0"` and `"1"`, when you leave out `roster`. A scene with [physics](/guides/physics2d/) needs its solver, so end the test with `.pipe(Effect.provide(Rapier2D.layer))`. [The race tests](../../../../../../test/race.test.ts) cover two players who boost on the same tick, the exact cooldown boundary and 5,565 schedules with checkpoint restores.

## Test one scene of a tree

A scene that reads others needs them in scope. `Story.stub` gives each a fixed value, so the scene runs without its parents and siblings.

```ts
import { Schema } from "effect"
import { Message, Scene } from "arcadekit"

class Ring extends Message.make("Ring") {}

const Tide = Scene.simulation({
  name: "Tide",
  model: Schema.Struct({ height: Schema.Finite }),
  shares: ({ model }) => model.height
})
const Bell = Scene.simulation({ name: "Bell", accepts: [Ring], shares: () => null })

const Buoy = Scene.simulation({ name: "Buoy" })
const BuoyLogic = Buoy.logic({
  uses: [Tide, Bell],
  step: $ => $.get(Tide) > 3 ? $.send(Bell, new Ring()) : $
})

it.effect("rings the bell at high tide", () => Effect.gen(function*() {
  const story = yield* Story.scene(BuoyLogic, { stubs: [Story.stub(Tide, 4), Story.stub(Bell, null)] })
  story.tick()
  expect(story.sent.map(message => message.tag)).toEqual(["Ring"])
}))
```

Forget a stub and the test does not compile. A keyed scene takes a `Map` from key to value.

## Test the whole application

`Story.run` takes the root view. Menus, bindings, sessions and services all run. Nothing is painted. The [scenes](../../../../../../test/fixtures/relay/relay.ts) and [views](../../../../../../test/fixtures/relay/relay-canvas.ts) in this snippet are a relay the library tests run, with a lobby, a pause menu and results.

```ts
import { Input } from "arcadekit"
import { RelayScreen } from "./relay-canvas.ts"
import { Keys } from "./relay.ts"

const paused = Effect.scoped(Effect.gen(function*() {
  const story = yield* Story.run(RelayScreen, { actions: [Keys] })
  yield* story.tap(0, Input.key("Enter"))
  yield* story.tap(0, Input.key("KeyP"))
  const before = (yield* story.model(Race))!.ticks
  yield* story.tick(60)
  return [before, (yield* story.model(Race))!.ticks]
}))
```

`tap(seat, source)` presses a physical key or pad button, so it goes through the player's bindings. `press` and `hold` drive an action whatever it is bound to. `click(Scene, input)` presses a button or makes a choice as a click in that scene's view would, on the next tick. `send(Scene, message)` tells a local scene something it accepts, as an effect of its own would. Provide test Layers around the Effect. Work a scene starts with `$.run` runs beside the tree, so give it a turn with `yield* Effect.yieldNow` before checking what it did. [The relay tests](../../../../../../test/relay.test.ts) follow one race from the lobby to its results.

[Advanced testing](/guides/advanced/) covers generated play, devices, networks and leaks. [The type tests](../../../../../../test/scene-api.contract.ts) hold programs that must keep failing compilation.
