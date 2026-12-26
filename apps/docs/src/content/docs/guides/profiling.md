---
title: "Inspector and profiling"
topics: [inspector]
---

[Mount the inspector](/guides/inspector/) on your game and open the **Profile** tab. Click a bar in **Profile** to read that tick in **Nodes**, **World** or **Activity**. The same timeline moves every tab. On a narrow screen, open **Inspect** first.

| View | Measurements |
| --- | --- |
| **Ticks** | Mean, 95th percentile, peak and count over the host's tick budget. Below them, the page and each match list what they spent: one row per class of nodes, per physics server and per [ECS](/guides/ecs/) system, in the order they first ran, with the phase, how many ran and the elapsed time. What did not run is absent. |
| **Frames** | Browser display intervals, mean FPS, CPU draw time, steps, backlog and dropped steps. A frame can hold zero or several ticks. Idle redraws while paused are excluded. |
| **Memory** | Nodes, live entities, allocated entity slots, typed columns and presence maps, Rapier snapshot bytes, bodies and active contacts, summed over the page and its matches. JS heap use appears when available. |
| **Network** | UTF-8 bytes, packets and backpressure, plus the prediction lead and rollback totals the session's own timeline keeps. |

For a Rapier game, set `collisions` on the panel. The overlay needs two things from the page: which canvas it draws over, and where a point in world space lands on it. This example uses 50 pixels per metre with positive Y pointing down. Supply your root view as `GameView` and its input group as `Pad`.

```ts
import { Effect } from "effect"
import { Browser } from "arcadekit/browser"
import { Inspector } from "arcadekit/inspector"

/** 50 pixels per metre, Y down, over the canvas the page already owns. */
const collisions: NonNullable<Inspector.Options["collisions"]> = {
  surface: () => {
    const canvas = document.querySelector("canvas")
    return canvas === null ? undefined : { canvas, size: [12, 9] as const }
  },
  project: ({ x, y }) => ({ x: x * 50, y: y * 50 })
}

export const debug = (element: HTMLElement) =>
  Effect.scoped(Effect.gen(function*() {
    const handle = yield* Browser.attach(GameView, element, { actions: [Pad] })
    yield* Inspector.mount(handle, { open: true, tab: "profile", maxTicks: 240, collisions })
    yield* Browser.drive(handle, element)
  }))
```

**Collisions** draws Rapier's debug lines over the tick the panel shows. For a 3D camera read `x`, `y` and `z` in `project` and return `undefined` for a point behind the camera. The callback also receives `size`, `dimension` and `tick`. `Collisions.lines(session.state.game)` gives the same geometry for a renderer of your own, while the solver's scope is open. Geometry is asked for on demand, and only while the overlay is on.

## Profile without a browser

`Profiler.attach` takes either a `Session.Running` you step yourself or a handle from `Browser.attach`. It keeps bounded windows of ticks and display frames, `maxTicks` entries each, 300 by default. The **Profile** download and `yield* profile.snapshot` carry names, timings and counters. They hold no game state, input payloads or packet contents. To measure the [race](/guides/testing/), trigger a boost and step through the next twelve ticks.

```ts
import { Effect } from "effect"
import { Session } from "arcadekit"
import { Profiler } from "arcadekit/inspector"

const measured = Effect.scoped(Effect.gen(function*() {
  const game = yield* Session.run(Session.local(RaceGame, { props: { runId: "practice" } }))
  const profile = yield* Profiler.attach(game, { maxTicks: 120 })
  game.press("0", Pad.Boost)
  for (let i = 0; i < 12; i++) yield* game.tick()
  return yield* profile.snapshot
}))

const report = await Effect.runPromise(measured)
console.log(report.summary, report.ticks.at(-1)?.nodes)
```

One tool watches a game at a time, and `Inspector.mount` is one: a `Profiler.attach` beside a mounted panel fails with `Profiler.Unavailable`, and the panel's own `profile` returns the same report. `yield* profile.clear` resets the window and the traffic counters it owns. `yield* profile.stop` and scope exit release it. Reports already taken stay as they are.

`Tick.ms` is what the host measured around the whole tick, its matches included. For a bare session it is the time from the first node that ran to the last, and `null` when nothing was measured. A tick excludes asynchronous effects, policies, rendering and any wait for confirmation. On a page, a rollback counts in the tick that rolled back. A bare session replaces the entry of the tick it reran. Browser draw times measure CPU work up to renderer submission. GPU completion, JavaScript object overhead and native solver allocations are outside these measurements. The memory graph adds the column and snapshot bytes of each tick on its own, so data shared between ticks is counted in each.

## Measure a transport

Wrap the link the session actually speaks on, at the boundary where the room hands it over. A meter can aggregate several connections.

```ts
import { Effect, Layer } from "effect"
import { Session } from "arcadekit"
import { Profiler } from "arcadekit/inspector"

const meter = Profiler.traffic()

/** The same room, with every link it hands over counted. */
export const metered = (room: Layer.Layer<Session.Transport>) =>
  Layer.provide(
    Layer.effect(Session.Transport)(Session.Transport.use(transport =>
      Effect.succeed(Session.Transport.of({
        join: (name, options) =>
          Effect.map(transport.join(name, options), joined => ({
            ...joined,
            connection: meter.wrap(joined.connection)
          }))
      }))
    )),
    room
  )
```

Counters advance after a send or a receive that succeeded. Packet sizes exclude WebSocket and lower-level headers. `meter.reset()` starts the count again, and for a link of your own `meter.packet("sent", packet)` and `meter.packet("received", reply)` count at the boundary. Pass `network: meter.read` to `Profiler.attach` or to `Inspector.mount` to put those counters in the report; a callback of your own can add readings such as `rttMs` and `lostPackets`. Provide `heapUsed` for a platform without `performance.memory`, and `now` for a monotonic clock of your own in milliseconds. A sample that throws or returns a value that does not fit increments `summary.sampleErrors` and never interrupts the game. The [rollback bench](../../../../../../bench/rollback.ts) measures packet volume this way, around a session host.

Run `pnpm run test:profiling` for the desktop and touch Chromium checks. `pnpm run bench:profiling` compares the same ECS and Rapier games with profiling off and on, and verifies that both end on the same checkpoint.
