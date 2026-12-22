/**
 * What the kernel inspector's types promise. Nothing here runs: the check is that it compiles, and that the lines
 * marked `@ts-expect-error` do not.
 */
import type { Effect, Scope } from "effect"
import type { Session } from "arcadekit"
import { Colliders, Inspect, Profile } from "arcadekit/inspector"
import type { Screen } from "arcadekit/browser"
import type { Transport } from "arcadekit/transport"
import { Couriers } from "../examples/couriers/couriers.ts"

declare const host: Screen.Handle
declare const link: Transport.Connection
declare const tick: Profile.Tick
declare const session: Session.Running

const meter = Profile.traffic()
const wrapped: Transport.Connection = meter.wrap(link)

// A session a test steps and a mounted page are both sources.
const watching: Effect.Effect<Profile.Handle, Profile.Unavailable, Scope.Scope> = Profile.attach(session, {
  maxTicks: 32,
  network: meter.read
})
const over: Effect.Effect<Profile.Handle, Profile.Unavailable, Scope.Scope> = Profile.attach(host)
const panel: Effect.Effect<Inspect.Handle, Inspect.Unavailable, Scope.Scope> = Inspect.mount(host, {
  tab: "profile",
  heapUsed: () => 42,
  collisions: {
    surface: () => undefined,
    project: ({ size, x, y, z }) => z < 0 ? undefined : { x: size[0] / 2 + x, y }
  }
})
const lines: readonly Colliders.Lines[] = Colliders.lines(Couriers, session.world(Couriers))

// @ts-expect-error A model is not a world view.
Colliders.lines(Couriers, session.state)
// @ts-expect-error A source is a running session or a mounted host, not a contract.
Profile.attach(Couriers)
// @ts-expect-error Timings are immutable.
tick.nodes[0]!.systems[0]!.ms = 0
// @ts-expect-error Counters are numeric samples.
Profile.attach(session, { network: () => ({ sentBytes: "many" }) })
// @ts-expect-error The panel and the profile share one retention limit.
Inspect.mount(host, { profile: { maxTicks: 2 } })
// @ts-expect-error A collision overlay must say which canvas it draws over.
Inspect.mount(host, { collisions: { project: point => point } })

void [wrapped, watching, over, panel, lines]
