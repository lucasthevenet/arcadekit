/**
 * The other end of a room of a game with `authority: "server"`: a machine that has the part of the match that its players
 * may know.
 *
 * It runs ahead of the room on what it knows, so what its players do shows at once, and it sends that. What the room says
 * then takes the place of what it guessed.
 */
import * as Cause from "effect/Cause"
import type * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import * as Semaphore from "effect/Semaphore"
import type { Frame } from "../input/frame.js"
import type { Geometry } from "../internal/geometry.js"
import { compiledOf, type Game, stepOf } from "../internal/kernel/game.js"
import { program } from "../internal/kernel/program.js"
import type { Paused } from "../internal/kernel/records.js"
import type { Progress } from "../internal/kernel/timeline.js"
import { type Mine, receiveRefusal, sessionProtocol } from "../internal/kernel/wire.js"
import { type Packet, say } from "../transport/connection.js"
import * as Transport from "../transport/Transport.js"
import { deedsBefore } from "./deeds.js"
import { following } from "./lead.js"
import { pacing } from "./pacing.js"
import { isParts } from "./parts.js"
import { coming } from "./patience.js"
import { wishes } from "./pause.js"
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
  readonly progress: () => Progress
  /** How many bytes have come of the geometry that is on its way. */
  readonly loading: Showing["loading"]
  /** The geometry that this machine has of the match. */
  readonly holds: Iterable<Geometry>
}

export interface AttendOptions {
  readonly match: string
  readonly dt?: number
  /** The geometry that this machine said it has. */
  readonly geometry?: readonly Geometry[]
  /** Hears of the geometry that comes before there is something to show, and what this machine has by then. */
  readonly loading?: (loading: Showing["loading"], holds: Iterable<Geometry>) => void
}

/** Attend a match on a link that has greeted its room. It answers once there is something to show. */
export function attend(
  game: Game, connection: Transport.Connection, services: Context.Context<never>, options: AttendOptions
): Effect.Effect<Attending, unknown, Scope.Scope> {
  return Effect.gen(function*() {
    const { match } = options, dt = stepOf(game, options.dt), rate = Math.max(1, Math.round(1 / dt))
    const wire = sessionProtocol({ game: game.name, rules: compiledOf(game).version, dt })
    const wish = wishes(rate), showing = new Showing(program(game, { services, dt }), dt, options.geometry)

    let pace: ReturnType<typeof pacing> | undefined
    /** The tick that the room is at. It can send fewer packets than it has ticks. */
    const room = following(rate), current = () => room.at(showing.apart)
    /** How many bytes of geometry have come, once the room has to hear that. */
    let got: number | undefined
    const answer = Effect.suspend(() => {
      if (got === undefined) return Effect.void
      const packet = wire.got(match, got)
      got = undefined
      return say(connection, packet)
    })
    const take = (packet: Packet) => {
      if (typeof packet !== "string") {
        if (isParts(packet)) return void (got = showing.take(packet))
        showing.read(packet)
        room.hear(showing.tick, showing.apart)
        return pace?.measure.heard(showing.tick, showing.heard)
      }
      const no = receiveRefusal(packet)
      if (no !== undefined) throw no
      const said = wire.receiveLink(match, packet)
      if (said === undefined) throw new Transport.Failure({ reason: "protocol", direction: "inbound" })
      wish.hear(said)
    }
    const taking = (work: () => void) => Effect.try({ try: work, catch: cause => cause })

    while (!showing.any) {
      const packet = yield* coming(connection, showing.loading)
      yield* taking(() => take(packet))
      if (got !== undefined) options.loading?.(showing.loading, showing.holds)
      yield* answer
    }
    showing.correct()
    const { measure, take: paced, fitted } = pace = pacing(wish, rate, showing.window), before = deedsBefore()

    /** What the room has said and this machine has not taken yet, and why the link ended once it has. */
    const inbox: Packet[] = []
    let broken: Cause.Cause<unknown> | undefined
    /** Ticks for which the packets since the page last ran one are enough. */
    let unattended = 0
    const settle = Effect.andThen(
      taking(() => {
        if (inbox.length === 0) return
        while (inbox.length > 0) take(inbox.shift()!)
        showing.correct()
      }),
      Effect.suspend(() => broken === undefined ? Effect.void : Effect.failCause(broken))
    )
    const beat = (frames: readonly Frame[]) => Effect.gen(function*() {
      yield* settle
      yield* answer
      const ask = wish.beat()
      if (ask !== undefined) yield* say(connection, wire.ask(match, ask))
      // Somebody who only watches does nothing that could show at once.
      if (wish.mine.length === 0) return
      for (const those of paced(frames, { confirmed: current(), predicted: showing.progress().predicted }) ?? []) {
        const now = fitted(those)
        yield* taking(() => showing.run(now))
        measure.stepped(showing.head, current())
        // A message can name a node. The room knows it by another number than this machine.
        const named = Object.fromEntries(Array.from(now, ([player, frame]) => [player, naming(frame, id => showing.named(id))]))
        yield* say(connection, wire.input(match, showing.head, named, showing.guessed(), before(showing.head, named)))
      }
      room.beat()
    })
    /** One caller at a time: the clock of the page, or what follows the room while that stands still. */
    const turn = yield* Semaphore.make(1)

    // A browser stops the clock of a hidden page while the room goes on. After half a second without a tick this machine
    // follows the room by itself with nothing held down, so nothing piles up and the match is current when the player returns.
    const follow = Effect.forever(Effect.flatMap(connection.receive, packet => Effect.suspend(() => {
      inbox.push(packet)
      // Not how many ticks it is about, because after a link was stuck one packet can be about many. Whoever only watches
      // gets one for each tick.
      const { apart } = showing
      unattended += wish.mine.length === 0 ? 1 : apart
      if (unattended <= Math.max(rate / 2, apart)) return Effect.void
      return turn.withPermits(1)(Effect.andThen(beat([]), Effect.sync(() => { showing.forget(rate) })))
    })))
    yield* Effect.forkScoped(Effect.catchCause(follow, cause => Effect.sync(() => { broken = cause })))

    return {
      get mine() { return wish.mine },
      get paused() { return wish.paused },
      freeze: wish.freeze, play: wish.play,
      advance: frames => turn.withPermits(1)(Effect.suspend(() => {
        unattended = 0
        return beat(frames)
      })),
      progress: () => showing.progress(),
      get loading() { return showing.loading },
      get holds() { return showing.holds },
      beat: () => showing.beat()
    }
  })
}
