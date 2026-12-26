/**
 * Slipstream: a racer for each member of the match, and the track they share.
 *
 * The track is a simulation without a picture, so this one file serves the authority behind a link and the client in the
 * page. A racer knows its own player, which is how each member's boost reaches its own racer and nobody else's.
 */
import { Effect } from "effect"
import { Input, Message, Node, Player } from "arcadekit"

export const Pad = Input.actions("Slipstream", {
  /** One press is one boost, by key, click or finger. */
  Boost: Input.button([Input.key("Space"), Input.press({ surface: true })])
})

export class Boosted extends Message.make("Boosted", { by: Player.Id }) {}

/** One racer, as the views read it. The distance is in metres and the speed in metres a second. */
export interface Lane {
  readonly player: Player.Id
  readonly distance: number
  readonly speed: number
  readonly boosts: number
}

export class Racer extends Node.Service<Racer>()("Racer", {
  make: Effect.fnUntraced(function*({ player }: { readonly player: Player.Id }) {
    const distance = yield* Node.state(0), speed = yield* Node.state(0), boosts = yield* Node.state(0)
    yield* Node.connect(Node.pressed(Pad.Boost, player), Effect.fnUntraced(function*() {
      yield* speed.update(v => Math.min(210, v + 60))
      yield* boosts.update(n => n + 1)
      yield* Node.announce(new Boosted({ by: player }))
    }))
    // It rolls at a steady pace, and what a boost added wears off.
    yield* Node.process(Effect.gen(function*() {
      const dt = yield* Node.delta, now = yield* speed.get
      yield* distance.update(d => d + (30 + now) * dt)
      yield* speed.set(now * (1 - 1.2 * dt))
    }))
    return {
      lane: Effect.map(Effect.all({ distance: distance.get, speed: speed.get, boosts: boosts.get }),
        (now): Lane => ({ player, ...now }))
    }
  })
}) {}

/** The track holds no state of its own: it is the members of the match, as one racer each. */
export class Arena extends Node.Service<Arena>()("Slipstream", {
  make: Effect.fnUntraced(function*({ map }: { readonly map: "training" | "circuit" }) {
    const racers = yield* Node.group("Racers", Racer)
    yield* Node.connect(Node.joined, player => racers.spawn({ player }))
    yield* Node.connect(Node.left, player => racers.free(racer => racer.player === player))
    return { map, lanes: Effect.flatMap(racers.all, all => Effect.forEach(all, racer => racer.lane)) }
  })
}) {}

export const ArenaGame = Node.simulation(Arena, { input: [Pad], emits: [Boosted] })
