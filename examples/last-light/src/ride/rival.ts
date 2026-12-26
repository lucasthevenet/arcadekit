import { Node } from "arcadekit"
import { Effect } from "effect"
import type { Course } from "../road/courses.ts"
import { clamp, smooth } from "../road/road.ts"
import { body } from "./contact.ts"
import { Ride, type Moment, type Rider } from "./contract.ts"
import { pilot, type Obstacle } from "./pilot.ts"
import { planOf } from "./plans.ts"
import { coast, skate, tumble } from "./skate.ts"

const efforts = [0, 0.15, 0.3, 0.45, 0.6, 0.8, 1]
/** Metres between two rows of a timetable. */
const row = 8
/** Where the rival rides when he has the road for himself. */
const lane = 1.1
/** Where he stands in the end: metres right of the middle, and beyond the place of the player. */
const resting = { u: -0.2, apart: 4 }

export function skater(s: number, u: number, v: number): Rider {
  return {
    s, u, v, vu: 0, steer: 0, tuck: 0, slide: 0, side: 1, held: 0, tapped: 0, carve: 0, lean: 0, strain: 0, sway: 0,
    pushed: 0, leaned: null, fallen: null, finished: null
  }
}

interface Timetable {
  /** Seconds from one metre to another at one of the `efforts`, on an empty road. */
  readonly between: (effort: number, from: number, to: number) => number
  readonly total: (effort: number) => number
}

const timetables = new Map<Course, Timetable>()

/** Ride the road alone once with every effort and write down the times. The rules are the same, so they come true. */
export function study(course: Course): Timetable {
  const known = timetables.get(course)
  if (known) return known
  const { start } = planOf(course)
  const first = course.start + start.gap
  const count = Math.ceil((course.finish - first) / row) + 1
  const times = efforts.map(effort => {
    const passed = new Float64Array(count)
    let r = skater(first, start.rival, start.speed)
    let time = 0
    for (let i = 1; i < count; i++) {
      while (r.s < first + i * row) {
        r = skate(course.road, r, pilot(course.road, r, { effort, lane, obstacles: [] }), 1 / 60)
        time += 1 / 60
      }
      passed[i] = time - (r.s - first - i * row) / r.v
    }
    return passed
  })
  const at = (effort: number, s: number) => {
    const f = clamp((s - first) / row, 0, count - 1.001)
    const i = Math.floor(f)
    const passed = times[effort]!
    return passed[i]! + (passed[i + 1]! - passed[i]!) * (f - i)
  }
  const table: Timetable = {
    between: (effort, from, to) => at(effort, to) - at(effort, from),
    total: effort => at(effort, course.finish)
  }
  timetables.set(course, table)
  return table
}

/** The effort at which something that shrinks with effort comes to `goal`. */
function solve(goal: number, value: (index: number) => number) {
  let slow = value(0)
  if (goal >= slow) return 0
  for (let i = 1; i < efforts.length; i++) {
    const fast = value(i)
    if (goal >= fast) {
      const share = (slow - goal) / Math.max(1e-6, slow - fast)
      return efforts[i - 1]! + (efforts[i]! - efforts[i - 1]!) * share
    }
    slow = fast
  }
  return 1
}

/** Metres ahead at which the rival starts to look over his shoulder, and the seconds he waits at most. */
const patience = { from: 40, perMetre: 0.075, most: 7 }

/**
 * How hard the rival tries, 0 to 1. He means to reach the line in `goal` seconds, leads by a second in the middle of
 * the road and gives it back towards the end, and he waits for a player who has fallen far behind.
 */
export function effortOf(course: Course, rival: Rider, player: Rider, goal: number, clock: number) {
  const table = study(course)
  const share = (rival.s - course.start) / (course.finish - course.start)
  const usual = solve(goal, table.total)
  const [i, rest] = [Math.min(efforts.length - 2, Math.max(0, efforts.findIndex(e => e >= usual) - 1)), course.finish]
  const blend = (usual - efforts[i]!) / (efforts[i + 1]! - efforts[i]!)
  const plan = (from: number, to: number) =>
    table.between(i, from, to) * (1 - blend) + table.between(i + 1, from, to) * blend

  // Whoever rides carefully anyway has little in reserve to give back.
  const lead = 1.2 * clamp(2.5 * usual, 0.1, 1) * smooth(0.04, 0.25, share) * (1 - smooth(0.5, 0.88, share))
  const wait = clamp((rival.s - player.s - patience.from) * patience.perMetre, 0, patience.most)
  const next = Math.min(course.finish, rival.s + 130)
  const due = goal - plan(next, rest) - lead + wait
  return solve(due - clock, index => table.between(index, rival.s, next))
}

/** Remy. He rides by the same rules as the player, and only his hands know the road. */
export class Rival extends Node.Service<Rival>()("Rival", {
  make: Effect.fnUntraced(function* (start: Rider) {
    const rider = yield* Node.state(start)
    const move = Effect.fnUntraced(function* (hazards: readonly Obstacle[], other: Rider, { from, dt }: Moment) {
      const { course, goal } = yield* Ride
      const { road, stop } = course
      const r = yield* rider.get
      if (r.fallen) return tumble(road, r, dt)
      if (r.finished !== null) return coast(road, r, stop + resting.apart, resting.u, dt)
      const effort = effortOf(course, r, other, goal, from)
      return skate(road, r, pilot(road, r, { effort, lane, obstacles: [...hazards, body(other)] }), dt)
    })
    return { rider: rider.get, place: rider.set, move }
  })
}) {}
