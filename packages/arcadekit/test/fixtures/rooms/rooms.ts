/**
 * Windward Cup: two boats sail to the windward mark, and every machine in the room runs the course.
 *
 * Seat zero sails Coral and seat one Azure. A boat goes slowly by itself, and a pull on the sail sends it forward, much
 * further while the wind gusts. While nobody is at the controls of a player, an autopilot trims the sail. A boat of no
 * player at all sails at that slow pace to the end.
 */
import { Effect } from "effect"
import { Input, Node, Node2D, Player } from "arcadekit"

/** Which boat a seat of the match sails. Seat zero is Coral. */
export const sides = ["red", "blue"] as const
export type Side = typeof sides[number]

/** Trimming the sail, by key, by gamepad or by the button of a skipper's own view. */
export const Pad = Input.actions("Cup", {
  Trim: Input.button()
})
export const PadKeys = Input.bind(Pad, { Trim: [Input.key("Space"), Input.pad("South")] })

const start = 68, finish = 809
/** Seconds of a race before the boats may leave. */
export const countdown = 3
/** The wind as a needle that swings from 0 to 1 and back. It gusts while the needle is near the middle. */
export const needle = (seconds: number) => 1 - Math.abs(seconds % 3.2 / 1.6 - 1)
const gusts = (seconds: number) => Math.abs(needle(seconds) - .5) <= .15

/** What a boat asks of the race it is in. */
export class Cup extends Node.Contract<Cup, {
  /** Seconds since the race began. */
  readonly time: Effect.Effect<number>
  /** The boats are on their way: the countdown is over and nobody has won. */
  readonly sailing: Effect.Effect<boolean>
}>()("WindwardCup") {}

export class Boat extends Node.Service<Boat>()("Boat", {
  make: Effect.fnUntraced(function*({ side, slot }: { readonly side: Side; readonly slot: number }) {
    const place = yield* Node2D.place({ x: start, y: side === "red" ? 216 : 333 })
    const speed = yield* Node.state(0)
    const player = Effect.map(Player.all, all => all.find(it => it.slot === slot)?.id)
    /** The sail fills again before the next pull. */
    const trim = yield* Node.timer("600 millis")

    yield* Node.connect(Player.anyone.pressed(Pad.Trim), Effect.fnUntraced(function*({ by }) {
      const cup = yield* Cup
      if (by !== (yield* player) || (yield* trim.left) > 0 || !(yield* cup.sailing)) return
      yield* speed.set(gusts(yield* cup.time) ? 220 : 105)
      yield* trim.start()
    }))
    yield* Node.process(Effect.gen(function*() {
      if (!(yield* (yield* Cup).sailing)) return
      const dt = yield* Node.delta, now = Math.max(21, yield* speed.get)
      yield* place.update(at => ({ ...at, x: at.x + now * dt }))
      yield* speed.set(now - 315 * dt)
    }))
    return {
      side, player, speed: speed.get, trimming: trim.left, tick: Node.tick,
      /** How much of the way it has come, from zero to one or a little more. */
      sailed: Effect.map(place.get, at => (at.x - start) / (finish - start))
    }
  })
}) {}

/** Sails for a player who is not there: the opponent of a race alone, or a skipper who lost the link. */
class Autopilot extends Node.Service<Autopilot>()("Autopilot", {
  make: Input.drive(Pad, Effect.gen(function*() {
    if (yield* Player.here) return undefined
    return { Trim: (yield* Node.tick) % 38 === 0 }
  }))
}) {}

export const WindwardCup = Node.implement(Cup, {
  make: Effect.fnUntraced(function*() {
    const time = yield* Node.state(0)
    const winner = yield* Node.state<"" | Side | "tie">("")
    const boats = yield* Effect.forEach(sides, (side, slot) => Boat.add(side, { side, slot }))
    yield* Player.each("Autopilots", Autopilot)

    // The boats move after the race has looked at them, so both have made the same way when one of them has won.
    yield* Node.process(Effect.gen(function*() {
      if ((yield* winner.get) !== "") return
      const dt = yield* Node.delta, [red = 0, blue = 0] = yield* Effect.forEach(boats, boat => boat.sailed)
      yield* time.update(now => now + dt)
      if (Math.max(red, blue) >= 1) yield* winner.set(red === blue ? "tie" : red > blue ? "red" : "blue")
    }))
    return {
      time: time.get, winner: winner.get, boats,
      sailing: Effect.map(Effect.all([time.get, winner.get]), ([time, winner]) => time >= countdown && winner === "")
    }
  })
})

export const CupGame = Node.simulation(WindwardCup, { input: [Pad], players: sides.length, rate: 30 })
