import { courses, type Course } from "../road/courses.ts"
import { clamp, smooth } from "../road/road.ts"
import { random } from "../world/noise.ts"
import { collide, force, trips } from "./contact.ts"
import {
  Advised, Bumped, Cleared, Crashed, Finished, Overtook, Passed, Ride, Warned, type Car, type Cause, type Rider, type RideState
} from "./contract.ts"
import { forget, meet, shoved } from "./crash.ts"
import { pilot, type Obstacle } from "./pilot.ts"
import { planOf } from "./plans.ts"
import { effortOf, lane, skater, study } from "./rival.ts"
import { bonus, chained, early, link, passed, slidden } from "./score.ts"
import { brink, coast, drift, fall, gripOf, restOf, skate, tumble, type Hands } from "./skate.ts"
import { carBody, draw, drive, enter, riderBody, stays } from "./traffic.ts"
import { begins, obstaclesOf, prepare, strike, tidy, type Trip } from "./works.ts"

/** Ticks a fall is shown before the picture stands still. */
export const watched = 276
/** How fast the world still moves once the line is well behind. */
export const slowWorld = 0.24
/** Where the player stands in the end, and how far beyond the rival does. */
const resting = { player: 1.2, rival: -0.2, apart: 4 }
const demo = { effort: 0.35, lane: 1.8 }

type News = InstanceType<
  | typeof Passed | typeof Overtook | typeof Cleared | typeof Warned
  | typeof Advised | typeof Bumped | typeof Crashed | typeof Finished
>

/**
 * A rider as the others see him. Somebody who fell may lie across the road and a little beside the place that the rules
 * know, and while he still slides, whoever comes sees him as if he lay there already.
 */
const body = (r: Rider): Obstacle =>
  ({ s: r.s, u: r.u, v: r.fallen ? 0 : r.v, half: r.fallen ? 2.4 : 0.9, long: 1, soft: !r.fallen })

/**
 * What the driver of a car sees of a rider. Nobody drives past somebody who fell, on either side of the road, and who
 * comes the other way may still slide a long way.
 */
function hindrance(r: Rider, car: Car): Obstacle {
  if (!r.fallen) return { ...body(r), half: 1.3 }
  const meets = car.direction < 0 && car.s > r.s
  return { s: meets ? restOf(r) : r.s, u: r.u, v: meets ? 0 : drift(r), half: 2 * brink, long: 2 }
}

/** The bend that this pose will not hold is over at this metre, or null while there is none within a second. */
function trouble(course: Course, r: Rider, warned: number) {
  if (r.slide > 0.5) return null
  for (const seconds of [0.45, 0.7, 0.95]) {
    let s = r.s + r.v * seconds
    const need = r.v * r.v * Math.abs(course.road.curvature(s))
    if (s < warned || need < 1.12 * gripOf(r.tuck, 0, need)) continue
    while (s < course.finish && Math.abs(course.road.curvature(s)) > 0.004) s += 4
    return s
  }
  return null
}

/** What went wrong at the edge of the road. A bend taken too fast may let go only after its end. */
function adviceOf(course: Course, r: Rider, cause: Cause) {
  const bend = [0, 15, 30].map(back => course.road.curvature(r.s - back)).find(k => Math.abs(k) >= 0.003) ?? 0
  if (cause !== "edge" || bend === 0) return "none"
  return bend * r.u < 0 ? "fast" : "cut"
}

/** Seconds at the line, worked out between the two ticks around it. */
function arrive(course: Course, before: Rider, now: Rider, clock: number, dt: number): Rider {
  if (now.finished !== null || now.fallen || now.s < course.finish) return now
  return { ...now, finished: clock + (dt * (course.finish - before.s)) / (now.s - before.s) }
}

export const RideLogic = Ride.logic({
  init: ({ props, random: roll }) => {
    const course = courses[props.course]
    const plan = planOf(course)
    const { start } = plan
    // The timetable takes a moment, so it is made before the first picture and not during the ride.
    study(course)
    const dice = random(Math.floor(roll() * 4294967296) ^ Math.imul(props.number, 0x9e3779b1))
    const drawn = draw(plan, props.number, dice)
    const scene = prepare(course, drawn.event, dice)
    const player = skater(course.start, start.player, start.speed)
    const traffic = enter([], drawn.cars.map((car, id) => ({ id, ...car })), player, true)
    return {
      ticks: 0,
      clock: 0,
      time: 0,
      pace: 1,
      player,
      rival: skater(course.start + start.gap, start.rival, start.speed),
      ...traffic,
      ...scene,
      slides: 0,
      points: 0,
      chain: 1,
      linked: 0,
      run: { metres: 0, points: 0, since: 0 },
      topSpeed: start.speed,
      closest: null,
      overtook: false,
      warned: 0,
      glass: false
    }
  },
  on: {
    Touch: $ => $.evolve({ glass: true }),
    Tuck: $ => $.evolve({ glass: false })
  },
  step($) {
    const { model: m, props, input } = $
    const course = courses[props.course]
    const plan = planOf(course)
    if (m.player.fallen && m.player.fallen.ticks >= watched) return m.pace === 0 ? $ : $.evolve({ pace: 0 })

    const { road } = course
    const over = m.player.finished !== null
    const pace = !over ? 1 : m.pace - slowWorld < 0.002 ? slowWorld : m.pace + (slowWorld - m.pace) * 0.055
    const dt = $.dt * pace
    const news: News[] = []

    // ---- the road: cars, stones and cones
    const begun = m.event !== null && begins(m.event, [m.player, m.rival])
    const event = begun && m.event ? { ...m.event, stage: "begun" as const } : m.event
    const loose = tidy(course, m.props, begun, dt)
    const { cars: inside, ahead } = enter(m.cars, m.ahead, m.player)
    const closed: Obstacle[] = event?.kind === "works" ? [{ s: event.start, u: 1.88, v: 0, half: 1.4, long: 0 }] : []
    const cars = inside
      .map(car => {
        const others = inside.filter(c => c.id !== car.id && c.direction === car.direction)
          .map(c => ({ s: c.s, u: c.u, v: c.v * c.direction, half: 1.2, long: carBody.long }))
        const riders = [hindrance(m.player, car), hindrance(m.rival, car)]
        return drive(road, car, m.player, [...others, ...riders, ...(car.direction > 0 ? closed : [])], dt)
      })
      .filter(car => stays(car, m.player))

    // ---- the riders
    const hazards = [
      ...obstaclesOf(event, loose),
      ...cars.map(c => ({
        s: c.s, u: c.u, v: c.v * c.direction, half: carBody.wide + riderBody.wide + 0.3, long: carBody.long + 0.5
      }))
    ]
    const help = props.beginner ? 1 - smooth(plan.guided[0], plan.guided[1], m.player.s) : 0
    const glide = m.glass && input.Steer === 0
    function hands(): Hands {
      const guide = () => pilot(road, m.player, { ...demo, obstacles: [...hazards, body(m.rival)] })
      if (props.demo) return guide()
      const steer = Number(input.Right) - Number(input.Left) || input.Steer
      const tuck = input.Tuck || (glide && !input.Left && !input.Right && !input.Slide) ? 1 : 0
      const own = { steer, tuck, slide: input.Slide }
      return help > 0 ? { ...own, steer: clamp((1 - 0.45 * help) * steer + 0.8 * help * guide().steer, -1, 1) } : own
    }
    function follow(): Hands {
      const effort = effortOf(course, m.rival, m.player, props.goal, m.clock)
      return pilot(road, m.rival, { effort, lane, obstacles: [...hazards, body(m.player)] })
    }
    const move = (r: Rider, next: () => Hands, stop: number, side: number, aid: number) => {
      if (r.fallen) return tumble(road, r, dt)
      return r.finished !== null ? coast(road, r, stop, side, dt) : skate(road, r, next(), dt, aid)
    }

    const moved = {
      a: move(m.player, hands, course.stop, resting.player, help),
      b: move(m.rival, follow, course.stop + resting.apart, resting.rival, 0)
    }
    const contact = collide(forget(moved.a), forget(moved.b))
    // Nobody is brought down from behind by the rival.
    const unfair = m.rival.s < m.player.s
    const down = contact.hard >= force.fall && !unfair
    if (contact.hard > force.brush && m.player.sway < 0.4) news.push(new Bumped({ force: contact.hard }))

    const mine = strike(loose, contact.a, m.player)
    const both = strike(mine.props, contact.b, m.rival)
    /** The cars that the player touches in this tick. */
    const scraped = new Set<number>()
    /** The cars that somebody who fell touches in it. */
    const struck = new Set<number>()
    const end = (moving: Rider, before: Rider, stone: Trip | null, other: Rider): Rider => {
      if (moving.fallen || moving.finished !== null) {
        const { rider, by } = shoved(moving, cars)
        if (rider.fallen) by.forEach(car => struck.add(car.id))
        return rider
      }
      let r = moving
      for (const car of cars) {
        const blow = meet(before, r, m.cars.find(c => c.id === car.id) ?? car, car, dt)
        if (!blow) continue
        if (before === m.player) scraped.add(car.id)
        if (blow.rider.fallen) {
          struck.add(car.id)
          return blow.rider
        }
        if (before === m.player && blow.fresh) news.push(new Bumped({ force: blow.hard * force.fall, by: "car" }))
        r = blow.rider
      }
      if (stone) return fall({ ...r, vu: r.vu + stone.aside }, "rock", { left: Math.min(stone.left, r.v) })
      if (down || trips(r, other)) return fall(r, "rider")
      if (Math.abs(r.u) > brink) return fall(r, "edge")
      return arrive(course, before, r, m.clock, dt)
    }
    const player = end(mine.rider, m.player, mine.blow, m.rival)
    const rival = end(both.rider, m.rival, both.blow, m.player)
    const riding = !player.fallen && !over

    const next: RideState = {
      ...m,
      ticks: m.ticks + 1,
      clock: m.clock + dt,
      time: riding ? (player.finished ?? m.clock + dt) : m.time,
      pace,
      player,
      rival,
      // A car that he has touched is no near miss any more, and the row of them ends.
      cars: cars.map(car => ({
        ...car, passed: car.passed || scraped.has(car.id), struck: car.struck || struck.has(car.id)
      })),
      ahead,
      event,
      props: both.props,
      linked: scraped.size > 0 ? 0 : Math.max(0, m.linked - 1),
      chain: m.linked > 1 && scraped.size === 0 ? m.chain : 1,
      topSpeed: riding ? Math.max(m.topSpeed, player.v) : m.topSpeed,
      glass: glide
    }
    const scored = riding ? judge(course, m, next, news) : next
    if (player.fallen && !m.player.fallen) {
      const { cause, met } = player.fallen
      const how = met && { met: { face: met.face, speed: met.speed } }
      news.push(new Crashed({ cause, advice: adviceOf(course, player, cause), ...how }))
    }
    if (riding && props.beginner) {
      const crosses = (metre: number) => m.player.s < metre && player.s >= metre
      if (crosses(plan.hints.tuck) && player.tuck < 0.5) news.push(new Advised({ what: "tuck" }))
      if (crosses(plan.hints.slide) && scored.run.metres === 0) news.push(new Advised({ what: "slide" }))
    }
    return news.reduce((result, message) => result.emit(message), $.set(scored))
  }
})

/** Hand out the points of one tick, and put them in the news. */
function judge(course: Course, m: RideState, now: RideState, news: News[]): RideState {
  const { player, rival } = now
  let { points, chain, linked, closest, event, overtook, warned } = now
  const earn = (worth: number) => {
    chain = chained({ chain, linked })
    linked = link
    points += worth * chain
    return worth * chain
  }

  const cars = now.cars.map(car => {
    // Its whole length has to be behind him: until then he can still touch it.
    if (car.passed || player.s - car.s < carBody.long + riderBody.long) return car
    if (car.cruise > 0) {
      const side = car.u - player.u
      const room = Math.max(0, Math.abs(side) - carBody.wide - riderBody.wide)
      closest = Math.min(closest ?? room, room)
      const worth = passed(room, player.v)
      const between = now.cars.some(c => c.passed && Math.abs(c.s - player.s) < 14 && (c.u - player.u) * side < 0)
      if (worth > 0) news.push(new Passed({ points: earn(worth), side: Math.sign(side), between }))
    }
    return { ...car, passed: true }
  })
  if (event && event.stage !== "cleared" && player.s > event.end + 2) {
    // Works count as cleared only while every cone still stands.
    const clean = event.kind === "rocks" || now.props.every(p => p.spin === 0)
    if (clean) news.push(new Cleared({ points: earn(bonus[event.kind]), what: event.kind }))
    event = { ...event, stage: "cleared" }
  }
  if (!overtook && !rival.fallen && m.player.s <= m.rival.s && player.s > rival.s) {
    overtook = true
    points += bonus.overtaking
    news.push(new Overtook({ points: bonus.overtaking }))
  }

  const need = player.v * player.v * course.road.curvature(player.s)
  const { run, earned } = slidden(m.run, player.slide, player.held > 0, player.s - m.player.s, player.v, need)
  const slides = m.slides + earned
  const bend = trouble(course, player, warned)
  if (bend !== null) {
    warned = bend
    news.push(new Warned())
  }

  if (player.finished !== null) {
    const won = rival.finished === null || rival.finished > player.finished
    points += early(planOf(course).par, player.finished) + (won ? bonus.winning : 0)
    const margin = rival.finished === null
      ? (course.finish - rival.s) / Math.max(8, rival.v)
      : Math.abs(player.finished - rival.finished)
    news.push(new Finished({
      time: player.finished, points: points + Math.round(slides), won, margin, topSpeed: now.topSpeed, closest
    }))
  }
  return { ...now, cars, points, chain, linked, closest, event, overtook, warned, run, slides }
}
