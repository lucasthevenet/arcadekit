---
title: "Inspector and profiling"
topics: [devtools]
---

[Provide the inspector](/guides/inspector/) to your game and open the **Profile** tab. Click a bar in **Profile** to read that tick in **Nodes**, **World** or **Activity**. The same timeline moves every tab. On a narrow screen, open **Inspect** first.

| View | Measurements |
| --- | --- |
| **Ticks** | Mean, 95th percentile, peak and count over the host's tick budget. Below them, the page and each match list what they spent: one row per class of nodes, per physics server and per [ECS](/guides/ecs/) system, in the order they first ran, with the phase, how many ran and the elapsed time. What did not run is absent. |
| **Frames** | Browser display intervals, mean FPS, CPU draw time, steps, backlog and dropped steps. A frame can hold zero or several ticks. Idle redraws while paused are excluded. |
| **Memory** | Nodes, live entities, allocated entity slots, typed columns and presence maps, physics snapshot bytes, bodies and active contacts, summed over the page and its matches. JS heap use appears when available. |
| **Network** | UTF-8 bytes, packets and backpressure, plus the prediction lead and rollback totals the session's own timeline keeps. |

For a game with physics, set `collisions` on the panel. The overlay needs two things from the page: which canvas it draws over, and where a point in world space lands on it. This example uses 50 pixels per metre with positive Y pointing down. Supply your root view as `GameView` and its [table of keys](/guides/input/#say-which-keys-do-it) as `PadKeys`.

```ts
import { Effect } from "effect"
import { Input } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { DevTools } from "@arcadekit/devtools"

/** 50 pixels per metre, Y down, over the canvas the page already owns. */
const collisions: NonNullable<DevTools.Options["collisions"]> = {
  surface: () => {
    const canvas = document.querySelector("canvas")
    return canvas === null ? undefined : { canvas, size: [12, 9] as const }
  },
  project: ({ x, y }) => ({ x: x * 50, y: y * 50 })
}

export const debug = (element: HTMLElement) =>
  Browser.run(GameView, element).pipe(
    Effect.provide([
      Canvas.layer, Input.layer(PadKeys),
      DevTools.layer({ open: true, tab: "profile", maxTicks: 240, collisions })
    ]),
    Effect.scoped
  )
```

**Collisions** draws the debug lines of the solver over the tick the panel shows. For a 3D camera give `camera.worldToScreen` of `x`, `y` and `z`, which is `undefined` for a point behind it. The callback also receives `size`, `dimension` and `tick`. `Collisions.lines(session.state.game)` gives the same geometry for a renderer of your own, while the solver's scope is open. Geometry is asked for on demand, and only while the overlay is on.

## Profile without a browser

`Profiler.attach` takes either a `Session.Running` you step yourself or a handle from `Browser.attach`. It keeps bounded windows of ticks and display frames, `maxTicks` entries each, 300 by default. The **Profile** download and `yield* profile.snapshot` carry names, timings and counters. They hold no game state, input payloads or packet contents. To measure the [race](/guides/testing/), trigger a boost and step through the next twelve ticks.

```ts
import { Effect } from "effect"
import { Session } from "arcadekit"
import { Profiler } from "@arcadekit/devtools"

const measured = Effect.scoped(Effect.gen(function*() {
  const game = yield* Session.run(RaceGame, { props: { runId: "practice" } })
  const profile = yield* Profiler.attach(game, { maxTicks: 120 })
  game.press("0", Pad.Boost)
  for (let i = 0; i < 12; i++) yield* game.tick()
  return yield* profile.snapshot
}))

const report = await Effect.runPromise(measured)
console.log(report.summary, report.ticks.at(-1)?.nodes)
```

Several tools can watch one game, and the inspector is one of them. `Profiler.attach` on the page that the panel shows sees the same ticks as the `profile` of the `DevTools.DevTools` service. Tools that time the same ticks share the `now` of the one that came first. `Profiler.attach` fails with `Profiler.Unavailable` only when `maxTicks` is not a positive whole number. `yield* profile.clear` resets the window and the traffic counters it owns. `yield* profile.stop` and scope exit release it. Reports already taken stay as they are.

`Tick.ms` is what the host measured around the whole tick, its matches included. For a bare session it is the time from the first node that ran to the last, and `null` when nothing was measured. A tick excludes asynchronous effects, policies, rendering and any wait for confirmation. On a page, a rollback counts in the tick that rolled back. A bare session replaces the entry of the tick it reran. Browser draw times measure CPU work up to renderer submission. GPU completion, JavaScript object overhead and native solver allocations are outside these measurements. The memory graph adds the column and snapshot bytes of each tick on its own, so data shared between ticks is counted in each.

## Measure a transport

Wrap the link that the match speaks on, where the page opens it. A meter can aggregate several connections.

```ts
import { Effect, Layer } from "effect"
import { Session } from "arcadekit"
import { Profiler } from "@arcadekit/devtools"
import { Transport } from "arcadekit/transport"

const meter = Profiler.traffic()

/** The way to the server, with everything that travels on it counted. */
export const Metered = Layer.succeed(Session.Transport, {
  connect: room => Effect.map(Transport.connect("wss://example.com/" + room), link => meter.wrap(link))
})
```

Counters advance after a send or a receive that succeeded. Packet sizes exclude WebSocket and lower-level headers. `meter.reset()` starts the count again, and for a link of your own `meter.packet("sent", packet)` and `meter.packet("received", reply)` count at the boundary. Pass `network: meter.read` to `Profiler.attach` or to `DevTools.layer` to put those counters in the report; a callback of your own can add readings such as `rttMs` and `lostPackets`. Provide `heapUsed` for a platform without `performance.memory`, and `now` for a monotonic clock of your own in milliseconds. A sample that throws or returns a value that does not fit increments `summary.sampleErrors` and never interrupts the game. The [rollback bench](../../../../../../bench/rollback.ts) measures packet volume this way, around a session host.

Run `pnpm run test:profiling` for the desktop and touch Chromium checks. `pnpm run bench:profiling` compares the same ECS and Rapier games with profiling off and on, and verifies that both end on the same checkpoint.
