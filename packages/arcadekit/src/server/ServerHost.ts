import * as Data from "effect/Data"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import * as Queue from "effect/Queue"
import type * as Scope from "effect/Scope"
import * as Session from "../Session.js"
import type * as Input from "../Input.js"
import type * as Scene from "../Scene.js"
import type * as Tick from "../Tick.js"
import { HostRoster } from "../internal/roster.js"
import { directory, lookup, type Seats, type Reservation, PlayerUnavailable, type ClaimOptions, type ClaimRejected, type Member } from "./membership.js"
import { drive } from "../internal/drive.js"
import { capacity } from "../internal/runtime.js"
import { Trace } from "../internal/trace.js"
import * as Multiplayer from "../multiplayer/Multiplayer.js"
import { Failure as ReplicationFailure, type Plan, type ProjectionPlan, type Publisher } from "../replication/model.js"
import * as Transport from "../transport/Transport.js"

export { PlayerUnavailable, ClaimRejected, type ClaimOptions, type Member } from "./membership.js"

export interface Options<D extends Scene.Spec = Scene.Spec, P extends string = string> extends Multiplayer.HostOptions {
  /** Replace checkpoint and input broadcasts with per-connection views of confirmed state. */
  readonly replication?: Plan<Scene.State<D>, P> | ProjectionPlan<D>
  /** Hold this many ticks open for late input. Must be below maxPrediction. */
  readonly confirmationDelay?: number
  /** Queued frames per connection in the default mode. Replicated views always coalesce. */
  readonly sendCapacity?: number
  /** Per player per simulation step, including duplicates and stale packets. */
  readonly inputBudget?: number
  /** Read-only connections. Zero disables spectating. Defaults to 8. */
  readonly maxSpectators?: number
}

export class SpectatorRejected extends Data.TaggedError("SpectatorRejected")<{
  readonly reason: "full" | "input"
}> {}

export type PeerError = PlayerUnavailable | SpectatorRejected | Transport.Failure | Multiplayer.InputError | ReplicationFailure
export type AdvanceError = Multiplayer.StepError | Multiplayer.ConfirmError
export interface Stats<P extends string> {
  readonly peers: readonly {
    readonly player: P
    readonly queued: number
    readonly received: number
    readonly sent: number
  }[]
  readonly droppedSteps: number
  readonly policyStalls: number
  readonly overflows: number
  readonly spectators: number
}

export interface Handle<D extends Scene.Spec, P extends string, E>
  extends Omit<Multiplayer.Session<D, P, E>, "awaitExit"> {
  readonly players: readonly P[]
  /** Reserve a slot for the caller’s scope. The application authenticates each connection. */
  /** Attach an authenticated connection to a reservation from this host's seat directory. */
  readonly serve: (seat: Reservation<P>, connection: Transport.Connection) => Effect.Effect<void, PeerError | Session.Closed>
  readonly claim: (options?: ClaimOptions<D, P>) => Effect.Effect<Member<P>, ClaimRejected | Session.Closed, Scope.Scope>
  /** A spectator may acknowledge replicated views but never submit game input. */
  readonly spectate: (connection: Transport.Connection) => Effect.Effect<void, PeerError>
  readonly stats: Effect.Effect<Stats<P>>
  readonly awaitExit: Effect.Effect<void, E | AdvanceError>
}

export interface Manual<D extends Scene.Spec, P extends string, E> extends Handle<D, P, E> {
  /** Drive one fixed tick, or retry the previous confirmation on PolicyBusy. */
  readonly advance: Effect.Effect<void, AdvanceError>
}

interface Peer<D extends Scene.Spec> {
  readonly active: () => boolean
  readonly publisher: Publisher<Scene.State<D>> | undefined
  readonly outgoing: Queue.Queue<string>
  readonly stop: Deferred.Deferred<void, Transport.Failure | ReplicationFailure>
  readonly done: Deferred.Deferred<void>
  inputs: number
  controls: number
  received: number
  sent: number
}

type RosterOptions<P extends string> =
  | { readonly players: readonly P[]; readonly seats?: never }
  | { readonly seats: Seats<P>; readonly players?: never }
type HostOptions<D extends Scene.Spec, P extends string> = Options<D, P> & {
  readonly players?: readonly P[]
  readonly seats?: Seats<P>
}

function make<D extends Scene.Spec, P extends string, L extends Input.Layout, E, R>(
  source: Multiplayer.Bound<D, P, L, E, R> | Multiplayer.Definition<D, L, E, R>,
  props: Scene.Props<D>, options: HostOptions<D, P>,
  driver?: Tick.Options
) {
  return Effect.gen(function*() {
    const definition = yield* Effect.try({
      try() {
        if (options.seats) {
          if (options.players || "players" in source) throw new TypeError("Supply seats with an unbound definition")
          return Multiplayer.bind(source, options.seats.players)
        }
        if (options.players) return Multiplayer.bind(source, options.players)
        if ("players" in source) return source
        throw new TypeError("Supply the match roster")
      },
      catch: cause => new Multiplayer.InvalidPacket({ cause })
    })
    const delay = options.confirmationDelay ?? 0
    if (!Number.isSafeInteger(delay) || delay < 0 || delay >= (options.maxPrediction ?? 12)) {
      throw new RangeError("Expected 0 <= confirmationDelay < maxPrediction")
    }
    const limit = capacity(options.sendCapacity ?? 64)
    const budget = capacity(options.inputBudget ?? 32)
    const maxSpectators = options.maxSpectators ?? 8
    if (maxSpectators !== 0) capacity(maxSpectators)
    const projection = options.replication
    const replication = projection && "bind" in projection
      ? yield* Effect.try({
          try: () => projection.bind(definition),
          catch: cause => new Multiplayer.InvalidPacket({ cause })
        })
      : projection
    if (replication && replication.signature !== definition.signature) {
      return yield* Effect.fail(new Multiplayer.InvalidPacket({ cause: "Replication plan belongs to another game" }))
    }
    const failed = (cause: unknown) => cause instanceof ReplicationFailure ? cause :
      new ReplicationFailure({ reason: "projection", cause })
    const members = yield* Effect.try({
      try: () => options.seats ? lookup(options.seats) : directory(definition.players),
      catch: cause => new Multiplayer.InvalidPacket({ cause })
    })
    const { gate } = members
    const detach = (match: object) => gate.withPermit(Effect.sync(() => members.detach(match))).pipe(
      Effect.flatMap(waits => Effect.all(waits, { discard: true }))
    )
    const lease = yield* Effect.acquireRelease(
      members.attach.pipe(Effect.mapError(cause => new Multiplayer.InvalidPacket({ cause }))),
      detach
    )
    const settings = { ...options, [HostRoster]: members.sample }
    const host = yield* Multiplayer.host(definition, props, settings).pipe(Effect.onError(() => detach(lease)))
    const peers = new Map<P | symbol, Peer<D>>()
    const trace = host[Trace]
    trace.network.transport = () => {
      let queued = 0
      for (const peer of peers.values()) queued += Queue.sizeUnsafe(peer.outgoing)
      return { connections: peers.size, queued }
    }
    let spectators = 0
    let stopped = false, droppedSteps = 0, policyStalls = 0, overflows = 0
    const stats = Effect.sync((): Stats<P> => ({
      droppedSteps, policyStalls, overflows, spectators,
      peers: Array.from(peers).flatMap(([player, peer]) => typeof player === "symbol" ? [] : [{
        player, queued: Queue.sizeUnsafe(peer.outgoing), received: peer.received, sent: peer.sent
      }])
    }))

    // Take the snapshot and subscribe in the same critical section as confirmation.
    // No transport I/O holds this permit.
    const register = (player: P | symbol, active: () => boolean) => gate.withPermit(Effect.gen(function*() {
      if (stopped || !active()) return yield* Effect.fail(new Session.Closed())
      if (typeof player === "symbol") {
        if (spectators >= maxSpectators) return yield* Effect.fail(new SpectatorRejected({ reason: "full" }))
      } else if (!definition.players.includes(player) || peers.has(player)) {
        return yield* Effect.fail(new PlayerUnavailable({ player, reason: peers.has(player) ? "connected" : "unknown" }))
      }
      // Deltas depend only on acknowledged snapshots. A waiting view can safely be replaced.
      const outgoing = replication ? yield* Queue.sliding<string>(1) : yield* Queue.dropping<string>(limit)
      let publisher: Publisher<Scene.State<D>> | undefined
      if (replication) {
        const state = yield* host.read(s => s.confirmed)
        const seat = typeof player === "symbol" ? null : player
        const generation = seat === null ? 0 : yield* host.admit(seat)
        const accepted = seat === null ? 0 : yield* host.accepted(seat)
        publisher = yield* Effect.try({
          try() {
            const encoder = replication.open(host.match, seat, accepted, generation)
            const snapshot = encoder.snapshot(state)
            if (snapshot === undefined) throw new ReplicationFailure({ reason: "projection" })
            Queue.offerUnsafe(outgoing, snapshot)
            return encoder
          },
          catch: failed
        })
      } else Queue.offerUnsafe(outgoing, yield* host.snapshot(typeof player === "symbol" ? undefined : player))
      const peer: Peer<D> = {
        active, outgoing, publisher, inputs: 0, controls: 0, received: 0, sent: 0,
        stop: Deferred.makeUnsafe(), done: Deferred.makeUnsafe()
      }
      peers.set(player, peer)
      if (typeof player === "symbol") spectators++
      return peer
    }))

    function serve(player: P | symbol, connection: Transport.Connection, active: () => boolean) {
      return Effect.acquireUseRelease(
        register(player, active),
        peer => {
          const read = Effect.forever(Effect.gen(function*() {
            const packet = yield* connection.receive
            trace.probe?.packet("received", packet)
            if (Deferred.isDoneUnsafe(peer.stop)) return yield* Deferred.await(peer.stop)
            if (!active()) return
            const publisher = peer.publisher
            if (publisher && (yield* Effect.try({ try: () => publisher.control(packet), catch: failed }))) {
              if (++peer.controls > Math.max(4, budget)) {
                return yield* Effect.fail(new Transport.Failure({ reason: "backpressure", direction: "inbound" }))
              }
              return
            }
            if (typeof player === "symbol") return yield* Effect.fail(new SpectatorRejected({ reason: "input" }))
            if (++peer.inputs > budget) {
              return yield* Effect.fail(new Transport.Failure({ reason: "backpressure", direction: "inbound" }))
            }
            yield* host.receive(player, packet)
            peer.received++
          }))
          const write = Effect.forever(Effect.gen(function*() {
            const packet = yield* Queue.take(peer.outgoing)
            if (!active()) return
            yield* connection.send(packet)
            trace.probe?.packet("sent", packet)
            peer.sent++
          }))
          return Effect.raceAllFirst([Deferred.await(peer.stop), read, write]).pipe(
            Effect.tapError(error => Effect.sync(() => {
              if (error instanceof Transport.Failure && error.reason === "backpressure") {
                overflows++
                trace.probe?.pressure()
              }
            }))
          )
        },
        peer => Effect.gen(function*() {
          if (peers.get(player) === peer) peers.delete(player)
          if (typeof player === "symbol") spectators--
          Queue.shutdownUnsafe(peer.outgoing)
        }).pipe(Effect.ensuring(Effect.asVoid(Deferred.succeed(peer.done, undefined))))
      )
    }

    const advance = gate.withPermit(Effect.uninterruptible(Effect.gen(function*() {
      const pending = yield* host.read(s => s.predicted.tick - s.confirmed.tick)
      if (pending <= delay) {
        yield* host.step()
        for (const peer of peers.values()) peer.inputs = peer.controls = 0
        if (pending < delay) return
      }
      // A busy policy queue leaves the oldest prediction intact. Retry before stepping again.
      const frame = yield* host.confirm().pipe(Effect.tapError(error => Effect.sync(() => {
        if (error._tag === "PolicyBusy") policyStalls++
      })))
      const confirmed = yield* host.read(s => s.confirmed)
      members.confirm(confirmed)
      for (const peer of peers.values()) {
        if (Deferred.isDoneUnsafe(peer.stop) || !peer.active()) continue
        let packet: string | undefined
        try {
          packet = replication ? peer.publisher!.snapshot(confirmed) : frame
        } catch (cause) {
          Deferred.doneUnsafe(peer.stop, Effect.fail(failed(cause)))
          continue
        }
        if (packet !== undefined && !Queue.offerUnsafe(peer.outgoing, packet)) {
          Deferred.doneUnsafe(peer.stop, Effect.fail(new Transport.Failure({
            reason: "backpressure", direction: "outbound"
          })))
        }
      }
    })))

    const close = Effect.gen(function*() {
      const { active, closing } = yield* gate.withPermit(Effect.sync(() => {
        stopped = true
        const active = Array.from(peers.values())
        for (const peer of active) Deferred.doneUnsafe(peer.stop, Effect.void)
        return { active, closing: members.detach(lease) }
      }))
      yield* host.stop
      for (const peer of active) yield* Deferred.await(peer.done)
      for (const wait of closing) yield* wait
    })

    const running = driver === undefined ? host.awaitExit : Effect.raceFirst(host.awaitExit,
      drive(definition.scene.spec.clock, driver,
        advance.pipe(Effect.as(true), Effect.catchTag("PolicyBusy", () => Effect.succeed(false))),
        count => { droppedSteps += count }
      ).pipe(Effect.catchTag("Closed", () => host.awaitExit)))
    const loop = yield* Effect.forkScoped(running.pipe(Effect.ensuring(close)), { startImmediately: true })
    const handle: Handle<D, P, E> = {
      match: host.match, players: definition.players, [Trace]: trace, read: host.read, changes: host.changes, frames: host.frames,
      events: host.events, checkpoint: host.checkpoint, stats,
      ...members.claims(host, lease, serve),
      spectate: connection => serve(Symbol(), connection, () => !stopped).pipe(Effect.ensuring(connection.close)),
      stop: Effect.andThen(host.stop, Effect.asVoid(Fiber.await(loop))),
      awaitExit: Fiber.join(loop)
    }
    return { handle, advance }
  })
}

/** Open a manually driven authority for deterministic tests or a shared server clock. */
export function open<D extends Scene.Spec, const P extends string, L extends Input.Layout, E, R>(
  definition: Multiplayer.Definition<D, L, E, R>, props: Scene.Props<NoInfer<D>>, options: Options<NoInfer<D>, NoInfer<P>> & RosterOptions<P>
): Effect.Effect<Manual<D, P, E>, Multiplayer.InvalidPacket | Session.TickFailed, R | Scope.Scope>
export function open<D extends Scene.Spec, P extends string, L extends Input.Layout, E, R>(
  definition: Multiplayer.Bound<D, P, L, E, R>, props: Scene.Props<NoInfer<D>>, options: Options<NoInfer<D>, NoInfer<P>>
): Effect.Effect<Manual<D, P, E>, Multiplayer.InvalidPacket | Session.TickFailed, R | Scope.Scope>
export function open<D extends Scene.Spec, P extends string, L extends Input.Layout, E, R>(
  definition: Multiplayer.Bound<D, P, L, E, R> | Multiplayer.Definition<D, L, E, R>, props: Scene.Props<NoInfer<D>>, options: HostOptions<D, P>
): Effect.Effect<Manual<D, P, E>, Multiplayer.InvalidPacket | Session.TickFailed, R | Scope.Scope> {
  return Effect.map(make(definition, props, options), ({ handle, advance }) => ({ ...handle, advance }))
}

/** Run the authority at the scene's fixed rate until stopped or its scope closes. */
export function start<D extends Scene.Spec, const P extends string, L extends Input.Layout, E, R>(
  definition: Multiplayer.Definition<D, L, E, R>, props: Scene.Props<NoInfer<D>>, options: Options<NoInfer<D>, NoInfer<P>> & RosterOptions<P> & Tick.Options
): Effect.Effect<Handle<D, P, E>, Multiplayer.InvalidPacket | Session.TickFailed, R | Scope.Scope>
export function start<D extends Scene.Spec, P extends string, L extends Input.Layout, E, R>(
  definition: Multiplayer.Bound<D, P, L, E, R>, props: Scene.Props<NoInfer<D>>, options: Options<NoInfer<D>, NoInfer<P>> & Tick.Options
): Effect.Effect<Handle<D, P, E>, Multiplayer.InvalidPacket | Session.TickFailed, R | Scope.Scope>
export function start<D extends Scene.Spec, P extends string, L extends Input.Layout, E, R>(
  definition: Multiplayer.Bound<D, P, L, E, R> | Multiplayer.Definition<D, L, E, R>, props: Scene.Props<NoInfer<D>>, options: HostOptions<D, P> & Tick.Options
): Effect.Effect<Handle<D, P, E>, Multiplayer.InvalidPacket | Session.TickFailed, R | Scope.Scope> {
  return Effect.map(make(definition, props, options, options), ({ handle }) => handle)
}
