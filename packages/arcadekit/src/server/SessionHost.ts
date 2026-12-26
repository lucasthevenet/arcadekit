/**
 * Serve and join a session over a transport: frames in, confirmed commits out.
 *
 * Rooms authenticate a connection before it gets here, and a worker hands its `MessagePort` over as a
 * `Transport.Connection`, so a server, a room and a worker share this one path. `Room` does the same for people who come
 * and go, and greets each machine by itself.
 */
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import type { TickFailed } from "../internal/errors.js"
import type { Game, ServicesOf, Shape } from "../internal/kernel/game.js"
import type { Child } from "../internal/kernel/session.js"
import type { Transport as Rooms } from "../Session.js"
import type * as Tick from "../Tick.js"
import type * as Transport from "../transport/Transport.js"
import { authority, type Host, type Options, paced } from "./authority.js"

export { sessionProtocol, type Wire } from "../internal/kernel/wire.js"
export {
  type AdmitOptions, type Host, type LinkOptions, type Member, type Options, type Peer, type Seat, SeatRejected
} from "./authority.js"
export { type Client, join, type JoinOptions } from "./client.js"

/**
 * Host a session. The caller owns the clock and calls `advance` once per tick.
 *
 * @category Sessions
 * @since 1.0.0-alpha.3
 */
export function host<E = never, R = never, S extends Shape = Shape, R2 = never>(
  child: Child<S, R2>, options: Options<E, R, Game<S, R2>>
): Effect.Effect<Host<E, R, S>, never, Exclude<ServicesOf<Game<S, R2>>, Rooms> | Scope.Scope> {
  return Effect.map(authority<E, R, S, R2>(child, options), ({ host }) => host)
}

/**
 * Advance a host at its own rate until the scope closes, which is the clock a standalone server runs on. A tick the
 * machine is late for is dropped rather than caught up, so a match never runs faster than its rate.
 *
 * It returns only by failing, when the match ends. A server usually forks it, so it logs why before it does.
 *
 * @category Sessions
 * @since 1.0.0-alpha.3
 */
export function pace<E = never, R = never>(
  host: Host<E, R>, options: Tick.Options = {}
): Effect.Effect<never, Transport.Failure | TickFailed | E, R> {
  return paced({ rate: host.rate, advance: Effect.suspend(() => host.advance()), room: host.session.plan.room ?? "" }, options)
}
