---
title: "Advanced testing"
topics: [testing]
---

Run generated play against your game, simulate devices and network conditions, and check that your game releases its resources. These helpers work in Node and in a browser.

## Generate and replay play

`Property.check` plays a game with generated input. Each player holds controls at values their devices can produce and sends messages with data that fits. They come from the `input` and the `accepts` of the game, so a case never does something a player could not do. Pass an `invariant` to compare every tick with the one before it. Return `false` or throw to report a violation. For the [race](/guides/testing/), check that the distance never gets smaller.

```ts
import { Effect } from "effect"
import { Property } from "arcadekit/testing"

const check = Property.check(RaceGame, {
  props: { runId: "final" },
  seed: "race-21", runs: 100, minTicks: 1, maxTicks: 110,
  checkpointEvery: 20,
  invariant: (now, before) => now.read(race => race.distance) >= before.read(race => race.distance)
})
await Effect.runPromise(check)
```

`now.read` asks the root node, `now.emitted` lists what the game announced in that tick, and `now.tick` is its number.

The default is 1 to 60 ticks, two players, and up to two messages from each player per tick. Set equal bounds for a fixed duration. `seed` controls generation and shrinking. `simulationSeed` fixes the game's own seed. Otherwise each case has one of its own. `checkpointEvery` saves and restores along the way and compares what follows with uninterrupted play. It finds a node that keeps something outside of `Node.state`.

- Pass `message` to generate messages of your own, or `turn` when controls and messages depend on each other. `maxMessages` is the most a player sends in a tick. A `Message.authority` is never generated, because no player sends one.
- A failed check returns `Property.Failure` through the Effect error channel. When `error.result._tag` is `"Falsified"`, inspect `initialInput`, `shrunkInput`, `shrinks` and `replay`. The error message names the failing tick. Pass the token as `replay` with the same options to repeat the search. To keep a regression test after fixing the bug, run the concrete `shrunkInput` with `Property.run(game, scenario, options)`. Shrinking is bounded and may find a local minimum.
- For a property that needs services, pass `Property.scenarios(game, options)` to `Arbitrary.checkEffect` from `effect`. Create fresh mutable state for each evaluation so that shrinking a failure starts from the same conditions.

## Drive virtual devices

`TestDevices.seats` turns device changes into the frames a session receives. Give it the action groups of the game. Schedule a change for a tick, counted from one, or make it now for the next sample.

```ts
import { Input } from "arcadekit"
import { TestDevices } from "arcadekit/testing"

const Runner = Input.actions("Runner", {
  Move: Input.axis([Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX")]),
  Jump: Input.button([Input.key("Space")])
})
const seats = TestDevices.seats({ actions: [Runner] })
seats.at(1, d => d.key("KeyD", true).tap("Space"))
  .at(3, d => d.key("KeyD", false).axis(0, "LeftX", -0.5))
const moves = seats.advance(3).map(([frame]) => frame!.actions[Runner.Move.id]) // [1, 1, -0.5]
```

A frame leaves out an action that is neutral. An axis is a number, and a button is `{ held, pressed }`.

`sample()` advances one tick and returns one frame per seat. Pass `count: 2` for two seats and `bindings` to replace the defaults of a seat. `pointer`, `touch` and `wheel` use the production coordinates. Set one gamepad axis or button by name or index, replace a whole pad with `pad(slot, state)`, or unplug it with `pad(slot, null)`. `blur()` releases everything.

To press the keys of a game mounted in a page, provide `TestDevices.layer` around `Browser.run` or `Browser.attach` and use `yield* TestDevices.tap("Space")`. Without a page, `Story.run` has [its own `tap`](/guides/testing/#test-a-whole-page).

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

The default link is immediate, reliable and ordered. Enable faults to test protocols that handle them. `link.partition(true)` discards packets in transit and new traffic until `link.partition(false)`. Already delivered packets remain readable. Inspect `link.upstream` and `link.downstream` for delivery, loss and queue counts.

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

`track(label)` returns an idempotent callback to call on actual disposal. You can also pass a predicate that reports whether a handle is still live. `fiber` observes completion without taking ownership. `acquireRelease` tracks successful acquisition until its release effect succeeds. The checker observes registered resources and counter growth. For shared caches count active leases or voices, since idle entries may stay resident.

Run `pnpm run test:testing` to reproduce a Chromium failure in Node. `pnpm run bench:testing` measures generated races and simulated flights with cleanup checks.
