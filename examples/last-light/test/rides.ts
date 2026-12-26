import { Node, Player } from "arcadekit"
import { Story } from "arcadekit/testing"
import { Effect, Random } from "effect"
import { Ride, type Car, type Prop, type Rider, type RideProps } from "../src/ride/contract.ts"
import { begin, RideGame, road, rules, type Start } from "../src/ride/ride.ts"
import { skater } from "../src/ride/rival.ts"
import { laneOf } from "../src/ride/traffic.ts"
import type { Road } from "../src/road/road.ts"

// Rides without a picture, for the tests.

export const me = Player.Id.make("0")
export const usual = { course: "coast", number: 1, goal: 52, demo: false, beginner: false } as const
export const open = (props: Partial<RideProps> = {}) =>
  Story.simulate(RideGame, { roster: [me], props: { ...usual, ...props } })
/** A ride that was opened with whatever props. */
export type RideStory = Omit<Effect.Success<ReturnType<typeof open>>, "state">

export const at = (story: RideStory) => story.read(ride => ride.state)

/** Where the road bends hardest to the left, and to the right. */
export const sharpest = (road: Road) =>
  [-1, 1].map(way => {
    const metres = Array.from({ length: road.length - 300 }, (_, i) => i + 100)
    return metres.reduce((best, s) => (road.curvature(s) * way > road.curvature(best) * way ? s : best))
  })

/** The usual ride with other people and things on the road. */
const Placed = Node.implement(Ride, {
  make: Effect.fnUntraced(function* (placed: Partial<Start>) {
    return yield* road(usual, { ...begin(usual.course, usual.number, yield* Random.next), ...placed })
  })
})

/** A ride on a straight with only these cars and stones. The player begins in his lane, at 20 m/s. */
export const here = 750
export const met = (
  me_: Partial<Rider>, cars: readonly (Partial<Car> & Pick<Car, "s">)[], remy: Partial<Rider> = {},
  stones: readonly Pick<Prop, "s" | "u" | "size">[] = []
) =>
  Story.simulate(Node.simulation(Placed, rules), {
    roster: [me],
    props: {
      ahead: [],
      cars: cars.map(({ s, direction = 1, v = 0, ...car }, id): Car => ({
        id, s, direction, v, u: laneOf(direction), cruise: v, paint: 0, meet: s + direction * 1000, brake: 0,
        passed: false, struck: false, ...car
      })),
      props: stones.map((stone, id): Prop =>
        ({ id, kind: "stone", y: 0.9 * stone.size, vs: 0, vu: 0, vy: 0, spin: 0, resting: true, ...stone })),
      player: { ...skater(here, laneOf(1), 20), ...me_ },
      rival: { ...skater(here + 130, -3, 20), ...remy }
    }
  })
