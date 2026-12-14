# arcadekit

Write a game as a synchronous TypeScript scene. Step it in a test, drive it with a browser clock, or open a headless match with Effect services. The same rules run in each case.

This branch is the **1.0.0-alpha.0** remake. It targets Effect 4 and ships one ESM package. Earlier versions of `arcadekit` have a different API.

## Run the examples

Use Node 24 and npm in this checkout.

```sh
npm ci
npm test
npm run example
```

[The console example](examples/play.ts) queues boosts at ticks 1, 2 and 31. The middle boost is refused. The runner finishes at tick 76, and a score service prints the result. No graphics or external services are required.

To try this branch in another app, run `npm pack` here, then install the resulting tarball alongside `effect@^4.2.1`. The package exposes three entry points.

| Import | Use |
| --- | --- |
| `arcadekit` | Scenes, tick clocks, typed messages, policies and scoped sessions |
| `arcadekit/testing` | A story cursor with an explicit clock and assertions |
| `arcadekit/browser` | Canvas 2D views, keyboard input and a scoped animation loop |

## A first scene

```ts
import { Schema } from "effect"
import { Input, Scene, Tick } from "arcadekit"

const Rink = Scene.define({
  name: "Rink",
  clock: Tick.fixed(60),
  input: { steer: Input.axis() },
  model: Schema.Struct({ x: Schema.Finite })
}).logic({
  init: () => ({ x: 160 }),
  step: $ => $.evolve({
    x: x => Math.max(8, Math.min(312, x + $.input.steer * 120 * $.dt))
  })
})

const start = Rink.initial({})
const next = Rink.step(start, { input: { steer: 1 } })
console.log(next.state.model.x) // 162
```

A tick samples a complete input state. An omitted axis is zero and an omitted button is false. `$.dt` is the step duration in seconds. Use `$.random()` for seeded draws and keep wall time, I/O and mutable external data out of rules. The engine freezes committed records and arrays. Avoid mutable containers and use synchronous schemas with JSON-compatible encodings.

### Draw the same scene

```ts
import { Effect, Fiber, Layer } from "effect"
import { BrowserHost, Canvas } from "arcadekit/browser"

const screen = Canvas.scene(Rink).make({
  size: [320, 180],
  bindings: { steer: Input.keys("ArrowLeft", "ArrowRight") },
  view: (h, frame) => h.circle("skater", {
    x: frame.lerp(m => m.x), y: 90, radius: 8, fill: "#137c72"
  })
})

export function mount(canvas: HTMLCanvasElement) {
  const fiber = Effect.runFork(Layer.launch(BrowserHost.mount(screen, {}, canvas)))
  return () => Effect.runPromise(Fiber.interrupt(fiber))
}
```

Use `mount` with a canvas in a browser app and click or tab into it to steer. The [complete example](examples/rink.ts) exports the running fiber. The host samples held keys each tick. Map one-shot actions with `onPress` using keyboard codes such as `Space`. Repeats are ignored. Losing focus clears the keys and resets the clock.

The clock rounds absolute timestamps to microseconds. The local default runs up to five ticks per frame, discards any excess elapsed time and reports the dropped count to the view. Use `{ backlog: "retain" }` to catch up across frames. Drawing interpolates between the last two committed states.

## Decisions and facts

[The race](examples/race.ts) declares the facts that each action can emit and the reasons a player can be refused.

```ts
import { Action, Event, Rejection } from "arcadekit"

class Boosted extends Event.make("Boosted", { readyAt: Schema.Int }) {}
class CoolingDown extends Rejection.make("CoolingDown", { remaining: Schema.Int }) {}
class Boost extends Action.make("Boost", {
  events: [Boosted],
  rejects: [CoolingDown]
}) {}
```

1. `decide.Boost` reads the current state and returns an array of facts or one refusal.
2. `evolve.Boosted` applies each fact before the next action is decided. Each action gets its own receipt.
3. `step` advances the world once. It may record additional declared facts such as `Finished`.
4. The scene validates the final model and checks its invariants before publishing a frame. If a check fails, the previous state is still valid.

Use `scene.decodeAction(unknown)` at input boundaries. It checks the tag and rejects unexpected fields. Use `scene.checkpoint(state)` and `yield* scene.restore(json)` to replay from a validated snapshot. Checkpoints contain the scene name, version, frequency, props, tick, model and random state. They exclude pending actions, live services and policy work. Bump the scene version when changing the meaning of saved data.

## Run a match

`Game.fromScene(Race)` creates a local game. Attach an Effect with `Game.withPolicy`, as in [the score policy](examples/ranked.ts). Its service requirements follow the game into `Game.open` and `Canvas.game`. Supply services with `Effect.provideService` or an Effect Layer.

```ts
import { Game } from "arcadekit"
import { Boost, Race } from "./examples/race.ts"

const run = Effect.gen(function*() {
  const match = yield* Game.open(Game.fromScene(Race), { runId: "practice" })
  const ticket = yield* match.send(new Boost())
  yield* match.step()
  return yield* ticket.awaitConfirmed
})

const receipt = await Effect.runPromise(Effect.scoped(run))
```

The caller drives a headless session. A browser host drives its own session. `BrowserHost.mountEffect` returns a scoped handle, `run` surfaces failures to the caller, and `mount` logs runtime failures while its Layer owns the host.

| Operation | Semantics |
| --- | --- |
| `send` | Enqueue for the next tick. `InputFull` signals the input bound, which defaults to 256. |
| `step` | Confirm one local tick. `PolicyBusy` leaves state and tickets untouched so a manual driver can retry. The browser host stops on overload. |
| `read(select)` and `changes(select)` | Read the latest state or stream the initial selection and distinct updates. Slow readers can skip intermediate states. |
| `events` | Stream new confirmed facts with a tick and zero-based index. `Lagged` identifies the first missed fact if the subscriber's buffer fills. The default is 256 facts. |
| `checkpoint` | Serialize the last committed state, including after a tick failure. |
| `awaitExit` and `stop` | Observe policy errors or a failed tick. Stopping interrupts outstanding work, closes pending tickets and ends active streams. |

One match-owned worker runs policies in fact order and then registration order. Its default queue holds 64 frames. Confirmation means the simulation committed the action. A policy can still be running or fail later. Wait for any required acknowledgment before leaving the scope. The queue is in memory and provides no durable delivery guarantee.

## Test a scene

```ts
import { Story } from "arcadekit/testing"

Story.start(Rink, {})
  .step(30, { steer: 1 })
  .at(30)
  .expect({ x: 220 })
  .done()
```

`yield* Story.make(scene, props)` checks outstanding actions, events and refusals automatically on successful scope exit. [The race tests](test/race.test.ts) cover two actions on the same tick, the exact cooldown boundary and 5,565 schedules with checkpoint restores. [The type tests](test/contract.ts) exercise the public declarations, including invalid programs that must keep failing compilation.

This alpha covers one locally authoritative scene per session. Scene transitions, multiplayer rollback, durable saves, ECS, physics, audio and additional renderers remain future work.
