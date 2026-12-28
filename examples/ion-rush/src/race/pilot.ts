import { Input, Node } from "arcadekit"
import { Effect } from "effect"
import { battery, boostSpeed, burst, cruiseSpeed } from "./boost.ts"
import { Pilot as Controls } from "./controls.ts"
import { impactTicks, limit } from "./contacts.ts"
import { laps, length, turn } from "./course.ts"
import { approach, Boosted, type Flight, Race } from "./craft.ts"

const finish = laps * length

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

type Commands = Input.Values<typeof Controls>

function throttle({ Accelerate, Brake }: Commands) {
  return Accelerate && !Brake
}

function fly(craft: Flight, input: Commands, dt: number) {
  const powered = throttle(input)
  const boosting = craft.boost > 0
  // Lift or brake to cut thrust immediately. An active boost still counts down.
  let speed = powered
    ? approach(craft.speed, boosting ? boostSpeed : cruiseSpeed, (boosting ? 95 : 39) * dt)
    : approach(craft.speed, 0, (input.Brake ? 86 : 18) * dt)
  let hit = Math.max(0, craft.hit - 1)
  if (speed === 0) return { distance: craft.distance, speed, x: craft.x, lean: 0, hit, kick: 0, powered }

  // Steering ramps up with forward speed and keeps a short drift on release.
  // Centrifugal slip rises with speed squared, so braking tightens a line.
  const steer = Number(input.Right) - Number(input.Left) || input.Steer
  const bend = turn(craft.distance)
  let lean = approach(craft.lean, steer, 8 * dt)
  const slip = speed * speed * bend * 0.055
  // The rail deflects the craft toward the centre during the impact flash.
  const rebound = Math.sign(craft.x) * craft.hit * 0.35
  let x = craft.x + (lean * Math.min(21, speed) - slip - rebound + craft.kick) * dt
  let kick = approach(craft.kick, 0, 54 * dt)
  if (Math.abs(x) > limit) {
    x = Math.sign(x) * limit
    kick = 0
    if (!hit) {
      hit = impactTicks
      lean = -Math.sign(x) * 0.85
      speed *= 0.58
    }
  }

  // The inside of a turn is shorter.
  const distance = craft.distance + (speed * dt) / (1 - x * bend)
  return { distance, speed, x, lean, hit, kick, powered }
}

// Count pad and lap crossings on the path corrected by the contact solver.
function score(before: Flight, { powered, ...motion }: ReturnType<typeof fly>, ticks: number): Flight {
  const distance = Math.min(finish, motion.distance)
  const power = battery(before.distance, { ...motion, charge: before.charge, boost: before.boost }, powered)
  let splits = before.splits
  if (distance >= (splits.length + 1) * length) {
    const elapsed = splits.reduce((total, lap) => total + lap, 0)
    splits = [...splits, ticks - elapsed]
  }
  return {
    ...motion,
    ...power,
    distance,
    boost: motion.hit === impactTicks ? 0 : power.boost,
    splits,
    finished: splits.length === laps
  }
}

// The craft a player flies. It owns how it flies, its battery and its laps.
export class Pilot extends Node.Service<Pilot>()("Pilot", {
  make: Effect.gen(function* () {
    // These numbers change together, so they are one value.
    const flight = yield* Node.state(grounded)

    yield* Node.connect(
      Input.pressed(Controls.Boost),
      Effect.fn(function* () {
        const race = yield* Race
        const { charge, finished } = yield* flight.get
        if ((yield* race.clock) < 0 || finished || charge < 1 || !throttle(yield* Input.read(Controls))) return
        yield* flight.update(now => ({ ...now, ...burst }))
        yield* Node.announce(new Boosted())
      })
    )

    const steer = Effect.fn(function* (before: Flight, dt: number) {
      return fly(before, yield* Input.read(Controls), dt)
    })
    const commit = (before: Flight, motion: ReturnType<typeof fly>, ticks: number) => {
      const next = score(before, motion, ticks)
      return Effect.as(flight.set(next), next)
    }
    return { flight: flight.get, steer, commit }
  })
}) {}
