import { Message, Scene } from "arcadekit"
import { Schema } from "effect"
import { Pilot } from "./controls.ts"
import { halfWidth, laps, length, padHalfWidth, pads, turn } from "./course.ts"

// Progress along the centre line is cumulative, including for lapped rivals.
// Only the track lookup and renderer wrap it back to a point on the circuit.
const craft = Schema.Struct({ distance: Schema.Finite, x: Schema.Finite, speed: Schema.Finite })
type Craft = typeof craft.Type

const state = Schema.Struct({
  ...craft.fields,
  ticks: Schema.Int,
  lean: Schema.Finite,
  charge: Schema.Finite,
  boost: Schema.Int,
  hit: Schema.Int,
  rivals: Schema.Array(craft),
  splits: Schema.Array(Schema.Int),
  finished: Schema.Boolean
})
export type RaceState = typeof state.Type

const limit = halfWidth - 2
const finish = laps * length
export const cruiseSpeed = 110
export const boostSpeed = 155
export const impactTicks = 24
const rechargeTicks = 8 * 60

export class Boosted extends Message.make("Boosted") {}
export class Impact extends Message.make("Impact") {}
export class Countdown extends Message.make("Countdown", { seconds: Schema.Int }) {}
export class Finished extends Message.make("Finished", { ticks: Schema.Int, place: Schema.Int }) {}

export const Race = Scene.simulation({
  name: "Race",
  input: Pilot,
  model: state,
  shares: ({ model }) => model,
  emits: [Countdown, Boosted, Impact, Finished],
  invariants: {
    OnTrack: ({ model }) => Math.abs(model.x) <= limit,
    Battery: ({ model }) => model.charge >= 0 && model.charge <= 1,
    FinishLine: ({ model }) => model.finished === (model.splits.length === laps)
  }
})

export function place(model: RaceState) {
  return 1 + model.rivals.filter(r => r.distance > model.distance).length
}

function approach(value: number, target: number, step: number) {
  return value + Math.max(-step, Math.min(step, target - value))
}

// Stagger the grid. Each pilot has a preferred side, pace and straight-line
// sprint. They aim into the next bend and leave room for a pass alongside.
const grid = [
  { lane: -5, start: 12, pace: 105 },
  { lane: 5, start: 16, pace: 119 },
  { lane: -4, start: 28, pace: 101 },
  { lane: 6, start: 32, pace: 113 },
  { lane: 0, start: 45, pace: 109 }
]

function driveRival(rival: Craft, index: number, player: Craft, dt: number): Craft {
  const { lane, pace } = grid[index]!
  const bend = turn(rival.distance + 40)
  const sprint = (rival.distance + index * 135) % 680 < 155
  const target = pace + (sprint ? 19 : 0) - 790 * Math.abs(bend)
  const speed = approach(rival.speed, target, 44 * dt)
  const gap = Math.abs(rival.distance - player.distance) % length
  const passing = Math.min(gap, length - gap) < 18
  const side = rival.x < player.x ? -1 : 1
  const line = Math.max(-8, Math.min(8, lane + 325 * bend))
  const aim = passing && Math.abs(line - player.x) < 5 ? player.x + side * 5 : line
  const x = approach(rival.x, Math.max(-9, Math.min(9, aim)), 8 * dt)
  return { x, speed, distance: rival.distance + speed * dt }
}

function fly(model: RaceState, steer: number, brake: boolean, dt: number) {
  const boosting = model.boost > 0
  const target = brake ? 48 : boosting ? boostSpeed : cruiseSpeed
  const acceleration = brake && model.speed > target ? 86 : boosting && !brake ? 95 : 39
  let speed = approach(model.speed, target, acceleration * dt)

  // Smoothing the stick also gives a short drift after releasing a key.
  // Centrifugal slip rises with speed squared, so braking tightens a line.
  const bend = turn(model.distance)
  let lean = approach(model.lean, steer, 8 * dt)
  const slip = speed * speed * bend * 0.055
  // The rail deflects the craft toward the centre during the impact flash.
  const rebound = Math.sign(model.x) * model.hit * 0.35
  let x = model.x + (lean * 21 - slip - rebound) * dt
  let hit = Math.max(0, model.hit - 1)
  let boost = Math.max(0, model.boost - 1)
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
  const distance = Math.min(finish, model.distance + (speed * dt) / (1 - x * bend))
  const lapStart = model.splits.length * length
  // Refill in whole ticks so full charge is reachable on the exact boundary.
  let energy = Math.round(model.charge * rechargeTicks) + (boosting ? 0 : 1)
  for (const pad of pads) {
    const line = lapStart + pad.distance
    if (model.distance < line && distance >= line && Math.abs(x - pad.x) <= padHalfWidth) {
      boost = Math.max(boost, 42)
      energy += rechargeTicks / 4
    }
  }
  const charge = Math.min(1, energy / rechargeTicks)
  return { distance, speed, x, lean, boost, charge, hit }
}

export const RaceLogic = Race.logic({
  init: () => ({
    ticks: -180,
    distance: 0,
    x: 0,
    lean: 0,
    speed: 0,
    charge: 1,
    boost: 0,
    hit: 0,
    splits: [],
    finished: false,
    rivals: grid.map(({ lane, start }) => ({ x: lane, distance: start, speed: 0 }))
  }),
  on: {
    Boost: $ => {
      const m = $.model
      if (m.ticks < 0 || m.finished || m.charge < 1) return $
      return $.evolve({ charge: 0, boost: 90 }).emit(new Boosted())
    }
  },
  step($) {
    const { model, input, dt } = $
    if (model.finished) return $
    const ticks = model.ticks + 1
    if (model.ticks < 0) {
      const wait = $.evolve({ ticks })
      return ticks % 60 === 0 ? wait.emit(new Countdown({ seconds: -ticks / 60 })) : wait
    }

    const steer = Number(input.Right) - Number(input.Left) || input.Steer
    const pilot = fly(model, steer, input.Brake, dt)
    const rivals = model.rivals.map((r, index) => driveRival(r, index, model, dt))
    let splits = model.splits
    if (pilot.distance >= (splits.length + 1) * length) {
      const lapStart = splits.reduce((total, lap) => total + lap, 0)
      splits = [...splits, ticks - lapStart]
    }
    const finished = splits.length === laps
    const next = { ...pilot, rivals, ticks, splits, finished }
    const result = $.set(next)
    if (finished) return result.emit(new Finished({ ticks, place: place(next) }))
    if (pilot.hit === impactTicks) return result.emit(new Impact())
    return pilot.boost > model.boost ? result.emit(new Boosted()) : result
  }
})
