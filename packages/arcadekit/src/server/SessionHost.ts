/**
 * Serve and join a kernel session over a transport: wire version 8 in, confirmed commits out.
 *
 * It is the smallest host that makes a kernel game playable across a network, and it sits beside `ServerHost`, which
 * keeps serving scenes on the old runtime until phase 5 of `design/rendering-api/PLAN.md`. Rooms authenticate a
 * connection before it gets here, and a worker hands its `MessagePort` over as a `Transport.Connection`, so all three
 * hosts share this one path.
 *
 * The authority confirms a tick as soon as every member's frame is in, which is what `Session.run` does with
 * `role: "authority"`. This module only moves packets and keeps the peers in step.
 */
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import type * as Scope from "effect/Scope"
import { type Frame, neutral } from "../input/frame.js"
import type { AnyLogic } from "../internal/kernel/contract.js"
import type { Child, OpenOptions, Running } from "../internal/kernel/session.js"
import { declare, open } from "../internal/kernel/session.js"
import { sessionProtocol, type Wire } from "../internal/kernel/wire.js"
import * as Transport from "../transport/Transport.js"
import { TickFailed } from "../internal/errors.js"

export { sessionProtocol, type Wire } from "../internal/kernel/wire.js"

export interface Options<E = never, R = never> extends Omit<OpenOptions<E, R>, "role" | "checkpoint"> {
  /** The match every packet names. A packet for another match is rejected. */
  readonly match: string
  /** The game's rules and content. Two builds that disagree never share a session. */
  readonly signature: string
  readonly maxPlayers?: number
  readonly maxPrediction?: number
}

export interface Peer {
  readonly player: string | null
  readonly sent: number
  readonly received: number
}

export interface Host<E = never, R = never> {
  readonly session: Running<E, R>
  readonly wire: Wire
  readonly peers: readonly Peer[]
  /**
   * Attach an authenticated connection. It receives the session's start packet, then every confirmed tick. A
   * connection with a player submits that player's frames; a spectator submits nothing.
   */
  readonly serve: (player: string | null, connection: Transport.Connection) =>
    Effect.Effect<void, Transport.Failure, Scope.Scope>
  /** One tick of the authority's own frames, then one commit per tick it confirmed. */
  readonly advance: (frames?: Readonly<Record<string, Frame>>) =>
    Effect.Effect<void, Transport.Failure | TickFailed | E, R>
}

interface Attached {
  readonly player: string | null
  readonly connection: Transport.Connection
  sent: number
  received: number
  live: boolean
}

/**
 * Host a kernel session. The caller owns the clock and calls `advance` once per tick.
 *
 * @category Sessions
 * @since 1.0.0-alpha.3
 */
export function host<E = never, R = never>(
  child: Child<AnyLogic>, options: Options<E, R>
): Effect.Effect<Host<E, R>, never, Scope.Scope> {
  return Effect.gen(function*() {
    const { match, signature, maxPlayers, maxPrediction, ...rest } = options
    const authority = options.authority ?? child.session.room ?? "0"
    const session = open<E, R>(child, { ...rest, role: "authority", authority })
    const wire = sessionProtocol({
      scene: session.program.name, signature,
      ...(maxPlayers !== undefined && { maxPlayers }),
      ...(maxPrediction !== undefined && { maxPrediction })
    })
    const attached: Attached[] = []
    let broadcast = session.confirmed.tick

    return {
      session,
      wire,
      get peers() {
        return attached.map(({ player, sent, received }) => Object.freeze({ player, sent, received }))
      },
      serve(player, connection) {
        return Effect.gen(function*() {
          const peer: Attached = { player, connection, sent: 0, received: 0, live: true }
          attached.push(peer)
          yield* connection.send(wire.start(match, {
            seed: session.confirmed.seed,
            props: child.session.props as never,
            checkpoint: session.checkpoint(),
            roster: session.confirmed.roster,
            authority,
            player
          }))
          peer.sent++
          const read = yield* Effect.forkScoped(Effect.ignore(Effect.forever(Effect.flatMap(
            connection.receive,
            packet => Effect.sync(() => {
              peer.received++
              const { tick, player: from, frame } = wire.receiveInput(match, packet)
              // Every peer drops a frame submitted for somebody else. The authority is the last place to check.
              if (player === null || from !== player) return
              session.line.submit(tick, from, frame)
            })
          ))))
          yield* Effect.addFinalizer(() => Effect.andThen(
            Effect.sync(() => {
              peer.live = false
              const at = attached.indexOf(peer)
              if (at >= 0) attached.splice(at, 1)
            }),
            Fiber.interrupt(read)
          ))
        })
      },
      advance(frames = {}) {
        return Effect.gen(function*() {
          yield* session.tick(frames)
          while (broadcast < session.confirmed.tick) {
            broadcast++
            const input = session.line.confirmedInputs[broadcast - 1]
            if (!input) continue
            const digest = session.line.fingerprint(broadcast)
            const packet = wire.commit(match, broadcast, {
              frames: input.frames, roster: input.roster, ...(digest !== undefined && { hash: digest })
            })
            for (const peer of attached) {
              if (!peer.live) continue
              yield* peer.connection.send(packet)
              peer.sent++
            }
          }
        })
      }
    }
  })
}

export interface Client<E = never, R = never> {
  readonly session: Running<E, R>
  readonly wire: Wire
  readonly player: string | null
  /** Submit this peer's frame for the next tick and predict it. */
  readonly tick: (frame?: Frame) => Effect.Effect<void, Transport.Failure | TickFailed | E, R>
  /** Apply everything the authority has confirmed since the last call. */
  readonly settle: Effect.Effect<void, Transport.Failure | TickFailed | E, R>
}

export interface JoinOptions<E = never, R = never> extends Omit<OpenOptions<E, R>, "role" | "checkpoint"> {
  readonly match: string
  readonly signature: string
  /** The member this peer plays, or null for a spectator. */
  readonly player: string | null
  readonly maxPlayers?: number
  readonly maxPrediction?: number
}

/**
 * Join a hosted session. The first packet is the start, which carries the checkpoint this peer resumes from.
 *
 * @category Sessions
 * @since 1.0.0-alpha.3
 */
export function join<E = never, R = never>(
  logic: AnyLogic, connection: Transport.Connection, options: JoinOptions<E, R>
): Effect.Effect<Client<E, R>, Transport.Failure, Scope.Scope> {
  return Effect.gen(function*() {
    const { match, signature, player, maxPlayers, maxPrediction, ...rest } = options
    const first = yield* connection.receive
    const wire = sessionProtocol({
      scene: (logic.contract as { readonly name: string }).name, signature,
      ...(maxPlayers !== undefined && { maxPlayers }),
      ...(maxPrediction !== undefined && { maxPrediction })
    })
    const start = wire.receiveStart(first, player)
    const session = open<E, R>(
      declare(logic, "online", { room: match, seats: start.roster.length, props: start.props as never }),
      {
        ...rest, role: "client", checkpoint: start.checkpoint,
        ...(start.authority !== null && { authority: start.authority })
      }
    )
    let at = session.confirmed.tick

    return {
      session,
      wire,
      player,
      tick(frame) {
        return Effect.gen(function*() {
          at++
          const given = frame ?? neutral
          const own = player === null ? given : session.outgoing(player, given)
          if (player !== null) {
            yield* connection.send(wire.input(match, player, at, own))
            session.line.submit(at, player, own)
          }
          session.line.advance()
        })
      },
      settle: Effect.gen(function*() {
        for (const packet of yield* drain(connection)) {
          const commit = wire.receiveCommit(match, packet)
          if (commit.roster) session.line.enroll(commit.tick, commit.roster)
          for (const [member, frame] of Object.entries(commit.frames)) {
            session.line.submit(commit.tick, member, frame)
          }
          yield* session.confirm(commit.tick)
          if (commit.hash !== undefined) session.line.verify(commit.tick, commit.hash)
          if (commit.tick > at) at = commit.tick
        }
      })
    }
  })
}

/** Everything a connection already holds, without waiting for the next packet. */
const drain = (connection: Transport.Connection): Effect.Effect<readonly string[], Transport.Failure> =>
  Effect.gen(function*() {
    const packets: string[] = []
    for (;;) {
      const next = yield* Effect.timeout(connection.receive, 0).pipe(Effect.catchTag("TimeoutError", () =>
        Effect.succeed(undefined)))
      if (next === undefined) return packets
      packets.push(next)
    }
  })
