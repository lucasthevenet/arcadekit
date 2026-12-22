---
title: "Advanced testing"
topics: [testing]
---

These helpers use the production scene, input and transport code, in Node and in a browser. The [Echo Pass example](../../../../../../examples/testing/testing.ts) combines them in one offline test.

## Generate and replay play

`SceneProperty.check` plays a simulation with generated input. Each member of the roster holds controls at values their devices can produce and submits player messages. Both come from the contracts, so a case never does something a player could not do. The `invariants` a contract declares hold on every tick. Add an `invariant` to compare a commit with the one before it. Return `false` or throw to report a violation.

```ts
import { Effect } from "effect"
import { SceneProperty } from "arcadekit/testing"
import { Race, RaceLogic } from "./examples/race/race.ts"

const check = SceneProperty.check(RaceLogic, {
  props: { runId: "final" },
  seed: "race-21", runs: 100, minTicks: 1, maxTicks: 110,
  checkpointEvery: 20,
  invariant: (now, before) => now.model(Race)!.distance >= before.model(Race)!.distance
})
await Effect.runPromise(check)
```

The default is 1 to 60 ticks, two members, and up to two messages from each member per tick. Set equal bounds for a fixed duration. `seed` controls generation and shrinking. `simulationSeed` fixes the game's own seed. Otherwise each case has one of its own. `checkpointEvery` saves and restores along the way and compares what follows with uninterrupted play.

- Input is generated for the root scene. Pass `scenes: [Race, Boat]` to include the controls and messages of its descendants. A message to a scene that is not there at that tick does nothing.
- Pass `post` to generate your own messages, or `turn` when controls and messages depend on each other. A message that only a timer or the authority may send is never generated.
- A failed check returns `SceneProperty.Failure` through the Effect error channel. When `error.result._tag` is `"Falsified"`, inspect `initialInput`, `shrunkInput`, `shrinks` and `replay`. The error message names the failing tick. Pass the token as `replay` with the same options to repeat the search. To keep a regression test after fixing the bug, run the concrete `shrunkInput` with `SceneProperty.run(logic, scenario, options)`. Shrinking is bounded and may find a local minimum.
- For a property that needs services, pass `SceneProperty.scenarios(logic, options)` to `Arbitrary.checkEffect` from `effect`. Create mutable fixtures inside each evaluation, because shrinking evaluates many. [The property tests](../../../../../../test/scene-property.test.ts) cover custom messages, shrinking, replay and checkpoint divergence.

## Drive virtual devices

`TestDevices.seats` turns device changes into the frames a session receives. Give it the action groups of the game. Schedule a change for a tick, counted from one, or make it now for the next sample.

```ts
import { Actions } from "arcadekit"
import { TestDevices } from "arcadekit/testing"

const Dash = Actions.actions("dash", {
  move: Actions.axis([Actions.keys("KeyA", "KeyD"), Actions.padAxis("LeftX")]),
  jump: Actions.button([Actions.key("Space")])
})
const seats = TestDevices.seats({ actions: [Dash] })
seats.at(1, d => d.key("KeyD", true).tap("Space"))
  .at(3, d => d.key("KeyD", false).axis(0, "LeftX", -0.5))
const moves = seats.advance(3).map(([frame]) => Actions.read(frame!, Dash.move)) // [1, 1, -0.5]
```

`sample()` advances one tick and returns one frame per seat. Pass `count: 2` for two seats and `bindings` to replace the defaults of a seat. `pointer`, `touch` and `wheel` use the production coordinates. Set one gamepad axis or button by name or index, replace a whole pad with `pad(slot, state)`, or unplug it with `pad(slot, null)`. `blur()` releases everything. [The action tests](../../../../../../test/actions.test.ts) cover short taps, repeats, rebinding and quantized axes.

To press the keys of a game mounted in a page, provide `TestDevices.layer` around `Screen.run` or `Screen.attach` and use `yield* TestDevices.tap("Space")`. Without a page, `Story.run` has [its own `tap`](/guides/testing/#test-the-whole-application).

## Simulate a connection

```ts
import { Effect } from "effect"
import { TestNetwork } from "arcadekit/testing"

const packets = await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const link = yield* TestNetwork.pair({
    seed: 21, latency: 3, downstream: { jitter: 2, loss: 0.1, duplicate: 0.05, reorder: true }
  })
  yield* link.client.send("ready")
  link.advance(3)
  return yield* link.server.drain
})))
```

Both endpoints implement `Transport.Connection`. `advance(n)` advances only the link clock. Zero-delay packets arrive on send. Use `receive` for a waiting reader or `drain` for all packets currently available. Advance the link before blocking on a delayed packet, or put the reader in a separate fiber. Use Effect's `TestClock` separately to drive timed services.

| Setting | Behavior |
| --- | --- |
| `latency`, `jitter` | One-way delay in whole ticks plus a uniform integer from −jitter to +jitter, floored at zero |
| `loss`, `duplicate` | Probabilities from zero to one, applied in that order |
| `reorder` | Allow a later packet with a shorter delay to arrive first |
| `upstream`, `downstream` | Override defaults for client-to-server or server-to-client traffic. Each direction has its own random stream. |
| `capacity`, `maxPacketBytes`, `maxQueuedBytes` | Bound packets and UTF-8 bytes, including in-flight and unread copies. Overflow closes both endpoints. |

The default link is immediate, reliable and ordered. Enable faults to test protocols that handle them. `link.partition(true)` discards packets in transit and new traffic until `link.partition(false)`. Already delivered packets remain readable. Inspect `link.upstream` and `link.downstream` for delivery, loss and queue counts. [Network tests](../../../../../../test/test-network.test.ts) exercise an authority and replica through a scoped link and a 600-tick run with faults.

Call `link.shape(settings)` to change the faults partway through a test. It takes the fault settings, `upstream` and `downstream` that `pair` takes, and applies them to new traffic in both directions. Settings that you omit return to their defaults. Packets already in flight keep their delivery tick. Invalid settings throw a `RangeError` before either direction changes.

```ts
import { Effect } from "effect"
import { TestNetwork } from "arcadekit/testing"

const arrivals = await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const link = yield* TestNetwork.pair({ latency: 2 })
  yield* link.client.send("before")
  link.shape({ latency: 6 })
  yield* link.client.send("after")
  link.advance(2)
  const early = yield* link.server.drain // ["before"]
  link.advance(4)
  return [early, yield* link.server.drain] // [["before"], ["after"]]
})))
```

[The session tests](../../../../../../test/scene-multiplayer.test.ts) run two peers over such a link.

## Check resource lifetimes

`Leaks.check` opens a child scope and checks resources **after** finalizers finish, including on failure or interruption. It preserves the original failure alongside any `ResourceLeak`. Pass named Effect counters to check for growth relative to a baseline outside the child scope.

```ts
import { Effect } from "effect"
import { Leaks, TestNetwork } from "arcadekit/testing"

const sockets = new Set<unknown>()
await Effect.runPromise(Leaks.check(t => Effect.gen(function*() {
  const link = yield* TestNetwork.pair()
  t.track("connection", () => !link.closed)
  t.fiber("reader", yield* Effect.forkScoped(link.server.receive))
  yield* t.acquireRelease("client", Effect.sync(() => {
    sockets.add(link.client)
    return link.client
  }), client => Effect.sync(() => sockets.delete(client)))
}), { sockets: Effect.sync(() => sockets.size) }))
```

`track(label)` returns an idempotent callback to call on actual disposal. You can also pass a predicate that reports whether a handle is still live. `fiber` observes completion without taking ownership. `acquireRelease` tracks successful acquisition until its release effect succeeds. The checker observes registered resources and counter growth. For shared caches count active leases or voices, since idle entries may stay resident. See [resource tests](../../../../../../test/leaks.test.ts) for an escaped asset lease, a failed finalizer and interrupted work.

Run `pnpm run test:testing` to reproduce a Chromium failure in Node. `pnpm run bench:testing` measures generated races and simulated flights with cleanup checks.
