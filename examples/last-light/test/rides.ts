import { Player } from "arcadekit"
import { Story } from "arcadekit/testing"
import { Effect } from "effect"
import { Ride, type Car, type Prop, type Rider, type RideState } from "../src/ride/contract.ts"
import { RideLogic } from "../src/ride/ride.ts"
import { skater } from "../src/ride/rival.ts"
import { laneOf } from "../src/ride/traffic.ts"
import type { Road } from "../src/road/road.ts"

// Rides without a picture, for the tests.

export const me = Player.Id.make("0")
export const usual = { course: "coast", number: 1, goal: 52, demo: false, beginner: false } as const
export const open = (props: { number?: number; goal?: number; demo?: boolean; beginner?: boolean } = {}) =>
  Story.simulate(RideLogic, { roster: [me], props: { ...usual, ...props } })

export const at = (story: Story.Story) => story.model(Ride)!

/** Where the road bends hardest to the left, and to the right. */
export const sharpest = (road: Road) =>
  [-1, 1].map(way => {
    const metres = Array.from({ length: road.length - 300 }, (_, i) => i + 100)
    return metres.reduce((best, s) => (road.curvature(s) * way > road.curvature(best) * way ? s : best))
  })

/** A ride on a straight with only these cars and stones. The player begins in his lane, at 20 m/s. */
export const here = 750
export const met = (
  me_: Partial<Rider>, cars: readonly (Partial<Car> & Pick<Car, "s">)[], remy: Partial<Rider> = {},
  stones: readonly Pick<Prop, "s" | "u" | "size">[] = []
) =>
  Effect.gen(function* () {
    const story = yield* open()
    const saved = JSON.parse(story.checkpoint()) as { nodes: { path: string; model: RideState }[] }
    const node = saved.nodes.find(({ path }) => path.endsWith("Ride"))
    const placed = cars.map(({ s, direction = 1, v = 0, ...car }, id): Car => ({
      id, s, direction, v, u: laneOf(direction), cruise: v, paint: 0, meet: s + direction * 1000, brake: 0,
      passed: false, struck: false, ...car
    }))
    node!.model = {
      ...node!.model, ahead: [], cars: placed,
      props: stones.map((stone, id): Prop =>
        ({ id, kind: "stone", y: 0.9 * stone.size, vs: 0, vu: 0, vy: 0, spin: 0, resting: true, ...stone })),
      player: { ...skater(here, laneOf(1), 20), ...me_ }, rival: { ...skater(here + 130, -3, 20), ...remy }
    }
    story.restore(JSON.stringify(saved))
    return story
  })
