---
title: "Advanced testing"
topics: [testing]
---

`arcadekit/testing` uses the production scene, input and transport APIs. The [Echo Pass example](../../../../../../examples/testing/testing.ts) combines all four helpers in an offline test. The same checks run in Node and a browser.

## Generate and replay scene inputs

`Property.check` starts each case from a fresh initial state. It derives messages from the scene's Effect schemas, generates buttons and signed axes, and submits an ordered batch each tick. The scene's built-in invariants run at initialization and on every tick. Add a synchronous `invariant` to check the resulting frame against its previous state. Return `false` or throw to report a violation.

```ts
import { Effect } from "effect"
import { Property } from "arcadekit/testing"
import { Race } from "./examples/race/race.ts"

const check = Property.check(Race, { runId: "final" }, {
  seed: "race-21", runs: 100, minTicks: 1, maxTicks: 110,
  checkpointEvery: 20,
  invariant: (frame, previous) => frame.state.model.distance >= previous.model.distance
})
await Effect.runPromise(check)
```

The default range is 1–60 ticks with up to two messages per tick. Set equal bounds for a fixed duration. `seed` controls Effect's generation and shrinking. `gameSeed` fixes the scene's random seed across cases. Otherwise each case includes its own generated seed. Supply `prepared` when the scene requires it. `checkpointEvery` optionally checks the encoded state after each restore and compares subsequent state, events, scheduled outcomes and receipts against uninterrupted play.

- Use `Property.batch(scene, { message, input, maxMessages })` to customize generation. Pass the result as `batch` to `Property.check` or `Property.scenarios`. For example, provide an `Arbitrary` of player messages to exclude private timer messages. For correlated inputs and messages, provide your own `Arbitrary<Scene.Batch<D>>`. The default axis generator samples hundredths from −1 through 1.
- A failed check returns `Property.Failure` through the Effect error channel. For `error.result._tag === "Falsified"`, inspect `initialInput`, `shrunkInput`, `shrinks` and `replay`. The error message includes the failing tick. Pass the token as `replay` with the same generator and invariant to repeat the search path. To keep a regression test after fixing the bug, run the concrete `shrunkInput` with `Property.run(scene, props, scenario, options)`. A replay token can report `ReplayMismatch` once the property passes. Shrinking is bounded and may find a local minimum.
- For asynchronous or service-dependent properties, pass `Property.scenarios(scene, options)` to `Arbitrary.checkEffect` from `effect/Arbitrary`. Create mutable fixtures inside each evaluation, including during shrinking. [Property tests](../../../../../../test/property.test.ts) cover custom messages, shrinking, replay, prepared data and checkpoint divergence.

## Drive virtual devices

`TestDevices.make` accepts the same layout, profile list and command capacity as `Input.controllers`. Schedule device changes at absolute ticks starting at one, or apply them immediately before the next sample.

```ts
import { Input } from "arcadekit"
import { TestDevices } from "arcadekit/testing"

const layout = Input.layout({ move: Input.axis() })
const rig = TestDevices.make(layout, [Input.profile(layout, { name: "Default",
  bindings: { move: Input.strongest(Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX")) },
  onPress: { Space: "dash" }
})])
rig.at(1, d => d.key("KeyD", true).tap("Space"))
   .at(3, d => d.key("KeyD", false).axis(0, "LeftX", -0.5))
const frames = rig.advance(3)
```

For multiple seats, pass `{ players: 2 }` and call `frames()` once per tick. For a single seat, `sample()` advances one tick and returns `{ input, commands }`. Equal-tick callbacks run in insertion order. `pointer`, `touch` and `wheel` use the production coordinate conventions. Set individual gamepad axes or buttons by name or index, replace a full snapshot with `pad(slot, state)`, or unplug it with `pad(slot, null)`. `blur()` cancels held inputs and pending commands. [Device tests](../../../../../../test/devices.test.ts) cover focus changes, short taps, multiple touch contacts and controller disconnection.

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

The [client host tests](../../../../../../test/client-host.test.ts) raise the latency in the middle of a match and check that the prediction lead follows it up and back down.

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
