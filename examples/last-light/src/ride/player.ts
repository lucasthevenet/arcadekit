import { Node, Player as Seat } from "arcadekit"
import { Effect } from "effect"
import { clamp, smooth } from "../road/road.ts"
import { body } from "./contact.ts"
import { Ride, type Moment, type Rider } from "./contract.ts"
import { Skater } from "./controls.ts"
import { pilot, type Obstacle } from "./pilot.ts"
import { planOf } from "./plans.ts"
import { coast, skate, tumble, type Hands } from "./skate.ts"

const seat = Seat.Id.make("0")
/** Where he stands in the end, in metres right of the middle. */
const resting = 1.2
const demo = { effort: 0.35, lane: 1.8 }

/** The skater a player steers. A demo steers itself, and a beginner is helped through the first bend. */
export class Player extends Node.Service<Player>()("Player", {
  make: Effect.fnUntraced(function* (start: Rider) {
    const rider = yield* Node.state(start)
    const glass = yield* Node.state(false)
    yield* Node.connect(Node.pressed(Skater.Touch, seat), () => glass.set(true))
    yield* Node.connect(Node.pressed(Skater.Tuck, seat), () => glass.set(false))

    /** Where the board carries him in this tick, before he meets anybody. */
    const move = Effect.fnUntraced(function* (hazards: readonly Obstacle[], other: Rider, { dt }: Moment) {
      const ride = yield* Ride
      const { road, stop } = ride.course
      const input = yield* Node.input(Skater, seat)
      const r = yield* rider.get
      const glide = (yield* glass.get) && input.Steer === 0
      yield* glass.set(glide)
      if (r.fallen) return tumble(road, r, dt)
      if (r.finished !== null) return coast(road, r, stop, resting, dt)

      const { guided } = planOf(ride.course)
      const help = ride.beginner ? 1 - smooth(guided[0], guided[1], r.s) : 0
      const guide = () => pilot(road, r, { ...demo, obstacles: [...hazards, body(other)] })
      function hands(): Hands {
        if (ride.demo) return guide()
        const steer = Number(input.Right) - Number(input.Left) || input.Steer
        const tuck = input.Tuck || (glide && !input.Left && !input.Right && !input.Slide) ? 1 : 0
        const own = { steer, tuck, slide: input.Slide }
        return help > 0 ? { ...own, steer: clamp((1 - 0.45 * help) * steer + 0.8 * help * guide().steer, -1, 1) } : own
      }
      return skate(road, r, hands(), dt, help)
    })
    return { rider: rider.get, place: rider.set, glass: glass.get, move }
  })
}) {}
