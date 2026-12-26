import { Node } from "arcadekit"
import { Effect } from "effect"
import { length, turn } from "./course.ts"
import { approach, type Craft, Race } from "./craft.ts"

// Stagger the grid. Each pilot has a preferred side, pace and straight-line
// sprint. They aim into the next bend and leave room for a pass alongside.
export const grid = [
  { lane: -5, start: 12, pace: 105 },
  { lane: 5, start: 16, pace: 119 },
  { lane: -4, start: 28, pace: 101 },
  { lane: 6, start: 32, pace: 113 },
  { lane: 0, start: 45, pace: 109 }
]

export class Rival extends Node.Service<Rival>()("Rival", {
  make: Effect.fnUntraced(function* ({ slot }: { readonly slot: number }) {
    const { lane, start, pace } = grid[slot]!
    const craft = yield* Node.state<Craft>({ x: lane, distance: start, speed: 0 })

    yield* Node.process(
      Effect.gen(function* () {
        const race = yield* Race
        const player = yield* race.pilot
        if ((yield* race.clock) <= 0 || player.finished) return
        const { x, distance, speed } = yield* craft.get
        const dt = yield* Node.delta
        const bend = turn(distance + 40)
        const sprint = (distance + slot * 135) % 680 < 155
        const target = pace + (sprint ? 19 : 0) - 790 * Math.abs(bend)
        const gap = Math.abs(distance - player.distance) % length
        const passing = Math.min(gap, length - gap) < 18
        const side = x < player.x ? -1 : 1
        const line = Math.max(-8, Math.min(8, lane + 325 * bend))
        const aim = passing && Math.abs(line - player.x) < 5 ? player.x + side * 5 : line
        const next = approach(speed, target, 44 * dt)
        yield* craft.set({
          x: approach(x, Math.max(-9, Math.min(9, aim)), 8 * dt),
          speed: next,
          distance: distance + next * dt
        })
      })
    )
    return { slot, craft: craft.get }
  })
}) {}
