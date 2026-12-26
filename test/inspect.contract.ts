/**
 * What the types of the inspector promise. Nothing here runs: the check is that it compiles, and that the lines
 * marked `@ts-expect-error` do not.
 */
import type { Effect, Scope } from "effect"
import type { Session } from "arcadekit"
import { Collisions, Inspector, Profiler } from "arcadekit/inspector"
import type { Browser } from "arcadekit/browser"
import type { Transport } from "arcadekit/transport"
import { CouriersGame } from "./fixtures/couriers/couriers.ts"

declare const host: Browser.Handle
declare const link: Transport.Connection
declare const tick: Profiler.Tick
declare const session: Session.Running

const meter = Profiler.traffic()
const wrapped: Transport.Connection = meter.wrap(link)

// A session a test steps and a mounted page are both sources.
const watching: Effect.Effect<Profiler.Handle, Profiler.Unavailable, Scope.Scope> = Profiler.attach(session, {
  maxTicks: 32,
  network: meter.read
})
const over: Effect.Effect<Profiler.Handle, Profiler.Unavailable, Scope.Scope> = Profiler.attach(host)
const panel: Effect.Effect<Inspector.Handle, Inspector.Unavailable, Scope.Scope> = Inspector.mount(host, {
  tab: "profile",
  heapUsed: () => 42,
  collisions: {
    surface: () => undefined,
    project: ({ size, x, y, z }) => z < 0 ? undefined : { x: size[0] / 2 + x, y }
  }
})
const lines: readonly Collisions.Lines[] = Collisions.lines(session.state.game)

// @ts-expect-error The lines are those of a game, not of the whole commit that holds it.
Collisions.lines(session.state)
// @ts-expect-error A source is a running session or a mounted page, not a game that nobody runs.
Profiler.attach(CouriersGame)
// @ts-expect-error Timings are immutable.
tick.nodes[0]!.timings[0]!.ms = 0
// @ts-expect-error Counters are numeric samples.
Profiler.attach(session, { network: () => ({ sentBytes: "many" }) })
// @ts-expect-error The panel and the profile share one retention limit.
Inspector.mount(host, { profile: { maxTicks: 2 } })
// @ts-expect-error A collision overlay must say which canvas it draws over.
Inspector.mount(host, { collisions: { project: point => point } })

void [wrapped, watching, over, panel, lines]
