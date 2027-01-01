/**
 * The page's end of a match that a room only shows it: it receives views and sends what its players do.
 *
 * It never simulates. There is no checkpoint to go on from, no seed and no rollback here, because the page is never given
 * what those would need. It has the newest view that each of its players may know, or that of a spectator.
 */
import * as Cause from "effect/Cause"
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import type { Frame } from "../input/frame.js"
import { Refused } from "../internal/errors.js"
import { receiveRefusal, sessionProtocol } from "../internal/kernel/wire.js"
import type { Driver } from "../internal/page/driver.js"
import { wishes } from "../server/pause.js"
import { listen, say } from "../transport/connection.js"
import type * as Transport from "../transport/Transport.js"
import { Failure, type Contract, type View } from "./model.js"
import { receiver, type Receiver } from "./receiver.js"
import { sending, type SendingOptions } from "./sending.js"
import { asking } from "./session.js"
import { headOf, streamOf } from "./wire.js"

type Seen = View<unknown, unknown, unknown>

/** What the page knows of the match when it has these views, which are of one tick or nearly so. */
export const sightOf = (views: readonly Seen[]) =>
  ({ tick: views[0]?.tick ?? 0, players: views.flatMap(({ player }) => player ?? []), model: views })

/** What one player of this machine is shown, or its spectator. */
interface Sight {
  readonly player: string | null
  readonly stream: string
  readonly decoder: Receiver<unknown, unknown, unknown>
}

/** Be shown a match over a link that has greeted its room. It answers with the first view, so a page always has something true to draw. */
export function receive(
  contract: Contract<unknown, unknown, unknown>, connection: Transport.Connection, options: SendingOptions & { readonly dt: number }
): Effect.Effect<Driver<never, never>, Refused | Failure | Transport.Failure, Scope.Scope> {
  return Effect.gen(function*() {
    const { match, dt } = options, rate = Math.max(1, Math.round(1 / dt))
    const wire = sessionProtocol({ game: asking(contract), rules: contract.version, dt })
    let sights: readonly Sight[] = []
    let views: readonly Seen[] = []
    /** The newest tick that a view has told of. */
    let known = 0
    /** Views that came since the page last ran a tick. */
    let unattended = 0
    /** Why the link ended. */
    let broken: Cause.Cause<unknown> | undefined
    const wish = wishes(rate), send = sending(wish, wire, options)

    /** Keep what is about somebody here. The last view of a machine stays until there is another to show instead. */
    const settle = () => {
      const here: readonly (string | null)[] = wish.mine.length === 0 ? [null] : wish.mine.map(({ player }) => player)
      const mine = here.flatMap(player => sights.find(sight => sight.player === player && sight.decoder.latest) ?? [])
      if (mine.length > 0) sights = [...mine, ...sights.filter(({ player, decoder }) => here.includes(player) && !decoder.latest)]
      const now = (mine.length > 0 ? mine : sights).flatMap(({ decoder }) => decoder.latest ?? [])
      if (now.length !== views.length || now.some((view, i) => view !== views[i])) views = now
      known = Math.max(known, ...views.map(({ tick }) => tick))
    }

    /** Begin to hear a stream that starts with this packet, if it is about somebody here. */
    const begin = (packet: string, stream: string): Sight | undefined => {
      const head = headOf(packet)
      if (head === undefined) return undefined
      if (head.name !== contract.name) throw new Refused({ reason: "game", detail: `Expected the view ${contract.name}, not ${head.name}` })
      if (head.version !== contract.version) {
        throw new Refused({ reason: "version", detail: `Expected version ${contract.version} of ${contract.name}, not ${head.version}` })
      }
      // A page that ticks faster than its room would send more frames than the room takes, and each would wait longer.
      if (Math.abs(dt * head.rate - 1) > 1e-9) {
        throw new Refused({ reason: "version", detail: `${contract.name} runs at ${head.rate} ticks a second, and this clock at ${rate}` })
      }
      // Somebody who left while this was on its way has nothing to be shown any more.
      if (head.player !== null && !wish.mine.some(one => one.player === head.player)) return undefined
      const sight = { player: head.player, stream, decoder: receiver(contract, { player: head.player, match }) }
      sights = [...sights.filter(({ player }) => player !== head.player), sight]
      return sight
    }

    /** Apply one packet. What comes back answers the room, which is what keeps the packets small. */
    const take = (packet: string): string | undefined => {
      const no = receiveRefusal(packet)
      if (no !== undefined) throw no
      const said = wire.receiveLink(match, packet)
      if (said !== undefined) {
        wish.hear(said)
        settle()
        return undefined
      }
      const stream = streamOf(packet)
      if (stream === undefined) throw new Failure({ reason: "protocol" })
      const sight = sights.find(sight => sight.stream === stream) ?? begin(packet, stream)
      if (sight === undefined) return undefined
      const { reply } = sight.decoder.receive(packet)
      settle()
      unattended++
      return reply
    }
    const read = Effect.gen(function*() {
      const packet = yield* listen(connection)
      const reply = yield* Effect.try({
        try: () => take(packet),
        catch: cause => cause instanceof Failure || cause instanceof Refused ? cause : new Failure({ reason: "malformed", cause })
      })
      if (reply !== undefined) yield* say(connection, reply)
    })

    /** What this machine has to say in one tick: what it wants of the room, and the next frame of each of its players. */
    const speak = (given: readonly Frame[]) => Effect.gen(function*() {
      const ask = wish.beat()
      if (ask !== undefined) yield* say(connection, wire.ask(match, ask))
      const packet = send(given, known)
      if (packet !== undefined) yield* say(connection, packet)
    })

    while (views.length === 0) yield* read
    // A browser stops the clock of a hidden page while the room goes on. After half a second without a tick of the page,
    // this sends a frame with nothing held down for each view, so the room does not wait for it and nobody runs on by themselves.
    yield* Effect.forkScoped(Effect.catchCause(
      Effect.forever(Effect.andThen(read, Effect.suspend(() => unattended > rate / 2 ? speak([]) : Effect.void))),
      cause => Effect.sync(() => { broken = cause })
    ))

    // Packets come between two ticks of the page, so within one the page never sees anything change.
    let { mine } = wish, shown = views, sight = sightOf(shown)
    return {
      running: undefined,
      get sight() { return sight },
      get mine() { return mine },
      get paused() { return wish.paused },
      play: wish.play, freeze: wish.freeze,
      advance: frames => Effect.suspend(() => {
        unattended = 0
        if (broken !== undefined) return Effect.failCause(broken)
        mine = wish.mine
        if (shown !== views) sight = sightOf(shown = views)
        return speak(frames)
      })
    }
  })
}
