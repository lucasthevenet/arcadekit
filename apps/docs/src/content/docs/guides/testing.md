---
title: "Test a scene"
topics: [testing]
---

`Story.simulate` runs a simulation without a browser. It is an Effect that opens a story, so write the test with `it.effect` from `@effect/vitest`. The story itself is synchronous. Time moves only when the test says so.

Consider a race that advances one unit per tick. A boost adds twelve units, costs one charge and starts a thirty-tick cooldown. The race starts with two charges.

```ts
import { Schema } from "effect"
import { Input, Message, Scene } from "arcadekit"

const Pad = Input.actions("Race", { Boost: Input.button([Input.key("Space")]) })
class Boosted extends Message.make("Boosted") {}
class CoolingDown extends Message.make("CoolingDown") {}
class Finished extends Message.make("Finished", { runId: Schema.String, ticks: Schema.Int }) {}

const Race = Scene.simulation({
  name: "Race",
  props: Schema.Struct({ runId: Schema.String }),
  model: Schema.Struct({
    distance: Schema.Int, ticks: Schema.Int, charges: Schema.Int, readyAt: Schema.Int
  }),
  input: Pad,
  emits: [Boosted, CoolingDown, Finished]
})
const RaceLogic = Race.logic({
  init: () => ({ distance: 0, ticks: 0, charges: 2, readyAt: 0 }),
  on: {
    Boost: $ => {
      if ($.model.distance >= 100 || $.model.charges === 0) return $
      if ($.tick < $.model.readyAt) return $.emit(new CoolingDown())
      return $.evolve({
        distance: n => Math.min(99, n + 12), charges: n => n - 1, readyAt: $.tick + 30
      }).emit(new Boosted())
    }
  },
  step: $ => {
    if ($.model.distance === 100) return $
    const distance = $.model.distance + 1
    const ticks = $.model.ticks + 1
    const next = $.evolve({ distance, ticks })
    return distance === 100 ? next.emit(new Finished({ runId: $.props.runId, ticks })) : next
  }
})
```

Press Boost twice in quick succession. The second press should leave the last charge available and explain why the boost failed.

```ts
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Player } from "arcadekit"
import { Story } from "arcadekit/testing"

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

`props`, `roster` and `seed` start the simulation. There are two players, `"0"` and `"1"`, when you leave out `roster`. A scene with [physics](/guides/physics2d/) needs its solver, so end the test with `.pipe(Effect.provide(Rapier2D.layer))`.

## Test one scene of a tree

A scene that reads others needs them in scope. `Story.stub` gives each a fixed value, so the scene runs without its parents and siblings.

```ts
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

`Story.run` takes the root view. Menus, bindings, sessions and services all run. Nothing is painted. Here, `GameView` is your root view and `Keys` binds Enter to start the race and P to pause it.

```ts
const paused = Effect.scoped(Effect.gen(function*() {
  const story = yield* Story.run(GameView, { actions: [Keys] })
  yield* story.tap(0, Input.key("Enter"))
  yield* story.tap(0, Input.key("KeyP"))
  const before = (yield* story.model(Race))!.ticks
  yield* story.tick(60)
  return [before, (yield* story.model(Race))!.ticks]
}))
```

`tap(seat, source)` presses a physical key or pad button, so it goes through the player's bindings. `press` and `hold` drive an action whatever it is bound to. `click(Scene, input)` presses a button or makes a choice as a click in that scene's view would, on the next tick. `send(Scene, message)` tells a local scene something it accepts, as an effect of its own would. Provide test Layers around the Effect. Work a scene starts with `$.run` runs beside the tree, so give it a turn with `yield* Effect.yieldNow` before checking what it did.

[Advanced testing](/guides/advanced/) covers generated play, devices, networks and leaks.
