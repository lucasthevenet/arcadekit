import { Node, type Player } from "arcadekit"
import { Effect } from "effect"
import { Pilot as Controls } from "./controls.ts"
import { halfWidth, laps, length, padHalfWidth, pads, turn } from "./course.ts"
import { approach, Boosted, Finished, type Flight, Impact, Race } from "./craft.ts"

const limit = halfWidth - 2
const finish = laps * length
export const cruiseSpeed = 110
export const boostSpeed = 155
export const impactTicks = 24
const rechargeTicks = 8 * 60

const grounded: Flight = {
  distance: 0,
  x: 0,
  speed: 0,
  lean: 0,
  charge: 1,
  boost: 0,
  hit: 0,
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
  let x = craft.x + (lean * 21 - slip - rebound) * dt
  let hit = Math.max(0, craft.hit - 1)
  let boost = Math.max(0, craft.boost - 1)
  if (Math.abs(x) > limit) {
    x = Math.sign(x) * limit
    if (!hit) {
      hit = impactTicks
      lean = -Math.sign(x) * 0.85
      speed *= 0.58
      boost = 0
    }
  }

  // The inside of a turn is shorter. Check crossing of the pad centre once,
  // rather than awarding energy on every tick spent above the same pad.
  const distance = Math.min(finish, craft.distance + (speed * dt) / (1 - x * bend))
  const lapStart = craft.splits.length * length
  // Refill in whole ticks so full charge is reachable on the exact boundary.
  let energy = Math.round(craft.charge * rechargeTicks) + (boosting ? 0 : 1)
  for (const pad of pads) {
    const line = lapStart + pad.distance
    if (craft.distance < line && distance >= line && Math.abs(x - pad.x) <= padHalfWidth) {
      boost = Math.max(boost, 42)
      energy += rechargeTicks / 4
    }
  }
  const charge = Math.min(1, energy / rechargeTicks)
  return { distance, speed, x, lean, boost, charge, hit }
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

    yield* Node.process(
      Effect.gen(function* () {
        const race = yield* Race
        const ticks = yield* race.clock
        const before = yield* flight.get
        if (ticks <= 0 || before.finished) return
        const { Steer, Left, Right, Brake } = yield* Node.input(Controls, player)
        const next = fly(before, Number(Right) - Number(Left) || Steer, Brake, yield* Node.delta)
        const lapped = next.distance >= (before.splits.length + 1) * length
        const lapStart = before.splits.reduce((total, lap) => total + lap, 0)
        const splits = lapped ? [...before.splits, ticks - lapStart] : before.splits
        const finished = splits.length === laps
        yield* flight.set({ ...next, splits, finished })
        if (finished) yield* Node.announce(new Finished({ ticks, place: yield* race.place }))
        else if (next.hit === impactTicks) yield* Node.announce(new Impact())
        else if (next.boost > before.boost) yield* Node.announce(new Boosted())
      })
    )
    return { flight: flight.get }
  })
}) {}
