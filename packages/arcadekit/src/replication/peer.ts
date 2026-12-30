/**
 * The peer end of a replicated session: it receives projections of the committed game and sends the frames of its machine.
 *
 * It never simulates. There is no checkpoint to resume from, no seed and no rollback timeline here, because a
 * replicated peer is never given the state those would need. What it has is the newest view that each of its players may
 * know, or that of a spectator, and a link that carries its frames to the authority through the same wire every kernel
 * peer uses.
 */
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import { type Frame, merge, neutral } from "../input/frame.js"
import { Refused } from "../internal/errors.js"
import { fit, paced } from "../internal/input.js"
import type { Paused } from "../internal/kernel/records.js"
import { type Mine, receiveRefusal, sessionProtocol } from "../internal/kernel/wire.js"
import { wishes } from "../server/pause.js"
import { listen, say } from "../transport/connection.js"
import type * as Transport from "../transport/Transport.js"
import { Failure, type Contract, type View } from "./model.js"
import { receiver, type Receiver } from "./receiver.js"
import { headOf, streamOf } from "./wire.js"

export interface PeerOptions {
  /** The match every packet names, which is the room the page asked for. */
  readonly match: string
  /**
   * How many ticks ahead of the newest view received this peer may run. It sends a frame for every tick in between,
   * so the authority never waits a round trip for one, and holds once it is this far ahead. Eight by default.
   */
  readonly lead?: number
  readonly dt?: number
}

export interface Peer<S, V, O> {
  /** Whom this machine plays, by its seat. It is the same list until that changes. */
  readonly mine: Mine
  /**
   * The newest view of each player of this machine who has one, or that of a spectator. A peer is only handed out once its
   * first view has arrived, and from then on there is always one.
   */
  readonly latest: () => readonly View<S, V, O>[]
  /** Ask the host to pause the match for everybody, or let go of it. The next `send` says so to the host. */
  readonly freeze: (frozen: boolean) => void
  /** Say which seats of this machine shall play. The next `send` says so to the host. */
  readonly play: (seats: readonly number[]) => void
  /** The pause that holds, from the moment the host announced it. */
  readonly paused: Paused | undefined
  /**
   * Send the frames of this machine for the next tick the authority still has open: one for each seat. A spectator sends nothing, and a peer that holds folds the frames into the next ones it sends, so a press or a
   * turn of the wheel is late but never lost. While the match stands still it sends no frame and forgets what the players do.
   */
  readonly send: (frames: readonly Frame[]) => Effect.Effect<void, Transport.Failure>
  /** Read projections until the link ends. The caller runs this in the scope that owns the link. */
  readonly run: Effect.Effect<never, Failure | Transport.Failure>
}

/** What one player of this machine is shown, or its spectator. */
interface Sight<S, V, O> {
  readonly player: string | null
  readonly stream: string
  readonly decoder: Receiver<S, V, O>
}

/**
 * Open a replicated peer on an authenticated link. It answers once the first projection has arrived, so a page that
 * has one always has something true to draw.
 */
export function receive<S, V, O>(
  contract: Contract<S, V, O>, connection: Transport.Connection, options: PeerOptions
): Effect.Effect<Peer<S, V, O>, Failure | Transport.Failure, Scope.Scope> {
  return Effect.gen(function*() {
    const { match } = options
    const lead = Math.max(1, Math.trunc(options.lead ?? 8))
    const wire = sessionProtocol({
      game: contract.name, ...(options.dt !== undefined && { dt: options.dt })
    })
    let sights: readonly Sight<S, V, O>[] = []
    let views: readonly View<S, V, O>[] = []
    /** The newest tick that a view has told of. */
    let known = 0
    /** The newest tick a frame of this machine was sent for, so two ticks never carry the same number. */
    let sent = 0
    /** What the ticks this peer held for would have sent, and what a wheel turned beyond the step one frame takes. */
    let carried = new Map<string, Frame>()
    /** How many frames the last tick of the page sent. */
    let ran = 1
    const wish = wishes(Math.max(1, Math.round(1 / (options.dt ?? 1 / 60))))

    /** Keep what is about somebody here. The last view of a machine stays until there is another to show instead. */
    const settle = () => {
      const here: readonly (string | null)[] = wish.mine.length === 0 ? [null] : wish.mine.map(({ player }) => player)
      const mine = here.flatMap(player => sights.find(sight => sight.player === player && sight.decoder.latest) ?? [])
      if (mine.length > 0) sights = [...mine, ...sights.filter(({ player, decoder }) => here.includes(player) && !decoder.latest)]
      const now = (mine.length > 0 ? mine : sights).flatMap(({ decoder }) => decoder.latest ?? [])
      if (now.length !== views.length || now.some((view, i) => view !== views[i])) views = now
      known = Math.max(known, ...views.map(({ tick }) => tick))
    }

    /** One packet: apply it, then answer the publisher, which is what keeps the deltas flowing. */
    const read = Effect.gen(function*() {
      const packet = yield* listen(connection)
      const reply = yield* Effect.try({
        try: () => {
          const no = receiveRefusal(packet)
          if (no !== undefined) throw no
          const said = wire.receiveLink(match, packet)
          if (said !== undefined) {
            wish.hear(said)
            settle()
            return undefined
          }
          const stream = streamOf(packet)
          let sight = sights.find(sight => sight.stream === stream)
          if (sight === undefined && stream !== undefined) {
            const head = headOf(packet)
            if (head !== undefined) {
              if (head.name !== contract.name) throw new Refused({ reason: "game", detail: `Expected the view ${contract.name}, not ${head.name}` })
              if (head.version !== contract.version) {
                throw new Refused({ reason: "version", detail: `Expected version ${contract.version} of ${contract.name}, not ${head.version}` })
              }
              // Somebody who left while this was on its way has nothing to be shown any more.
              if (head.player !== null && !wish.mine.some(one => one.player === head.player)) return undefined
              sight = { player: head.player, stream, decoder: receiver(contract, { player: head.player, match }) }
              sights = [...sights.filter(({ player }) => player !== head.player), sight]
            }
          }
          if (sight === undefined) {
            if (stream !== undefined) return undefined
            throw new Failure({ reason: "protocol" })
          }
          const { reply } = sight.decoder.receive(packet)
          settle()
          return reply
        },
        catch: cause => cause instanceof Failure || cause instanceof Refused ? cause as Failure
          : new Failure({ reason: "malformed", cause })
      })
      if (reply !== undefined) yield* say(connection, reply)
    })

    const tell = Effect.suspend(() => {
      const ask = wish.beat()
      return ask === undefined ? Effect.void : say(connection, wire.ask(match, ask))
    })

    // The first view is the one that says this peer exists at all: before it there is no tick to aim a frame at.
    while (views.length === 0) yield* read

    return {
      get mine() { return wish.mine },
      latest: () => views,
      freeze: wish.freeze,
      play: wish.play,
      get paused() { return wish.paused },
      send: given =>
        Effect.andThen(tell, Effect.suspend(() => {
          // The authority is the only end that holds a seat, and it waits for every tick of one: no frame may be
          // skipped, so this counts up from the first view's tick and holds when it has run far enough ahead.
          const { mine } = wish
          if (mine.length === 0) return Effect.void
          const tick = Math.max(sent + 1, known + 1)
          if (tick > wish.at) {
            // The match stands still here. What the players do meanwhile must not happen when it goes on.
            carried.clear()
            ran = 0
            return Effect.void
          }
          const holds = sent !== 0 && sent - known >= lead, later = new Map<string, Frame>(), frames: Record<string, Frame> = {}
          mine.forEach(({ seat, player }) => {
            const frame = paced(given[seat] ?? neutral, ran, Number(!holds))
            const before = carried.get(player), next = before === undefined ? frame : merge(before, frame)
            if (holds) return void later.set(player, next)
            const [now, left] = fit(next)
            frames[player] = now
            if (left !== undefined) later.set(player, left)
          })
          carried = later
          ran = Number(!holds)
          if (holds) return Effect.void
          sent = tick
          return say(connection, wire.input(match, sent, frames))
        })),
      run: Effect.forever(read)
    }
  })
}
