import { Node, type Player } from "arcadekit"
import { Effect } from "effect"
import { Pilot as Controls } from "./controls.ts"
import { impactTicks, limit } from "./contacts.ts"
import { laps, length, padHalfWidth, pads, turn } from "./course.ts"
import { approach, Boosted, type Flight, Race } from "./craft.ts"

const finish = laps * length
export const cruiseSpeed = 110
export const boostSpeed = 155
export { impactTicks }
const rechargeTicks = 8 * 60

const grounded: Flight = {
  distance: 0,
  x: 0,
  speed: 0,
  lean: 0,
  charge: 1,
  boost: 0,
  hit: 0,
  kick: 0,
  splits: [],
  finished: false
}

function fly(craft: Flight, steer: number, brake: boolean, dt: number) {
  const boosting = craft.boost > 0
  const target = brake ? 48 : boosting ? boostSpeed : cruiseSpeed
  const acceleration = brake && craft.speed > target ? 86 : boosting && !brake ? 95 : 39
  let speed = approach(craft.speed, target, acceleration * dt)

  // Smoothing the stick also gives a short drift after releasing a key.
  // Centrifugal slip rises with speed squared, so braking tightens a line.
  const bend = turn(craft.distance)
  let lean = approach(craft.lean, steer, 8 * dt)
  const slip = speed * speed * bend * 0.055
  // The rail deflects the craft toward the centre during the impact flash.
  const rebound = Math.sign(craft.x) * craft.hit * 0.35
  let x = craft.x + (lean * 21 - slip - rebound + craft.kick) * dt
  let kick = approach(craft.kick, 0, 54 * dt)
  let hit = Math.max(0, craft.hit - 1)
  let boost = Math.max(0, craft.boost - 1)
  if (Math.abs(x) > limit) {
    x = Math.sign(x) * limit
    kick = 0
    if (!hit) {
      hit = impactTicks
      lean = -Math.sign(x) * 0.85
      speed *= 0.58
      boost = 0
    }
  }

  // The inside of a turn is shorter.
  const distance = craft.distance + (speed * dt) / (1 - x * bend)
  return { distance, speed, x, lean, boost, hit, kick }
}

// Count pad and lap crossings on the path corrected by the contact solver.
function score(before: Flight, motion: ReturnType<typeof fly>, ticks: number): Flight {
  const distance = Math.min(finish, motion.distance)
  const lapStart = before.splits.length * length
  // Refill in whole ticks so full charge is reachable on the exact boundary.
  let energy = Math.round(before.charge * rechargeTicks) + (before.boost > 0 ? 0 : 1)
  let boost = motion.boost
  for (const pad of pads) {
    const line = lapStart + pad.distance
    if (before.distance < line && distance >= line && Math.abs(motion.x - pad.x) <= padHalfWidth) {
      boost = Math.max(boost, 42)
      energy += rechargeTicks / 4
    }
  }
  const charge = Math.min(1, energy / rechargeTicks)
  let splits = before.splits
  if (distance >= (splits.length + 1) * length) {
    const elapsed = splits.reduce((total, lap) => total + lap, 0)
    splits = [...splits, ticks - elapsed]
  }
  return { ...motion, distance, boost, charge, splits, finished: splits.length === laps }
}

// The craft a player flies. It owns how it flies, its battery and its laps.
export class Pilot extends Node.Service<Pilot>()("Pilot", {
  make: Effect.fnUntraced(function* ({ player }: { readonly player: Player.Id }) {
    // These numbers change together, so they are one value.
    const flight = yield* Node.state(grounded)

    yield* Node.connect(
      Node.pressed(Controls.Boost, player),
      Effect.fnUntraced(function* () {
        const race = yield* Race
        const { charge, finished } = yield* flight.get
        if ((yield* race.clock) < 0 || finished || charge < 1) return
        yield* flight.update(now => ({ ...now, charge: 0, boost: 90 }))
        yield* Node.announce(new Boosted())
      })
    )

    const steer = Effect.fnUntraced(function* (before: Flight, dt: number) {
      const { Steer, Left, Right, Brake } = yield* Node.input(Controls, player)
      return fly(before, Number(Right) - Number(Left) || Steer, Brake, dt)
    })
    const commit = (before: Flight, motion: ReturnType<typeof fly>, ticks: number) => {
      const next = score(before, motion, ticks)
      return Effect.as(flight.set(next), next)
    }
    return { flight: flight.get, steer, commit }
  })
}) {}
