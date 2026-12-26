import { describe, expect, it } from "@effect/vitest"
import { Story } from "arcadekit/testing"
import { Effect } from "effect"
import { collide } from "../src/ride/contact.ts"
import type { Car, Rider, RideState } from "../src/ride/contract.ts"
import { Skater } from "../src/ride/controls.ts"
import { carAt, propsAt, riderAt, sceneOf } from "../src/ride/moment.ts"
import { pilot } from "../src/ride/pilot.ts"
import { planOf } from "../src/ride/plans.ts"
import { RideGame, rules, slowWorld, watched } from "../src/ride/ride.ts"
import { skater } from "../src/ride/rival.ts"
import { skate, tapTicks } from "../src/ride/skate.ts"
import { carBody, laneOf, riderBody } from "../src/ride/traffic.ts"
import { obstaclesOf } from "../src/ride/works.ts"
import { courses } from "../src/road/courses.ts"
import { place } from "../src/road/road.ts"
import { at, here, me, met, open, sharpest, usual, type RideStory } from "./rides.ts"

const course = courses.coast
type Told = InstanceType<(typeof rules)["emits"][number]>
const heard = <T extends Told["_tag"]>(story: RideStory, tag: T) =>
  story.emitted.map(({ message }) => message as Told).filter(told => told._tag === tag) as Extract<Told, { _tag: T }>[]
const mph = (v: number) => v * 2.237

/** Tick until something is true, and fail rather than ride on forever. */
function until(story: RideStory, done: (m: RideState) => boolean, hands: (m: RideState) => void = () => {}) {
  for (let i = 0; i < 6000 && !done(at(story)); i++) {
    hands(at(story))
    story.tick()
  }
  expect(done(at(story))).toBe(true)
  return at(story)
}
const ended = (m: RideState) => m.player.fallen !== null || m.player.finished !== null

/** Hold the controls the way the autopilot would, in a lane of our own choice and blind to traffic unless told. */
const ride = (story: RideStory, lane: number, careful = false) => (m: RideState) => {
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
    const story = yield* open({ number: 8, demo: true })
    until(story, m => m.chain === 2)
    const [first, second] = heard(story, "Passed").slice(-2)
    expect(second!.between).toBe(true)
    expect(second!.points).toBeGreaterThan(1.5 * first!.points)
    expect(at(story).closest).toBeGreaterThan(0)
    expect(at(story).closest).toBeLessThan(1)
    const { linked } = story.read(ride => ride.tally)
    story.tick(linked)
    expect(at(story).chain).toBe(1)
  })
)

it.effect("the number of a ride decides its traffic, and the seed of the session gives another set", () =>
  Effect.gen(function* () {
    /** Everything that waits on the road, found by riding down it. */
    const plan = (story: RideStory) => {
      const { event, props } = at(story)
      const cars = new Map<number, unknown>()
      for (let i = 0; i < 2400; i++) {
        for (const { id, meet, paint, cruise } of at(story).cars) cars.set(id, { meet, paint, cruise })
        story.tick()
      }
      return { event, props, cars: [...cars] }
    }
    const again = { roster: [me], props: { ...usual, number: 5, demo: true } }
    const [one, two, other, elsewhere] = [
      yield* open({ number: 5, demo: true }), yield* open({ number: 5, demo: true }),
      yield* open({ number: 6, demo: true }),
      yield* Story.simulate(RideGame, { ...again, seed: 9 })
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
    const [told] = heard(story, "Finished")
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

it.effect("the picture blends two ticks", () =>
  Effect.gen(function* () {
    const story = yield* open({ number: 2, demo: true })
    story.tick(300)
    const before = at(story)
    story.tick()
    const now = at(story)
    const scene = sceneOf(now, course, before, 0.5)
    expect(scene.player.s).toBeCloseTo((before.player.s + now.player.s) / 2, 9)
    expect(scene.cars.map(c => c.id)).toEqual(now.cars.map(c => c.id))
    expect(scene.cars[0]!.s).toBeCloseTo((before.cars[0]!.s + now.cars[0]!.s) / 2, 9)
    expect(scene.props).toHaveLength(now.props.length)

    const lonely = sceneOf(now, course, { ...before, cars: [], props: [] }, 0.5)
    expect(lonely.cars[0]!.s).toBe(now.cars[0]!.s)

    const car = now.cars[0]!
    expect(carAt({ ...car, s: car.s - 10, brake: 7 }, car, 0.5)).toMatchObject({ s: car.s, brake: car.brake })
    const stone = now.props[0]!
    const moved = { ...stone, s: stone.s + 1, spin: stone.spin + 2, resting: false }
    const [rolling] = propsAt([stone], [moved], 0.25)
    expect(rolling!.s).toBeCloseTo(stone.s + 0.25, 9)
    expect(rolling!.spin).toBeCloseTo(stone.spin + 0.5, 9)
    expect(propsAt([stone], [{ ...moved, resting: true }], 0.25)[0]!.s).toBe(moved.s)
  })
)

it("a fall counts from its first tick and time past the line starts at the finish", () => {
  const rider = skater(300, 1, 20)
  const down = { ...rider, fallen: { cause: "edge", ticks: 1 } } as const
  expect(riderAt(rider, down, 0.5, 10)).toMatchObject({ cause: "edge", fallen: 0.5 / 60 })
  const ended = { ...rider, finished: 10 }
  expect(riderAt(rider, ended, 0.25, 9.995).finished).toBe(0)
  expect(riderAt(rider, ended, 0.75, 10.005).finished).toBeCloseTo(0.005, 9)
})

const depth = (r: Rider, c: Car) => Math.min(
  carBody.long + riderBody.long - Math.abs(r.s - c.s), carBody.wide + riderBody.wide - Math.abs(r.u - c.u)
)
/** Watch until the fall has been shown, and never find a rider in a car. */
function watch(story: RideStory, ticks = watched) {
  for (let i = 0; i < ticks; i++) {
    story.tick()
    const { player, rival, cars } = at(story)
    for (const car of cars) {
      expect(depth(player, car)).toBeLessThan(1e-3)
      expect(depth(rival, car)).toBeLessThan(1e-3)
    }
  }
  return at(story)
}
const fell = (story: RideStory) => heard(story, "Crashed")
const ahead = (metres: number) => here + carBody.long + riderBody.long + metres

it.effect("a rider who meets a car head-on is stopped by it, and it stops too", () =>
  Effect.gen(function* () {
    const story = yield* met({ u: -1.5 }, [{ s: ahead(4), direction: -1, v: 14 }])
    const end = watch(story)
    expect(fell(story)).toEqual([expect.objectContaining({ cause: "car", met: { face: "front", speed: expect.any(Number) } })])
    expect(end.player.v).toBe(0)
    expect(end.cars[0]!.v).toBe(0)
    // The car takes him along while it brakes, and he ends before its bumper.
    expect(end.player.s).toBeLessThan(here)
    expect(end.player.s).toBeLessThan(end.cars[0]!.s)
  })
)

it.effect("a rider who runs into the back of a car goes down behind it, and it stops", () =>
  Effect.gen(function* () {
    const story = yield* met({}, [{ s: ahead(2), v: 9 }])
    const end = watch(story)
    expect(fell(story)).toEqual([expect.objectContaining({ met: { face: "back", speed: expect.closeTo(11, 0) } })])
    expect(end.player.s).toBeLessThan(end.cars[0]!.s - carBody.long)
    expect(end.cars[0]!.v).toBe(0)

    const parked = yield* met({}, [{ s: ahead(2) }])
    const still = watch(parked)
    expect(fell(parked)).toHaveLength(1)
    expect(still.player.s).toBeCloseTo(ahead(2) - carBody.long - riderBody.long, 3)
  })
)

describe("where a car leaves whoever it brings down", () => {
  const [oncoming, own] = [laneOf(-1) + carBody.wide + riderBody.wide, laneOf(1) - carBody.wide - riderBody.wide]
  const comes = { s: ahead(1), direction: -1, v: 14 } as const
  type Hit = readonly [how: string, rider: Partial<Rider>, car: typeof comes | { s: number; v: number }, from: number, to: number]
  const hits: readonly Hit[] = [
    ["before the front of one that comes, which takes him along", { u: laneOf(-1) }, comes, -12, -7],
    ["with a third of him in its way, which takes him along too", { u: oncoming - 0.4 }, comes, -12, -7],
    ["on the corner of it, which knocks him aside", { u: oncoming - 0.2 }, comes, -1, 3],
    ["beside it, where he slides on", { u: oncoming + 0.05, vu: -3 }, { ...comes, s: here + 1 }, 17, 21],
    ["beside one that goes his way", { u: own - 0.05, vu: 3 }, { s: here + 1, v: 14 }, 17, 21],
    ["behind one, not further than it drives", {}, { s: ahead(1), v: 12 }, 7, 12]
  ]
  for (const [how, rider, car, from, to] of hits) {
    it.effect(how, () =>
      Effect.gen(function* () {
        const story = yield* met(rider, [car])
        for (let i = 0; i < 180; i++) {
          const { u } = at(story).player
          story.tick()
          expect(Math.abs(at(story).player.u - u), `tick ${i}`).toBeLessThan(0.2)
        }
        const { player } = at(story)
        expect(player.fallen?.cause).toBe("car")
        expect(player.s - here).toBeGreaterThan(from)
        expect(player.s - here).toBeLessThan(to)
      }))
  }
})

it.effect("a corner of a car that a rider brushes moves him aside bit by bit", () =>
  Effect.gen(function* () {
    const free = laneOf(-1) + carBody.wide + riderBody.wide
    const story = yield* met({ u: free - 0.1 }, [{ s: ahead(1), direction: -1, v: 14 }])
    for (let i = 0; i < 40; i++) {
      const { u } = at(story).player
      story.tick()
      expect(Math.abs(at(story).player.u - u)).toBeLessThan(0.06)
    }
    expect(at(story).player.fallen).toBeNull()
    expect(at(story).player.u).toBeGreaterThan(free)
  })
)

it.effect("a shoulder over the end of a car takes a harder knock the faster the two meet", () =>
  Effect.gen(function* () {
    const force = (lean: number, direction: 1 | -1) =>
      Effect.gen(function* () {
        const u = laneOf(direction) + carBody.wide + riderBody.wide + 0.05
        const story = yield* met({ u, lean: -lean, carve: -7.6 * Math.tan(lean), v: 18 }, [{ s: ahead(0.2), direction, v: 14 }])
        story.tick(40)
        expect(at(story).player.fallen).toBeNull()
        return (heard(story, "Bumped")[0] as { force: number } | undefined)?.force ?? 0
      })
    expect(yield* force(0.1, -1)).toBe(0)
    expect(yield* force(0.3, -1)).toBeGreaterThan(1)
    expect(yield* force(0.6, -1)).toBeGreaterThan(yield* force(0.3, -1))
    expect(yield* force(0.6, 1)).toBeLessThan(2)
  })
)

it.effect("a slow rider only bumps into the back of a car, and stays behind it", () =>
  Effect.gen(function* () {
    for (const off of [-0.7, -0.1, 0, 0.4]) {
      const u = laneOf(1) + off
      const story = yield* met({ v: 12, u }, [{ s: ahead(0.05), v: 10.5 }])
      for (let i = 0; i < 90; i++) {
        const before = at(story).player
        story.hold(me, Skater.Steer, Math.max(-1, Math.min(1, u - before.u - before.vu)))
        story.tick()
        const { player, cars } = at(story)
        expect(player.fallen).toBeNull()
        expect(Math.abs(player.u - before.u)).toBeLessThan(0.05)
        expect(player.s).toBeLessThan(cars[0]!.s - carBody.long)
      }
      expect(heard(story, "Bumped")).toEqual([expect.objectContaining({ by: "car" })])
    }
  })
)

it.effect("a rider who stands behind a parked car steers around it", () =>
  Effect.gen(function* () {
    const story = yield* met({ v: 3 }, [{ s: ahead(0.05) }])
    story.hold(me, Skater.Steer, -1)
    let step = 0
    for (let i = 0; i < 150 && at(story).player.s < here + 4; i++) {
      const { u } = at(story).player
      story.tick()
      step = Math.max(step, Math.abs(at(story).player.u - u))
    }
    expect(at(story).player.s).toBeGreaterThan(here + 4)
    expect(step).toBeLessThan(0.2)
    expect(heard(story, "Bumped")).toHaveLength(1)
  })
)

it.effect("whoever leans on a car bumps once and scrapes on, and is paid nothing for the pass", () =>
  Effect.gen(function* () {
    const beside = carBody.wide + riderBody.wide
    const row = (vu: number) => met({ u: laneOf(1) - beside - 0.1, v: 20, vu }, [{ s: here + 3, v: 10 }])
    const passing = (story: RideStory, steer: number) => {
      story.hold(me, Skater.Steer, steer)
      story.tick(80)
      const { player, cars, closest } = at(story)
      expect(player.fallen).toBeNull()
      expect(player.s).toBeGreaterThan(cars[0]!.s + carBody.long + riderBody.long)
      return closest
    }
    const clean = yield* row(0)
    expect(passing(clean, 0)).toBeLessThan(0.6)
    expect(heard(clean, "Passed")).toHaveLength(1)
    expect(heard(clean, "Bumped")).toHaveLength(0)

    const leaning = yield* row(0.3)
    expect(passing(leaning, 1)).toBeNull()
    expect(heard(leaning, "Passed")).toHaveLength(0)
    expect(heard(leaning, "Bumped")).toHaveLength(1)
    expect(at(leaning).player.v).toBeLessThan(at(clean).player.v)
  })
)

it.effect("a pass pays nothing when the rider still touches the last metre of the car", () =>
  Effect.gen(function* () {
    const beside = carBody.wide + riderBody.wide
    const story = yield* met({ u: laneOf(-1) + beside + 0.1, v: 20, vu: -0.4 }, [{ s: here + 10, direction: -1, v: 14 }])
    story.hold(me, Skater.Steer, 0)
    until(story, () => heard(story, "Bumped").length > 0)
    const { player, cars } = at(story)
    expect(player.s).toBeGreaterThan(cars[0]!.s)
    story.tick(30)
    expect(at(story).player.fallen).toBeNull()
    expect(heard(story, "Passed")).toHaveLength(0)
  })
)

it.effect("whoever leans over to a car touches it with his shoulder, where he rides past it upright", () =>
  Effect.gen(function* () {
    const board = carBody.wide + riderBody.wide
    for (const side of [-1, 1]) {
      /** Half a second beside a car as fast as he is, or less if he touches it. How near does his board come? */
      const nearest = (room: number, steer: number) =>
        Effect.gen(function* () {
          const story = yield* met({ u: side * (board + room) }, [{ s: here + 0.5, v: 20, u: 0 }])
          story.hold(me, Skater.Steer, -side * steer)
          let near = room
          for (let i = 0; i < 30 && heard(story, "Bumped").length + fell(story).length === 0; i++) {
            near = Math.abs(at(story).player.u - at(story).cars[0]!.u) - board
            story.tick()
          }
          return { near, touches: heard(story, "Bumped").length + fell(story).length }
        })
      const leaning = yield* nearest(0.4, 1)
      expect(leaning.touches).toBe(1)
      expect(leaning.near).toBeGreaterThan(0.08)
      expect(yield* nearest(leaning.near / 2, 0)).toMatchObject({ touches: 0 })
    }
  })
)

it.effect("a car that somebody who fell runs into stops, whatever he fell over", () =>
  Effect.gen(function* () {
    const fallen = { fallen: { ticks: 20, cause: "edge" as const } }
    const touched = watch(yield* met(fallen, [{ s: ahead(0.3), v: 12 }]))
    expect(touched.cars[0]).toMatchObject({ struck: true, v: 0 })
    const missed = watch(yield* met({ ...fallen, u: laneOf(1) - 1.5 }, [{ s: ahead(0.3), v: 12 }]))
    expect(missed.cars[0]!.struck).toBe(false)
    expect(missed.cars[0]!.v).toBeGreaterThan(8)
  })
)

it.effect("a slide needs more room beside a car, and gets it bit by bit", () =>
  Effect.gen(function* () {
    const story = yield* met({ u: laneOf(1) - carBody.wide - riderBody.wide - 0.02, side: 1 }, [{ s: here + 0.5, v: 20 }])
    story.hold(me, Skater.Slide, true)
    story.hold(me, Skater.Steer, 0.4)
    for (let i = 0; i < 20; i++) {
      const { u } = at(story).player
      story.tick()
      expect(Math.abs(at(story).player.u - u)).toBeLessThan(0.1)
    }
    const { player, cars } = at(story)
    expect(player.fallen).toBeNull()
    expect(player.slide).toBeGreaterThan(0.9)
    expect(cars[0]!.u - player.u).toBeGreaterThan(carBody.wide + 0.5)
  })
)

it.effect("the side of a car takes a light touch and throws off a hard one", () =>
  Effect.gen(function* () {
    const beside = -carBody.wide - riderBody.wide
    for (const direction of [1, -1] as const) {
      const [u, s] = [laneOf(direction) - direction * (0.06 - beside), here + 1]
      const light = yield* met({ u, vu: direction * 0.9 }, [{ s, direction, v: 12 }])
      light.tick(8)
      const { player } = at(light)
      expect(player.fallen).toBeNull()
      expect(player.v).toBeLessThan(20)
      expect(player.sway).toBeGreaterThan(0.3)
      expect((player.u - laneOf(direction)) * direction).toBeLessThan(beside)
      expect(heard(light, "Bumped")).toEqual([expect.objectContaining({ by: "car" })])

      const hard = yield* met({ u, vu: direction * 4 }, [{ s, direction, v: 12 }])
      const end = watch(hard)
      expect(fell(hard)).toEqual([expect.objectContaining({ met: { face: "side", speed: expect.any(Number) } })])
      expect((end.player.u - laneOf(direction)) * direction).toBeLessThan(beside)
    }
  })
)

it.effect("a car stops before somebody who lies on the road, and so does the one behind it", () =>
  Effect.gen(function* () {
    const lying = { fallen: { ticks: 0, cause: "rock" as const }, v: 12 }
    const story = yield* met({ ...lying, u: -1.2 }, [
      { s: here + 45, direction: -1, v: 15 }, { s: here + 62, direction: -1, v: 15 }, { s: here - 40, v: 13 }
    ])
    const end = watch(story)
    const [first, second] = end.cars
    expect(end.cars.map(c => c.v)).toEqual([0, 0, 0])
    expect(first!.s - end.player.s).toBeGreaterThan(carBody.long + 1)
    expect(second!.s - first!.s).toBeGreaterThan(2 * carBody.long)
  })
)

it.effect("a car that comes too fast to stop pushes a fallen rider along", () =>
  Effect.gen(function* () {
    const lying = { fallen: { ticks: 60, cause: "edge" as const }, v: 0, u: -1.6 }
    const story = yield* met(lying, [{ s: ahead(3), direction: -1, v: 15 }])
    const end = watch(story, 200)
    expect(end.player.s).toBeLessThan(here - 3)
    expect(end.player.s).toBeCloseTo(end.cars[0]!.s - carBody.long - riderBody.long, 3)
    expect(end.cars[0]!.v).toBe(0)
  })
)

it.effect("the rival rides around somebody who fell when he sees him in time, and over him he falls", () =>
  Effect.gen(function* () {
    for (const u of [-1.4, 0, 1.4]) {
      const lying = { fallen: { ticks: 0, cause: "rock" as const }, v: 12, u }
      const story = yield* met(lying, [], { s: here - 35, u, v: 21 })
      const { player, rival } = until(story, m => m.rival.s > m.player.s)
      expect(rival.fallen).toBeNull()
      // Wherever he lies in the picture, and however long he is, there is room.
      expect(Math.abs(rival.u - player.u)).toBeGreaterThan(2.2)
      expect(until(story, m => m.rival.s > m.player.s + 30).rival.fallen).toBeNull()

      const close = yield* met(lying, [], { s: here - 2, u: u + 0.6, v: 21 })
      expect(watch(close).rival.fallen).toMatchObject({ cause: "rider" })
    }
    // Somebody who slides ahead of him as fast as he rides is soon in the way.
    const sliding = { fallen: { ticks: 0, cause: "rock" as const, left: 8 }, v: 10, u: 0 }
    const slides = yield* met(sliding, [], { s: here - 9, u: -0.6, v: 10 })
    expect(until(slides, m => m.rival.s > m.player.s + 5).rival.fallen).toBeNull()
  })
)

it.effect("somebody who still slides brings down whoever comes at him, whichever way he slides", () =>
  Effect.gen(function* () {
    // A car has turned him around, and he comes back up the road at the rival, who is no faster than he is.
    const sliding = { fallen: { ticks: 10, cause: "car" as const, left: -8 }, v: 8, u: 0 }
    const story = yield* met(sliding, [], { s: here - 2, u: 0, v: 7 })
    expect(watch(story).rival.fallen).toMatchObject({ cause: "rider" })
  })
)

it.effect("a stone throws a rider off to the side where his body was", () =>
  Effect.gen(function* () {
    const thrown = function* (lean: number, ...stones: readonly { s: number; u: number; size: number }[]) {
      const { player } = watch(yield* met({ u: 0, lean }, [], {}, stones))
      expect(player.fallen?.cause).toBe("rock")
      return player
    }
    for (const side of [-1, 1]) {
      // The stone is beside his wheels, or his wheels hit it in the middle while he leans.
      expect((yield* thrown(0, { s: here + 1, u: 0.3 * side, size: 0.4 })).u * side).toBeLessThan(-0.5)
      expect((yield* thrown(0.5 * side, { s: here + 1, u: 0, size: 0.4 })).u * side).toBeGreaterThan(0.5)
    }
    // Of two that he meets in the same tick the larger one counts.
    const [large, small] = [{ s: here + 1.1, u: 0, size: 0.6 }, { s: here + 0.9, u: 0, size: 0.3 }]
    const { left } = (yield* thrown(0, large)).fallen!
    expect((yield* thrown(0, large, small)).fallen!.left).toBe(left)
    expect((yield* thrown(0, small, large)).fallen!.left).toBe(left)
  })
)

it.effect("who falls in a bend slides on where he was going", () =>
  Effect.gen(function* () {
    const { road } = course
    for (const s of sharpest(road)) {
      const story = yield* met({ s, u: 0, v: 18, fallen: { ticks: 0, cause: "edge" } }, [], { s: s + 200 })
      const { player } = watch(story)
      const from = road.at(s)
      const beside = (u: number) => {
        const [x, , z] = place(road, player.s, u)
        return Math.abs((x - from.x) * Math.cos(from.heading) + (z - from.z) * Math.sin(from.heading))
      }
      // The road leaves the line by metres, and he does by far less.
      expect(beside(0)).toBeGreaterThan(2)
      expect(beside(player.u)).toBeLessThan(0.5 * beside(0))
    }
  })
)

it.effect("the rival is as solid as the player, riding, fallen and between two cars", () =>
  Effect.gen(function* () {
    const s = here + 130
    const story = yield* met({}, [
      { s: s + 5, direction: -1, v: 14 }, { s: s - 6, u: -1.88, v: 14 }
    ], { u: -1.7, v: 18 })
    const end = watch(story)
    expect(end.rival.fallen?.cause).toBe("car")
    expect(fell(story).filter(crash => crash.cause === "car")).toEqual([])
    expect(end.rival.v).toBe(0)
  })
)
