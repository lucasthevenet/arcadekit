/**
 * What the types of the inspector promise. Nothing here runs: the check is that it compiles, and that the lines
 * marked `@ts-expect-error` do not.
 */
import { Effect, Layer, type Scope } from "effect"
import type { Session } from "arcadekit"
import { Collisions, DevTools, Profiler } from "@arcadekit/devtools"
import { Browser } from "arcadekit/browser"
import type { Replay } from "arcadekit/replay"
import type { Transport } from "arcadekit/transport"
import { CouriersGame } from "../../arcadekit/test/fixtures/couriers/couriers.ts"

declare const host: Browser.Handle
declare const link: Transport.Connection
declare const tick: Profiler.Tick
declare const session: Session.Running
declare const element: Element
declare const page: Browser.Root
declare const debug: boolean
declare const inspector: DevTools.Service

const meter = Profiler.traffic()
const wrapped: Transport.Connection = meter.wrap(link)

// A session a test steps and a mounted page are both sources.
const watching: Effect.Effect<Profiler.Handle, Profiler.Unavailable, Scope.Scope> = Profiler.attach(session, {
  maxTicks: 32,
  network: meter.read
})
const over: Effect.Effect<Profiler.Handle, Profiler.Unavailable, Scope.Scope> = Profiler.attach(host)
const panel: Layer.Layer<DevTools.DevTools, DevTools.Unavailable> = DevTools.layer({
  tab: "profile",
  heapUsed: () => 42,
  collisions: {
    surface: () => undefined,
    project: ({ size, x, y, z }) => z < 0 ? undefined : { x: size[0] / 2 + x, y }
  }
})
// A page is inspected by the layer alone, and only a debug build has the error of the panel to handle.
const played = Browser.run(page, element)
const inspected: Effect.Effect<
  never, Effect.Error<typeof played> | DevTools.Unavailable, Scope.Scope
> = played.pipe(Effect.provide([debug ? DevTools.layer({ open: true }) : Layer.empty]))
// The panel is a service, and what it reads fails with one error.
const saved: Effect.Effect<string, DevTools.ReadFailed> = inspector.checkpoint
const recorded: Effect.Effect<Replay.Recording, DevTools.ReadFailed> = inspector.recording
const profiled: Effect.Effect<Profiler.Report, DevTools.ReadFailed> = inspector.profile
const logged: Effect.Effect<readonly DevTools.Log[]> = inspector.logs
const shown: readonly Effect.Effect<void>[] = [inspector.open, inspector.close]
// Both sources can join, and either leaves with its scope.
const joined: readonly Effect.Effect<void, never, Scope.Scope>[] = [inspector.watch(session), inspector.watch(host)]
const lines: readonly Collisions.Lines[] = Collisions.lines(session.state.game)

// @ts-expect-error The lines are those of a game, not of the whole commit that holds it.
Collisions.lines(session.state)
// @ts-expect-error A source is a running session or a mounted page, not a game that nobody runs.
Profiler.attach(CouriersGame)
// @ts-expect-error Timings are immutable.
tick.nodes[0]!.timings[0]!.ms = 0
// @ts-expect-error An entry is what was said, and nobody can say it otherwise later.
Effect.map(logged, ([first]) => { first!.level = "Info" })
// @ts-expect-error Counters are numeric samples.
Profiler.attach(session, { network: () => ({ sentBytes: "many" }) })
// @ts-expect-error The panel and the profile share one retention limit.
DevTools.layer({ profile: { maxTicks: 2 } })
// @ts-expect-error A collision overlay must say which canvas it draws over.
DevTools.layer({ collisions: { project: point => point } })
// @ts-expect-error The panel finds the games itself, so the layer takes no source.
DevTools.layer(host)
// @ts-expect-error A game that nobody runs cannot be watched.
inspector.watch(CouriersGame)

void [wrapped, watching, over, panel, inspected, saved, recorded, profiled, shown, joined, lines]
