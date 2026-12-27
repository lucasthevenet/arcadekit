import { Node } from "arcadekit"
import { Effect } from "effect"
import { battery, type Battery, boostSpeed, burst } from "./boost.ts"
import { gap, limit } from "./contacts.ts"
import { length, pads, turn } from "./course.ts"
import { approach, type Craft } from "./craft.ts"

// The better a driver reads the road, the earlier they line up for pads.
// Pace and steering are independent of the player's position in the race.
export const grid = [
  { lane: -5, start: 12, pace: 105, setup: 67 },
  { lane: 5, start: 16, pace: 110, setup: 101 },
  { lane: -4, start: 28, pace: 100, setup: 40 },
  { lane: 6, start: 32, pace: 107, setup: 73 },
  { lane: 0, start: 45, pace: 110, setup: 90 }
]

type Opponent = Craft & Battery

// Check where the hulls will meet, including a slow or stationary ship
// just beyond the lap line. Keep to one side while the ships overlap.
function passingLine(self: Craft, line: number, traffic: readonly Craft[]) {
  const clearance = 4.8
  let left = -9,
    right = 9
  for (const other of traffic) {
    if (self === other) continue
    const ahead = gap(self.distance, other.distance)
    const closing = self.speed - other.speed
    const rear = 4 + Math.min(12, Math.max(0, -closing) * 0.3)
    const front = 8 + Math.max(0, closing) * 0.55
    if (ahead < -rear || ahead > front) continue
    const roomLeft = other.x - clearance
    const roomRight = other.x + clearance
    let passLeft = self.x < other.x
    if (ahead > 5) {
      if (roomLeft < left) passLeft = false
      else if (roomRight > right) passLeft = true
    }
    if (passLeft) right = Math.min(right, roomLeft)
    else left = Math.max(left, roomRight)
  }
  return left <= right ? Math.max(left, Math.min(right, line)) : self.x
}

export class Rival extends Node.Service<Rival>()("Rival", {
  make: Effect.fn(function* ({ slot }: { readonly slot: number }) {
    const { lane, start, pace, setup } = grid[slot]!
    const craft = yield* Node.state<Opponent>({ x: lane, distance: start, speed: 0, kick: 0, charge: 1, boost: 0 })

    const inside = (bend: number) => Math.max(-8, Math.min(8, lane * 0.65 + bend * 690))
    // Choose the pads that leave this pilot a good line through the next turn.
    const targets = pads.filter(pad => Math.abs(pad.x - inside(turn(pad.distance + 42))) < setup / 12)

    function drive(self: Opponent, traffic: readonly Craft[], dt: number) {
      const d = self.distance
      const bend = turn(d + 42)
      const at = d % length
      const pad = pads.find(p => p.distance > at) ?? pads[0]!
      const toPad = gap(at, pad.distance)
      // Stay in the grid lanes through the launch, leaving room for a boost.
      const line = d < 90 ? lane : toPad < setup && targets.includes(pad) ? pad.x : inside(bend)
      const aim = passingLine(self, line, traffic)

      // Save a full cell for clear road on the exit of a bend. Burning
      // it just before a pad would waste the free burst.
      const clear = Math.abs(aim - line) < 1 && Math.abs(bend) < 0.003 && toPad > 135
      const fire = self.charge === 1 && !self.boost && self.speed > 80 && clear
      const { charge, boost } = fire ? burst : self
      const target = boost ? boostSpeed : pace - Math.abs(bend) * 820
      const speed = approach(self.speed, target, (boost ? 95 : 44) * dt)
      const steering = approach(self.x, aim, 15 * dt)
      const x = Math.max(-limit, Math.min(limit, steering + self.kick * dt))
      const distance = d + (speed * dt) / (1 - x * turn(d))
      return { x, speed, distance, kick: approach(self.kick, 0, 54 * dt), charge, boost }
    }

    const commit = (next: Opponent) => craft.update(before => ({ ...next, ...battery(before.distance, next) }))
    return { slot, craft: craft.get, drive, commit }
  })
}) {}
