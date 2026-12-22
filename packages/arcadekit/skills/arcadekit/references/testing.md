# Test gameplay

Choose the smallest test that can observe the failure. Use `Story.simulate` for rules, `Story.run` for bindings, menus and services, and a browser for focus, drawing and teardown. Import `Story` and `SceneProperty` from `arcadekit/testing`.

Import `it` and `expect` from `@effect/vitest`. Plain `it` is enough for `Story.simulate`. Use `it.effect` for `Story.run`, which returns Effects.

## Specify behavior with a story

`Story.simulate(logic, { props, roster, seed })` starts a simulation at tick zero and moves only when told to.

| Method | What it does |
| --- | --- |
| `hold(player, action, value)` | Holds a control from the next tick until it is set again |
| `press(player, button)` | Holds a button for one tick and releases it for one tick, so time moves by two |
| `submit(player, Scene, message)` | Queues a `Message.player` for the next tick |
| `tick(n)` | Advances |
| `model(Scene)`, `world(Scene)` | Reads the current commit. Pass a key as the second argument for one of a collection. |
| `events` | Every event so far, as `{ scene, key, tag, body }` |
| `checkpoint()`, `restore(json)` | Saves the state and returns to it |

In [Beacon Run](./building-blocks.md) the first cove beacon is at 280 with a reach of 12. After 113 ticks the boat is at 266. A press on tick 114 is decided before the boat moves, so it is out of reach. The next press sees 270.

```ts
// test/Run.test.ts
import { expect, it } from "vitest"
import { Player } from "arcadekit"
import { Story } from "arcadekit/testing"
import { Boat } from "../src/run/controls.ts"
import { fogTick } from "../src/run/Course.ts"
import { Run, RunLogic } from "../src/run/Run.ts"

const keeper = Player.Id.make("keeper")
const run = () => Story.simulate(RunLogic, { props: { course: "cove" }, roster: [keeper], seed: 7 })

it("lights each beacon once, in course order", () => {
  const story = run()
  story.hold(keeper, Boat.steer, 1)
  story.tick(113)
  expect(story.model(Run)).toMatchObject({ x: 266, lit: 0 })

  // The lamp is decided before the boat moves, so tick 114 still sees 266. The next press sees 270.
  story.press(keeper, Boat.lamp)
  story.press(keeper, Boat.lamp)
  expect(story.model(Run)).toMatchObject({ x: 274, lit: 1 })

  story.hold(keeper, Boat.steer, -1)
  story.tick(112)
  story.press(keeper, Boat.lamp)
  story.hold(keeper, Boat.steer, 1)
  story.tick(56)
  story.press(keeper, Boat.lamp)
  expect(story.model(Run)).toMatchObject({ lit: 3, finishedAt: 288 })
  expect(story.events.map(event => event.tag))
    .toEqual(["OutOfReach", "BeaconLit", "BeaconLit", "BeaconLit", "RunEnded"])
})
```

To test one scene that reads others, use `Story.scene(logic, { stubs: [Story.stub(Other, shared)] })`. It supplies fixed values for the scenes in `uses`, and `sent` lists the messages it sent them.

Read [Test a scene](https://arcadekit.dev/guides/testing/).

## Choose cases that distinguish the rules

- Specify a legal path from the initial state to the goal, then restart. Check which values reset and which persist.
- Exercise each refusal and check that it leaves the protected values intact. Account for movement and other handlers that still run on that tick.
- Test the tick before, on and after an expiry or crossing. A press that shares a tick with movement is decided before the scene's `step`.
- Submit two requests competing for the same resource on one tick. Verify order and the final balance. Check a due timer competing with a player too.

Hold the boat at the first beacon until just before the deadline. The fog closes the course before the keeper's press on the same tick.

```ts
// test/Run.test.ts, continued
it("the fog wins a tie with the lamp", () => {
  const story = run()
  story.hold(keeper, Boat.steer, 1)
  story.tick(fogTick - 1)
  expect(story.model(Run)).toEqual({ x: 280, lit: 0, finishedAt: null })
  story.press(keeper, Boat.lamp)
  expect(story.model(Run)).toEqual({ x: 280, lit: 0, finishedAt: fogTick })
  expect(story.events.map(event => event.tag)).toEqual(["RunEnded"])
})
```

## Generate inputs and reproduce failures

Put conditions that always hold in the contract's `invariants`. Use `SceneProperty.check(logic, options)` for generated play. It draws controls and player messages from the contracts, so every input is one a player could make. Pass `scenes` to include the scenes below the root. `invariant(now, before)` compares consecutive ticks and throws when they disagree. Limit `runs` and `maxTicks` to a useful budget.

`seed` controls generation and shrinking. `simulationSeed` fixes the game's own randomness. `checkpointEvery` compares restored play with uninterrupted play. A failure prints a `replay` string. Pass it back as `replay` to run that case again.

The boat moves at most two units per tick.

```ts
// test/Property.test.ts
import { it } from "@effect/vitest"
import { Player } from "arcadekit"
import { SceneProperty } from "arcadekit/testing"
import { Run, RunLogic } from "../src/run/Run.ts"

it.effect("steering respects the speed limit", () =>
  SceneProperty.check(RunLogic, {
    props: { course: "cove" }, roster: [Player.Id.make("keeper")], seed: "cove-motion",
    runs: 30, maxTicks: 120, checkpointEvery: 20,
    invariant: (now, before) => {
      const moved = Math.abs(now.model(Run)!.x - before.model(Run)!.x)
      if (moved > 2 + 1e-9) throw new Error(`Moved ${moved} in one tick`)
    }
  }))
```

For a bug from live play, [record and verify a replay](./persistence.md). Read [Advanced testing](https://arcadekit.dev/guides/advanced/).

## Check the real screens and controls

`Story.run(view, { actions })` runs the whole application headless, with its menus, bindings and services. `tap(seat, source)` presses a physical button, so it finds a control bound to the wrong key. `hold` and `press` drive an action directly. Pass the same action groups the entry uses.

```ts
// test/Campaign.test.ts
import { expect, it } from "@effect/vitest"
import { Effect, Option } from "effect"
import { Actions } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { Save } from "arcadekit/save"
import { Story } from "arcadekit/testing"
import { Campaign } from "../src/game/Campaign.ts"
import { Boat, Menu } from "../src/run/controls.ts"
import { Run, RunLogic } from "../src/run/Run.ts"
import { BestTimes } from "../src/profile/BestTimes.ts"
import { CampaignScreen } from "../src/web/CampaignScreen.ts"

const open = Story.run(CampaignScreen, { actions: [Boat, Menu], seats: 1 })

it.effect("the real keys depart, steer, and pause without moving the boat", () =>
  Effect.gen(function*() {
    const story = yield* open
    yield* story.tap(0, Actions.key("Enter"))
    yield* story.hold(0, Boat.steer, 1)
    yield* story.tick(30)
    yield* story.tap(0, Actions.key("Escape"))
    const paused = (yield* story.model(Run))!.x
    expect(paused).toBeGreaterThan(40)
    yield* story.tick(30)
    expect((yield* story.model(Run))!.x).toBe(paused)
    yield* story.tap(0, Actions.key("Space"))
    yield* story.tap(0, Actions.key("Enter"))
    yield* story.tick(5)
    expect((yield* story.model(Run))!.x).toBeGreaterThan(paused)
  }).pipe(Effect.scoped, Effect.provide(Save.memory)))
```

A held key across ticks, rebinding and a pad are worth a test each. Test actual focus, touch and pointer capture in a browser.

## Test outside the scene

| Boundary | What to verify |
| --- | --- |
| Services | Provide a test Layer around `Story.run`. Work started with `$.run` runs beside the tree, so yield before asserting its result. |
| Browser | Focus the game, hold and release a control, try a fast tap, blur while moving, resize, win or lose and restart. Unmount, remount and check that one press acts once. |
| Cleanup | Use `Leaks.check` from `arcadekit/testing` with explicit resource trackers or counters. Check them after finalizers finish, including interrupted loads. |
| Multiplayer | Test late inputs, a dropped member and a reconnect. Compare confirmed states after corrections. See [Multiplayer](./multiplayer.md). |

Read the [inspector](https://arcadekit.dev/guides/inspector/) and [profiling](https://arcadekit.dev/guides/profiling/) guides for local diagnosis.
