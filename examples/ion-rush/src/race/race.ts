import { Message, Scene } from "arcadekit"
import { Schema } from "effect"
import { Pilot } from "./controls.ts"
import { contact, craft, gap, impactTicks, limit, resolveContacts, type Craft } from "./contacts.ts"
import { laps, length, padHalfWidth, pads, turn } from "./course.ts"

export { impactTicks }

// Progress along the centre line is cumulative, including for lapped rivals.
// Wrap only for physical proximity and rendering, never for the standings.
const state = Schema.Struct({
  ...craft.fields,
  ticks: Schema.Int,
  lean: Schema.Finite,
  charge: Schema.Finite,
  boost: Schema.Int,
  hit: Schema.Int,
  rivals: Schema.Array(craft),
  contacts: Schema.Array(contact),
  splits: Schema.Array(Schema.Int),
  finished: Schema.Boolean
})
export type RaceState = typeof state.Type

const finish = laps * length
export const cruiseSpeed = 110
export const boostSpeed = 155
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
    OnTrack: ({ model }) => Math.abs(model.x) <= limit && model.rivals.every(r => Math.abs(r.x) <= limit),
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

// Give the player room. When queued behind another AI, pick a passing
// side with enough space for both hulls and hold it until the noses clear.
function racingLine(rival: Craft, line: number, model: RaceState) {
  function pass(other: Craft, ahead: number) {
    const side = rival.x < other.x ? -5 : 5
    // Change sides only while behind. Turning across a wing once alongside
    // would pin the two racers against the outside rail.
    return ahead > 3 && Math.abs(other.x + side) > 9 ? other.x - side : other.x + side
  }
  const playerGap = gap(rival.distance, model.distance)
  if (Math.abs(playerGap) < 18 && Math.abs(line - model.x) < 5) return pass(model, playerGap)
  let aim = line
  let nearest = 9
  for (const other of model.rivals) {
    if (other === rival || Math.abs(line - other.x) >= 5) continue
    const ahead = gap(rival.distance, other.distance)
    if (ahead < -2 || ahead >= nearest) continue
    nearest = ahead
    aim = pass(other, ahead)
  }
  return aim
}

function driveRival(rival: Craft, index: number, model: RaceState, dt: number): Craft {
  const { lane, pace } = grid[index]!
  const bend = turn(rival.distance + 40)
  const sprint = (rival.distance + index * 135) % 680 < 155
  const target = pace + (sprint ? 19 : 0) - 790 * Math.abs(bend)
  const speed = approach(rival.speed, target, 44 * dt)
  const line = Math.max(-8, Math.min(8, lane + 325 * bend))
  const aim = racingLine(rival, line, model)
  const steering = approach(rival.x, Math.max(-9, Math.min(9, aim)), 8 * dt)
  const x = Math.max(-limit, Math.min(limit, steering + rival.kick * dt))
  return { x, speed, distance: rival.distance + speed * dt, kick: approach(rival.kick, 0, 54 * dt) }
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
  let x = model.x + (lean * 21 - slip - rebound + model.kick) * dt
  let kick = approach(model.kick, 0, 54 * dt)
  let hit = Math.max(0, model.hit - 1)
  let boost = Math.max(0, model.boost - 1)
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
  const distance = model.distance + (speed * dt) / (1 - x * bend)
  return { distance, speed, x, lean, boost, hit, kick }
}

// Read the corrected path so contacts cannot double-trigger or skip a pad.
function recharge(model: RaceState, pilot: ReturnType<typeof fly>) {
  const lapStart = model.splits.length * length
  // Refill in whole ticks so full charge is reachable on the exact boundary.
  let energy = Math.round(model.charge * rechargeTicks) + (model.boost > 0 ? 0 : 1)
  for (const pad of pads) {
    const line = lapStart + pad.distance
    if (model.distance < line && pilot.distance >= line && Math.abs(pilot.x - pad.x) <= padHalfWidth) {
      pilot.boost = Math.max(pilot.boost, 42)
      energy += rechargeTicks / 4
    }
  }
  return Math.min(1, energy / rechargeTicks)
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
    kick: 0,
    contacts: [],
    splits: [],
    finished: false,
    rivals: grid.map(({ lane, start }) => ({ x: lane, distance: start, speed: 0, kick: 0 }))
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
    const contacts = resolveContacts([model, ...model.rivals], [pilot, ...rivals], model.contacts, dt)
    pilot.distance = Math.min(finish, pilot.distance)
    const charge = recharge(model, pilot)
    let splits = model.splits
    if (pilot.distance >= (splits.length + 1) * length) {
      const lapStart = splits.reduce((total, lap) => total + lap, 0)
      splits = [...splits, ticks - lapStart]
    }
    const finished = splits.length === laps
    const next = { ...pilot, charge, rivals, contacts, ticks, splits, finished }
    let result = $.set(next)
    if (finished) return result.emit(new Finished({ ticks, place: place(next) }))
    const bump = contacts.some(c => c.a === 0 && c.ticks === impactTicks)
    if (pilot.hit === impactTicks || bump) result = result.emit(new Impact())
    return pilot.boost > model.boost ? result.emit(new Boosted()) : result
  }
})
