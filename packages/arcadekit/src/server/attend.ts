/**
 * The other end of a room of a game with secrets: a machine that has the part of the match that its players may know.
 *
 * It does not run the match. It shows the newest tick that the room told it of, and sends what its players do.
 */
import * as Cause from "effect/Cause"
import type * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import type { Frame } from "../input/frame.js"
import { compiledOf, type Game, stepOf } from "../internal/kernel/game.js"
import { program } from "../internal/kernel/program.js"
import type { Paused } from "../internal/kernel/records.js"
import { type Mine, receiveRefusal, sessionProtocol } from "../internal/kernel/wire.js"
import { type Packet, say } from "../transport/connection.js"
import * as Transport from "../transport/Transport.js"
import { wishes } from "./pause.js"
import { sending, type SendingOptions } from "./sending.js"
import { type Beat, Showing } from "./showing.js"
import { naming } from "./units.js"

export interface Attending {
  /** Whom this machine plays, by its seat. It is the same list until that changes. */
  readonly mine: Mine
  readonly paused: Paused | undefined
  /** Ask the host to pause the match for everybody, or let go of it. The next `advance` says so to the host. */
  readonly freeze: (frozen: boolean) => void
  /** Say which seats of this machine shall play. The next `advance` says so to the host. */
  readonly play: (seats: readonly number[]) => void
  /** Take what the room has told, and send the frame of each seat. */
  readonly advance: (frames: readonly Frame[]) => Effect.Effect<void, unknown>
  /** What there is to show now, and what was said since the last call. */
  readonly beat: () => Beat
}

/** Attend a match on a link that has greeted its room. It answers once there is something to show. */
export function attend(
  game: Game, connection: Transport.Connection, services: Context.Context<never>, options: SendingOptions & { readonly dt?: number }
): Effect.Effect<Attending, unknown, Scope.Scope> {
  return Effect.gen(function*() {
    const { match } = options, dt = stepOf(game, options.dt), rate = Math.max(1, Math.round(1 / dt))
    const wire = sessionProtocol({ game: game.name, rules: compiledOf(game).version, dt })
    const wish = wishes(rate), send = sending(wish, wire, options), showing = new Showing(program(game, { services, dt }), dt)

    const take = (packet: Packet) => {
      if (typeof packet !== "string") return showing.read(packet)
      const no = receiveRefusal(packet)
      if (no !== undefined) throw no
      const said = wire.receiveLink(match, packet)
      if (said === undefined) throw new Transport.Failure({ reason: "protocol", direction: "inbound" })
      wish.hear(said)
    }
    const taking = (work: () => void) => Effect.try({ try: work, catch: cause => cause })

    while (!showing.any) yield* Effect.flatMap(connection.receive, packet => taking(() => take(packet)))

    /** What the room has said and this machine has not taken yet, and why the link ended once it has. */
    const inbox: Packet[] = []
    let broken: Cause.Cause<unknown> | undefined
    /** Packets that came since the page last ran a tick. */
    let unattended = 0
    const settle = Effect.andThen(
      taking(() => { while (inbox.length > 0) take(inbox.shift()!) }),
      Effect.suspend(() => broken === undefined ? Effect.void : Effect.failCause(broken))
    )
    // A browser stops the clock of a hidden page while the room goes on. After half a second without a tick this machine
    // follows the room by itself, so nothing piles up and the match is current when the player returns.
    const follow = Effect.forever(Effect.flatMap(connection.receive, packet => Effect.suspend(() => {
      inbox.push(packet)
      return ++unattended > rate / 2 ? settle : Effect.void
    })))
    yield* Effect.forkScoped(Effect.catchCause(follow, cause => Effect.sync(() => { broken = cause })))

    return {
      get mine() { return wish.mine },
      get paused() { return wish.paused },
      freeze: wish.freeze, play: wish.play,
      advance: frames => Effect.gen(function*() {
        unattended = 0
        yield* settle
        const ask = wish.beat()
        if (ask !== undefined) yield* say(connection, wire.ask(match, ask))
        // A message can name a node. The room knows it by another number than this machine.
        const packet = send(frames.map(frame => naming(frame, id => showing.named(id))), showing.tick)
        if (packet !== undefined) yield* say(connection, packet)
      }),
      beat: () => showing.beat()
    }
  })
}
