import type { Effect, Scope } from "effect"
import { type Session } from "arcadekit"
import { Collisions, Inspector, Profiler } from "arcadekit/inspector"
import type { Transport } from "arcadekit/transport"
import { Couriers } from "../examples/couriers/couriers.ts"
import { Rink } from "../examples/rink/rink.ts"

declare const session: Session.Session<typeof Couriers.spec>
declare const link: Transport.Connection
declare const tick: Profiler.Tick
const meter = Profiler.traffic()
const wrapped: Transport.Connection = meter.wrap(link)
const profile: Effect.Effect<Profiler.Handle, Profiler.Unavailable, Scope.Scope> =
  Profiler.attach(session, { maxTicks: 32, network: meter.read })
const inspector: Effect.Effect<Inspector.Handle, Inspector.Unavailable, Scope.Scope> = Inspector.mount(session, {
  tab: "profile", profile: { heapUsed: () => 42 },
  collisions: { project: ({ x, y, z, size }) => z < 0 ? undefined : { x: size[0] / 2 + x, y } }
})
const lines: readonly Collisions.Lines[] = Collisions.lines(Couriers, Couriers.initial({}))
// @ts-expect-error State from a different world cannot supply collider geometry.
Collisions.lines(Couriers, Rink.initial({}))
// @ts-expect-error A trace is a scoped running session.
Profiler.attach(Couriers)
// @ts-expect-error Timings are immutable.
tick.scenes[0]!.systems[0]!.ms = 0
// @ts-expect-error Counters are numeric samples.
Profiler.attach(session, { network: () => ({ sentBytes: "many" }) })
// @ts-expect-error Inspector and profiler share one retention limit.
Inspector.mount(session, { profile: { maxTicks: 2 } })
void [wrapped, profile, inspector, lines]
