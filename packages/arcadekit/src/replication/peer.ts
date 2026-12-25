/**
 * The peer end of a replicated session: it receives a projection of the committed tree and sends its own frames.
 *
 * It never simulates. There is no checkpoint to resume from, no seed and no rollback timeline here, because a
 * replicated peer is never given the state those would need. What it has is the newest view its member may know, and
 * a link that carries its frames to the authority through the same wire every kernel peer uses.
 */
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import { type Frame, merge } from "../input/frame.js"
import { fit } from "../internal/input.js"
import type { Paused } from "../internal/kernel/records.js"
import { sessionProtocol } from "../internal/kernel/wire.js"
import { wishes } from "../server/pause.js"
import type * as Transport from "../transport/Transport.js"
import { Failure, type Contract, type View } from "./model.js"
import { receiver } from "./receiver.js"

/** The definition a generated scene was built from, so a replicated child finds its codecs from the scene alone. */
export const Shows = Symbol.for("arcadekit/Replica/Shows")

/** The view a replicated peer shows under this scene, or `undefined` when the scene is an ordinary one. */
export const shownBy = (logic: unknown): Contract<unknown, unknown, unknown> | undefined =>
  (logic as Partial<Record<typeof Shows, Contract<unknown, unknown, unknown>>>)[Shows]

export interface PeerOptions {
  /** The match every packet names, which is the room the tree asked for. */
  readonly match: string
  /** The member this machine plays, or `null` to watch the match. */
  readonly player: string | null
  /** The build both ends must agree on. */
  readonly signature: string
  /**
   * How many ticks ahead of the newest view received this peer may run. It sends a frame for every tick in between,
   * so the authority never waits a round trip for one, and holds once it is this far ahead. Eight by default.
   */
  readonly lead?: number
  readonly dt?: number
}

export interface Peer<S, V, O> {
  readonly player: string | null
  /** The newest view received. A peer is only handed out once its first view has arrived. */
  readonly latest: () => View<S, V, O>
  /** Ask the host to pause the match for everybody, or let go of it. The next `send` says so to the host. */
  readonly freeze: (frozen: boolean) => void
  /** The pause that holds, from the moment the host announced it. */
  readonly paused: Paused | undefined
  /**
   * Send this machine's frame for the next tick the authority still has open. A spectator sends nothing, and a peer
   * that holds folds the frame into the next one it sends, so a press or a turn of the wheel is late but never lost.
   * While the match stands still it sends no frame and forgets what the player does.
   */
  readonly send: (frame: Frame) => Effect.Effect<void, Transport.Failure>
  /** Read projections until the link ends. The caller runs this in the scope that owns the link. */
  readonly run: Effect.Effect<never, Failure | Transport.Failure>
}

/**
 * Open a replicated peer on an authenticated link. It answers once the first projection has arrived, so a tree that
 * has one always has something true to draw.
 */
export function receive<S, V, O>(
  contract: Contract<S, V, O>, connection: Transport.Connection, options: PeerOptions
): Effect.Effect<Peer<S, V, O>, Failure | Transport.Failure, Scope.Scope> {
  return Effect.gen(function*() {
    const { match, player, signature } = options
    const lead = Math.max(1, Math.trunc(options.lead ?? 8))
    const decoder = receiver(contract, { player, match, signature })
    const wire = sessionProtocol({
      scene: contract.name, signature, ...(options.dt !== undefined && { dt: options.dt })
    })
    let view: View<S, V, O> | undefined
    /** The newest tick a frame of this machine was sent for, so two ticks never carry the same number. */
    let sent = 0
    /** What the ticks this peer held for would have sent, and what a wheel turned beyond the step one frame takes. */
    let carried: Frame | undefined
    const pause = wishes(player, Math.max(1, Math.round(1 / (options.dt ?? 1 / 60))))

    /** One packet: apply it, then answer the publisher, which is what keeps the deltas flowing. */
    const read = Effect.gen(function*() {
      const packet = yield* connection.receive
      const update = yield* Effect.try({
        try: () => {
          const said = wire.receivePause(match, packet)
          if (said === undefined) return decoder.receive(packet)
          pause.hear(said.pause)
          return undefined
        },
        catch: cause => cause instanceof Failure ? cause : new Failure({ reason: "malformed", cause })
      })
      if (update === undefined) return
      view = decoder.latest ?? view
      yield* connection.send(update.reply)
    })

    const say = Effect.suspend(() => {
      const ask = pause.beat()
      return ask === undefined ? Effect.void : connection.send(wire.ask(match, ask))
    })

    // The first view is the one that says this peer exists at all: before it there is no tick to aim a frame at.
    while (view === undefined) yield* read

    return {
      player,
      latest: () => view!,
      freeze: pause.want,
      get paused() { return pause.paused },
      send: frame =>
        Effect.andThen(say, Effect.suspend(() => {
          // The authority is the only end that holds a seat, and it waits for every tick of one: no frame may be
          // skipped, so this counts up from the first view's tick and holds when it has run far enough ahead.
          if (player === null) return Effect.void
          const tick = Math.max(sent + 1, view!.tick + 1)
          if (tick > pause.at) {
            // The match stands still here. What the player does meanwhile must not happen when it goes on.
            carried = undefined
            return Effect.void
          }
          const next = carried === undefined ? frame : merge(carried, frame)
          if (sent !== 0 && sent - view!.tick >= lead) {
            carried = next
            return Effect.void
          }
          const [now, left] = fit(next)
          carried = left
          sent = tick
          return connection.send(wire.input(match, player, sent, now))
        })),
      run: Effect.forever(read)
    }
  })
}
