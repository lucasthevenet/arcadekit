import { expect, it } from "@effect/vitest"
import { Player } from "arcadekit"
import { Story } from "arcadekit/testing"
import { Effect } from "effect"
import { collide } from "../src/ride/contact.ts"
import { Ride, type RideState } from "../src/ride/contract.ts"
import { Skater } from "../src/ride/controls.ts"
import { sceneOf } from "../src/ride/moment.ts"
import { pilot } from "../src/ride/pilot.ts"
import { planOf } from "../src/ride/plans.ts"
import { RideLogic, slowWorld, watched } from "../src/ride/ride.ts"
import { skater } from "../src/ride/rival.ts"
import { skate, tapTicks } from "../src/ride/skate.ts"
import { obstaclesOf } from "../src/ride/works.ts"
import { courses } from "../src/road/courses.ts"

const me = Player.Id.make("0")
const course = courses.coast
const usual = { course: "coast", number: 1, goal: 52, demo: false, beginner: false } as const
const open = (props: { number?: number; goal?: number; demo?: boolean; beginner?: boolean } = {}) =>
  Story.simulate(RideLogic, { roster: [me], props: { ...usual, ...props } })

const at = (story: Story.Story) => story.model(Ride)!
const heard = (story: Story.Story, tag: string) => story.emitted.filter(fact => fact.tag === tag).map(fact => fact.body)
const mph = (v: number) => v * 2.237

/** Tick until something is true, and fail rather than ride on forever. */
function until(story: Story.Story, done: (m: RideState) => boolean, hands: (m: RideState) => void = () => {}) {
  for (let i = 0; i < 6000 && !done(at(story)); i++) {
    hands(at(story))
    story.tick()
  }
  expect(done(at(story))).toBe(true)
  return at(story)
}
const ended = (m: RideState) => m.player.fallen !== null || m.player.finished !== null

/** Hold the controls the way the autopilot would, in a lane of our own choice and blind to traffic unless told. */
const ride = (story: Story.Story, lane: number, careful = false) => (m: RideState) => {
  const obstacles = careful ? obstaclesOf(m.event, m.props) : []
  const wish = pilot(course.road, m.player, { effort: 0.8, lane, obstacles })
  story.hold(me, Skater.Steer, wish.steer)
  story.hold(me, Skater.Tuck, wish.tuck > 0.5)
  story.hold(me, Skater.Slide, wish.slide)
}

it.effect("a tuck that nobody steers runs out of road in a bend, and the fall is watched to its end", () =>
  Effect.gen(function* () {
    const story = yield* open()
    story.hold(me, Skater.Tuck, true)
    const fallen = until(story, ended)
    expect(fallen.player.fallen).toEqual({ ticks: 0, cause: "edge" })
    expect(fallen.player.s).toBeLessThan(270)
    expect(heard(story, "Crashed")).toEqual([expect.objectContaining({ cause: "edge", advice: "fast" })])
    story.tick(watched)
    const last = at(story)
    expect(last.time).toBe(fallen.time)
    expect(last.clock).toBeGreaterThan(fallen.clock + 4.5)
    story.tick(30)
    expect(at(story)).toEqual({ ...last, pace: 0 })
  })
)

it.effect("a beginner is steered through the first bend and hears what to try next", () =>
  Effect.gen(function* () {
    const story = yield* open({ beginner: true })
    const guided = planOf(course).guided[0]
    const m = until(story, m => m.player.s > guided + 10)
    expect(m.player.fallen).toBeNull()
    until(story, m => m.player.s > planOf(course).hints.slide + 2, m => {
      ride(story, 1.5)(m)
      story.hold(me, Skater.Tuck, false)
      story.hold(me, Skater.Slide, false)
    })
    expect(heard(story, "Advised")).toMatchObject([{ what: "tuck" }, { what: "slide" }])
  })
)

it.effect("the autopilot brings every ride home in a sane time", () =>
  Effect.gen(function* () {
    for (const number of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const story = yield* open({ number, demo: true })
      const { player, rival, topSpeed } = until(story, m => m.player.finished !== null && m.rival.finished !== null)
      expect(player.finished).toBeGreaterThan(46)
      expect(player.finished).toBeLessThan(60)
      expect(rival.fallen).toBeNull()
      expect(mph(topSpeed)).toBeLessThan(62)
      expect(heard(story, "Crashed")).toEqual([])
    }
  }), 30_000
)

it("a tuck reaches 55 to 60 mph on the longest straight, and standing up does not", () => {
  const top = (tuck: number) => {
    let r = skater(370, 1.6, 17)
    while (r.s < 470) r = skate(course.road, r, { steer: 0, tuck, slide: false }, 1 / 60)
    return mph(r.v)
  }
  expect(top(1)).toBeGreaterThan(55)
  expect(top(1)).toBeLessThan(60)
  expect(top(0)).toBeLessThan(54)
})

it("a tap slides for a moment and a hold burns the speed away", () => {
  const slide = (pressed: number) => {
    let r = skater(390, 1.6, 24)
    let out = 0
    for (let i = 0; i < 90; i++) {
      r = skate(course.road, r, { steer: 0, tuck: 0, slide: i < pressed }, 1 / 60)
      if (r.held > 0 || r.tapped > 0) out++
    }
    return { v: r.v, out, slide: r.slide }
  }
  const [none, tap, hold] = [slide(0), slide(3), slide(90)]
  expect(tap.out).toBe(tapTicks)
  expect(tap.slide).toBe(0)
  expect(hold.slide).toBe(1)
  expect(tap.v).toBeLessThan(none.v - 1)
  expect(hold.v).toBeLessThan(tap.v - 4)
})

it("the side of a slide comes from the steering, else from the bend ahead", () => {
  const side = (s: number, steer: number) => {
    let r = skater(s, 0, 22)
    for (let i = 0; i < 12; i++) r = skate(course.road, r, { steer, tuck: 0, slide: i > 8 }, 1 / 60)
    return r.side
  }
  const first = Array.from({ length: 200 }, (_, i) => 120 + i).find(s => course.road.curvature(s) > 0.012)!
  expect(side(first, 0)).toBe(1)
  expect(side(first, -1)).toBe(-1)
  expect(side(first, 1)).toBe(1)
})

it.effect("the wrong lane ends under a car, and every car there brakes", () =>
  Effect.gen(function* () {
    const story = yield* open()
    const m = until(story, ended, ride(story, -1.88))
    expect(m.player.fallen?.cause).toBe("car")
    expect(m.cars.some(c => c.direction === -1 && Math.abs(c.s - m.player.s) < 3)).toBe(true)
    expect(heard(story, "Crashed")).toEqual([expect.objectContaining({ cause: "car", advice: "none" })])
    story.tick(90)
    expect(at(story).cars.filter(c => Math.abs(c.s - at(story).player.s) < 20).every(c => c.v < 6)).toBe(true)
  })
)

it.effect("a car that is passed closely pays, and the second in a row pays double", () =>
  Effect.gen(function* () {
    const story = yield* open({ number: 7, demo: true })
    until(story, m => m.chain === 2)
    const [first, second] = (heard(story, "Passed") as { points: number; between: boolean }[]).slice(-2)
    expect(second!.between).toBe(true)
    expect(second!.points).toBeGreaterThan(1.5 * first!.points)
    expect(at(story).closest).toBeGreaterThan(0)
    expect(at(story).closest).toBeLessThan(1)
    const { linked } = at(story)
    story.tick(linked)
    expect(at(story).chain).toBe(1)
  })
)

it.effect("the number of a ride decides its traffic, and the seed of the session gives another set", () =>
  Effect.gen(function* () {
    const plan = (story: Story.Story) => [at(story).cars, at(story).ahead, at(story).event, at(story).props]
    const again = { roster: [me], props: { ...usual, number: 5 } }
    const [one, two, other, elsewhere] = [
      yield* open({ number: 5 }), yield* open({ number: 5 }), yield* open({ number: 6 }),
      yield* Story.simulate(RideLogic, { ...again, seed: 9 })
    ]
    expect(plan(one)).toEqual(plan(two))
    expect(plan(one)).not.toEqual(plan(other))
    expect(plan(one)).not.toEqual(plan(elsewhere))
  })
)

it.effect("a ride that is taken back to a checkpoint comes out the same", () =>
  Effect.gen(function* () {
    const story = yield* open({ number: 2 })
    until(story, m => m.player.s > 300, ride(story, 1.6, true))
    const checkpoint = story.checkpoint()
    const on = () => {
      for (let i = 0; i < 600; i++) {
        ride(story, 1.6, true)(at(story))
        story.tick()
      }
      return at(story)
    }
    const first = on()
    expect(first.event?.stage).not.toBe("waiting")
    story.restore(checkpoint)
    expect(on()).toEqual(first)
  })
)

it.effect("cars meet the rider where the plan wants them, whether he hurries or not", () =>
  Effect.gen(function* () {
    for (const effort of [0, 1]) {
      const story = yield* open({ number: 4 })
      const met = new Map<number, number>()
      until(story, ended, m => {
        for (const car of m.cars) if (car.passed && !met.has(car.id)) met.set(car.id, m.player.s - car.meet)
        const obstacles = m.cars.map(c => ({ s: c.s, u: c.u, v: c.v * c.direction, half: 1.5, long: 2.6 }))
        const wish = pilot(course.road, m.player, { effort, lane: 1.6, obstacles })
        story.hold(me, Skater.Steer, wish.steer)
        story.hold(me, Skater.Tuck, wish.tuck > 0.5)
        story.hold(me, Skater.Slide, wish.slide)
      })
      expect(at(story).player.finished).not.toBeNull()
      expect(met.size).toBeGreaterThan(2)
      for (const off of met.values()) expect(Math.abs(off)).toBeLessThan(15)
    }
  })
)

it.effect("the clock stops between two ticks at the line, and the board rolls to its place in slow motion", () =>
  Effect.gen(function* () {
    const story = yield* open({ demo: true })
    const m = until(story, m => m.player.finished !== null)
    const time = m.player.finished!
    expect(time).toBeGreaterThan((m.ticks - 1) / 60)
    expect(time).toBeLessThan(m.ticks / 60)
    expect(m.time).toBe(time)
    expect(m.player.s).toBeGreaterThan(course.finish)
    const [told] = heard(story, "Finished") as { time: number; points: number; topSpeed: number }[]
    expect(told).toMatchObject({ time, points: m.points + Math.round(m.slides), topSpeed: m.topSpeed })
    story.tick(120)
    expect(at(story).pace).toBe(slowWorld)
    const still = until(story, m => m.player.v === 0)
    expect(Math.abs(still.player.s - course.stop)).toBeLessThan(0.5)
    expect(still).toMatchObject({ pace: slowWorld, time, points: m.points })
    expect(heard(story, "Finished")).toHaveLength(1)
  })
)

it.effect("the rival arrives when he means to, and never far from a player who is close to that", () =>
  Effect.gen(function* () {
    for (const goal of [49, 51, 53]) {
      const story = yield* open({ goal, demo: true })
      let lead = 0
      const { rival } = until(story, m => m.rival.finished !== null, m => {
        if (m.player.finished === null) lead = Math.max(lead, m.rival.s - m.player.s)
      })
      expect(Math.abs(rival.finished! - goal)).toBeLessThan(0.9)
      expect(lead).toBeGreaterThan(7)
      expect(lead).toBeLessThan(60)
    }
  })
)

it.effect("the rival waits for a player who falls behind", () =>
  Effect.gen(function* () {
    const story = yield* open({ goal: 48 })
    const m = until(story, m => m.player.s > 700 || m.player.fallen !== null, m => {
      const wish = pilot(course.road, m.player, { effort: 0, lane: 1.7, obstacles: [] })
      story.hold(me, Skater.Steer, wish.steer)
      story.hold(me, Skater.Slide, wish.slide)
    })
    expect(m.player.fallen).toBeNull()
    expect(m.rival.s - m.player.s).toBeLessThan(90)
  })
)

it.effect("stones lie still before the rider comes and leave a way through", () =>
  Effect.gen(function* () {
    const story = yield* open({ number: 2, demo: true })
    const { event } = at(story)
    expect(event?.kind).toBe("rocks")
    expect(at(story).props.every(p => p.resting && p.u > 6)).toBe(true)
    const near = until(story, m => m.player.s > event!.start)
    expect(near.props.every(p => p.resting && Math.abs(p.u) < 3.2)).toBe(true)
    until(story, m => m.event?.stage === "cleared")
    expect(heard(story, "Cleared")).toEqual([expect.objectContaining({ what: "rocks" })])

    const other = yield* open({ number: 2 })
    const { player } = until(other, ended, m => ride(other, Math.min(1.6, m.props[0]!.u))(m))
    expect(player.fallen?.cause).toBe("rock")
  })
)

it.effect("a cone flies off and costs speed but not the ride", () =>
  Effect.gen(function* () {
    const story = yield* open({ number: 6 })
    const cone = at(story).props.find(p => p.kind === "cone" && p.u < 1)!
    const hit = until(story, m => m.props.some(p => p.spin > 0), ride(story, cone.u - 0.25))
    expect(hit.player.fallen).toBeNull()
    const before = hit.player.v
    story.tick(6)
    expect(at(story).player.v).toBeLessThan(before + 1)
    until(story, m => m.props.every(p => p.resting))
    expect(at(story).props.find(p => p.spin > 0)!.s).toBeGreaterThan(cone.s)
  })
)

it("riders who touch are pushed apart, and a hard knock is told from a soft one", () => {
  const a = { ...skater(100, 0, 20), vu: 1.5 }
  const b = skater(100.1, 0.4, 20)
  const soft = collide(a, b)
  expect(soft.hard).toBeGreaterThan(0)
  expect(soft.a.vu).toBeLessThan(a.vu)
  expect(soft.b.vu).toBeGreaterThan(b.vu)
  expect(soft.b.u - soft.a.u).toBeGreaterThan(b.u - a.u)
  expect(collide({ ...a, vu: 5 }, b).hard).toBeGreaterThan(soft.hard + 2)
  expect(collide(a, { ...b, u: 1.5 }).hard).toBe(0)
})

it.effect("no thumb on the glass means a tuck", () =>
  Effect.gen(function* () {
    const story = yield* open()
    story.tick(20)
    expect(at(story).player.tuck).toBe(0)
    story.press(me, Skater.Touch)
    story.tick(30)
    expect(at(story).player.tuck).toBeGreaterThan(0.8)
    story.hold(me, Skater.Left, true)
    story.tick(20)
    expect(at(story).player.tuck).toBeLessThan(0.3)
  })
)

it.effect("the picture blends two ticks and never two rides", () =>
  Effect.gen(function* () {
    const story = yield* open({ number: 2, demo: true })
    const start = at(story)
    story.tick(300)
    const before = at(story)
    story.tick()
    const now = at(story)
    const half = (then: RideState) => (pick: (m: RideState) => number) => (pick(then) + pick(now)) / 2
    const scene = sceneOf(half(before), now, course, "1")
    expect(scene.player.s).toBeCloseTo((before.player.s + now.player.s) / 2, 9)
    expect(scene.cars.map(c => c.id)).toEqual(now.cars.map(c => c.id))
    expect(scene.cars[0]!.s).toBeCloseTo((before.cars[0]!.s + now.cars[0]!.s) / 2, 9)
    expect(scene.props).toHaveLength(now.props.length)

    const cut = sceneOf(half(start), now, course, "1")
    expect(cut.player.s).toBe(now.player.s)
    const lonely = sceneOf(half({ ...before, cars: [], props: [] }), now, course, "1")
    expect(lonely.cars[0]!.s).toBe(now.cars[0]!.s)
  })
)

it("the plan fits the road", () => {
  const plan = planOf(course)
  const { road, start, finish, profile } = course
  for (const place of [...plan.first, ...plan.spots]) {
    expect(place.at).toBeGreaterThan(start + 60)
    expect(place.at).toBeLessThan(finish)
  }
  for (const place of plan.rocks) {
    expect(profile(place, 10)).toBeGreaterThan(1.2)
    expect(Math.abs(road.curvature(place - 40))).toBeLessThan(0.004)
  }
  for (const place of plan.works) expect(place + 44).toBeLessThan(finish - 10)
})
