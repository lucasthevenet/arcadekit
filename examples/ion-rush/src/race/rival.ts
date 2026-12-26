import { Node } from "arcadekit"
import { Effect } from "effect"
import { gap, limit } from "./contacts.ts"
import { turn } from "./course.ts"
import { approach, type Craft } from "./craft.ts"

// Stagger the grid. Each pilot has a preferred side, pace and straight-line
// sprint. They aim into the next bend and leave room for a pass alongside.
export const grid = [
  { lane: -5, start: 12, pace: 105 },
  { lane: 5, start: 16, pace: 119 },
  { lane: -4, start: 28, pace: 101 },
  { lane: 6, start: 32, pace: 113 },
  { lane: 0, start: 45, pace: 109 }
]

// Give the player room. When queued behind another AI, pick a passing
// side with enough space for both hulls and hold it until the noses clear.
function racingLine(rival: Craft, line: number, pilot: Craft, field: readonly Craft[]) {
  function pass(other: Craft, ahead: number) {
    const side = rival.x < other.x ? -5 : 5
    // Change sides only while behind. Turning across a wing once alongside
    // would pin the two racers against the outside rail.
    return ahead > 3 && Math.abs(other.x + side) > 9 ? other.x - side : other.x + side
  }
  const playerGap = gap(rival.distance, pilot.distance)
  if (Math.abs(playerGap) < 18 && Math.abs(line - pilot.x) < 5) return pass(pilot, playerGap)
  let aim = line
  let nearest = 9
  for (const other of field) {
    if (other === rival || Math.abs(line - other.x) >= 5) continue
    const ahead = gap(rival.distance, other.distance)
    if (ahead < -2 || ahead >= nearest) continue
    nearest = ahead
    aim = pass(other, ahead)
  }
  return aim
}

export class Rival extends Node.Service<Rival>()("Rival", {
  make: Effect.fnUntraced(function* ({ slot }: { readonly slot: number }) {
    const { lane, start, pace } = grid[slot]!
    const craft = yield* Node.state<Craft>({ x: lane, distance: start, speed: 0, kick: 0 })

    function drive(pilot: Craft, field: readonly Craft[], dt: number) {
      const rival = field[slot]!
      const bend = turn(rival.distance + 40)
      const sprint = (rival.distance + slot * 135) % 680 < 155
      const target = pace + (sprint ? 19 : 0) - 790 * Math.abs(bend)
      const speed = approach(rival.speed, target, 44 * dt)
      const line = Math.max(-8, Math.min(8, lane + 325 * bend))
      const aim = racingLine(rival, line, pilot, field)
      const steering = approach(rival.x, Math.max(-9, Math.min(9, aim)), 8 * dt)
      const x = Math.max(-limit, Math.min(limit, steering + rival.kick * dt))
      return { x, speed, distance: rival.distance + speed * dt, kick: approach(rival.kick, 0, 54 * dt) }
    }
    return { slot, craft: craft.get, drive, commit: craft.set }
  })
}) {}
