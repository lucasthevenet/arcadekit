/**
 * A 64-player round: it waits for forty members, counts down, and starts.
 *
 * Admission belongs to the room, which hands out the members of the match. The game decides when to start and who may
 * play. Eligibility lives in each entrant, so a member the room hands to somebody else is a new entrant that never heard
 * the start and cannot play this round.
 */
import { Effect } from "effect"
import { Input, Message, Node, type Player } from "arcadekit"

/** Seconds from the fortieth member to the start. */
export const countdown = 30
/** How many members have to be in the match before it counts down. */
export const quorum = 40

export const Pad = Input.actions("Entrant", { Play: Input.button([Input.key("Space")]) })

export class RoundStarted extends Message.make("RoundStarted") {}

/** One member of the match. It may play once the round has let it in. */
export class Entrant extends Node.Service<Entrant>()("Entrant", {
  make: Effect.fnUntraced(function*({ player }: { readonly player: Player.Id }) {
    const eligible = yield* Node.state(false)
    const played = yield* Node.signal()
    yield* Node.connect(Node.pressed(Pad.Play, player), () => Effect.when(played.emit(), eligible.get))
    return { player, eligible: eligible.get, admit: eligible.set(true), played }
  })
}) {}

export class Round extends Node.Service<Round>()("Round", {
  make: Effect.fnUntraced(function*() {
    const playing = yield* Node.state(false), plays = yield* Node.state(0)
    const entrants = yield* Node.group("Entrants", Entrant, ({ played }) =>
      Node.connect(played, () => plays.update(n => n + 1)))

    const launch = yield* Node.timer(`${countdown} seconds`, Effect.gen(function*() {
      yield* playing.set(true)
      // The members of this moment play. One that joins later sits this round out.
      yield* Effect.forEach(yield* entrants.all, ({ admit }) => admit)
      yield* Node.announce(new RoundStarted())
    }))
    const phase = Effect.gen(function*() {
      return (yield* playing.get) ? "Playing" : (yield* launch.left) > 0 ? "Countdown" : "Waiting"
    })
    const enough = Effect.map(entrants.all, all => all.length >= quorum)

    // More arrivals keep the deadline that the first forty set.
    yield* Node.connect(Node.joined, Effect.fnUntraced(function*(player) {
      yield* entrants.spawn({ player })
      if ((yield* enough) && (yield* phase) === "Waiting") yield* launch.start()
    }))
    // A drop below forty cancels it, even in the tick it was due.
    yield* Node.connect(Node.left, Effect.fnUntraced(function*(player) {
      yield* entrants.free(entrant => entrant.player === player)
      if (!(yield* enough)) yield* launch.stop
    }))
    return { phase, plays: plays.get, launchIn: launch.left, entrants: entrants.all }
  })
}) {}

export const RoundGame = Node.simulation(Round, { input: [Pad], emits: [RoundStarted] })
