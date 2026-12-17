---
title: "Inspector and profiling"
topics: [inspector]
---

Run `pnpm run example:profiling` and open `dist/profiling.html`. Click a bar in **Profile** to inspect that tick in **World**, **Scenes** or **Activity**. The same slider moves all four panels. On a narrow screen, open **Inspect** first.

| View | Measurements |
| --- | --- |
| **Ticks** | Mean, 95th percentile, peak and count over the fixed tick budget. Each scene lists systems in execution order with their phase, start offset and elapsed time. Skipped systems are absent. |
| **Frames** | Browser display intervals, mean FPS, CPU draw time, steps, backlog and dropped steps. Frames can contain zero or several ticks. Idle redraws while paused are excluded. |
| **Memory** | Live entities, allocated entity slots, typed columns and presence maps, Rapier snapshot bytes, bodies and active contacts. JS heap use appears when available. |
| **Network** | UTF-8 bytes, packets and backpressure, plus prediction lead and rollback totals on multiplayer sessions. Dedicated hosts also report connections and queued packets. |

For a Rapier game, set `collisions` on the browser inspector. The projection converts each solver endpoint to logical canvas coordinates. This example uses 50 pixels per metre with positive Y pointing down.

```ts
import { Inspector } from "arcadekit/inspector"

const inspector = yield* Inspector.mount(game, {
  open: true, tab: "profile", maxTicks: 240,
  collisions: {
    project: ({ x, y }) => ({ x: x * 50, y: y * 50 })
  }
})
const report = yield* inspector.profile
```

**Collisions** draws Rapier's debug lines over the selected state. For a 3D camera use `x`, `y` and `z` in `project` and return `undefined` for points behind the camera. The callback also receives `size`, `scene`, `instance`, `dimension` and `tick`. Use `Collisions.lines(scene, state)` for a custom renderer while the solver scope is open. Geometry is requested on demand.

## Profile without a browser

`Profiler.attach` accepts an open game, composition, multiplayer session, dedicated server or browser host. The recorder keeps independent bounded windows for committed ticks and display frames. Each defaults to 300 entries. The **Profile** download and `snapshot` contain names, timings and counters. They omit game state, input payloads and packet contents.

```ts
import { Effect } from "effect"
import { Simulation, Session } from "arcadekit"
import { Profiler } from "arcadekit/inspector"
import { Couriers, Dispatch } from "./examples/couriers.ts"

const report = await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const session = yield* Session.open(Simulation.fromScene(Couriers), {})
  const profiler = yield* Profiler.attach(session, { maxTicks: 120 })
  yield* session.send(new Dispatch({ parcel: "local", speed: 1 }))
  for (let i = 0; i < 12; i++) yield* session.step()
  return yield* profiler.snapshot
})))
console.log(report.summary, report.ticks.at(-1)?.scenes)
```

Only one profiler can own a session. `Inspector.mount` starts one by default. Set `profile: false` to skip timing or to use a separate recorder. `yield* profiler.clear` resets its window and internal traffic counters. `yield* profiler.stop` and scope exit release the recorder. Existing reports stay immutable.

Simulation time sums synchronous scene steps. A tick excludes asynchronous policies, rendering and time spent waiting for confirmation. Multiplayer retains the final simulation of each confirmed frame. Predictions made before attachment have `ms: null`. Browser draw times measure CPU work through renderer submission. GPU completion time, JavaScript object overhead and native solver allocations are outside these measurements. The memory graph adds column and snapshot bytes for each tick individually. Shared data can be present in several ticks.

## Measure a transport

`ServerHost` counts traffic automatically. On a client, wrap the `Transport.Connection` that the game actually uses before you pass it to `ClientHost`. A meter can aggregate several connections.

```ts
const traffic = Profiler.traffic()
const client = yield* ClientHost.join(Race.definition, {
  ...assignment,
  connect: Effect.map(assignment.connect, connection => traffic.wrap(connection))
})
const profiler = yield* Profiler.attach(client, { network: traffic.read })
const counters = (yield* profiler.snapshot).network
```

Counters advance after a successful send or receive. Packet sizes exclude WebSocket and lower-level headers. Call `traffic.reset()` to reset an external meter. For a custom link, call `traffic.packet("sent", packet)` and `traffic.packet("received", reply)` at the transport boundary. The [rollback lab](../../../../../../examples/rollback.ts) measures round-trip time and queue length this way.

For a mounted inspector, use `profile: { network: traffic.read }`. A custom `network` callback can supply additional readings such as `rttMs` and `lostPackets`. Provide `heapUsed` for platforms without `performance.memory` and `now` for a custom monotonic clock in milliseconds. Invalid samples increment `summary.sampleErrors`.

Run `pnpm run test:profiling` for desktop and touch Chromium checks. `pnpm run bench:profiling` compares the same ECS and Rapier games with profiling disabled and enabled and verifies matching final checkpoints.
