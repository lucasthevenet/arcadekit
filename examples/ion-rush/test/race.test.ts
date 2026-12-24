import { expect, it } from "@effect/vitest"
import { Player } from "arcadekit"
import { Story } from "arcadekit/testing"
import { Effect } from "effect"
import { Pilot } from "../src/race/controls.ts"
import { halfWidth, laps, length, pads } from "../src/race/course.ts"
import { Finished, place, Race, RaceLogic } from "../src/race/race.ts"

const pilot = Player.Id.make("0")
const grid = Story.simulate(RaceLogic, { roster: [pilot] })

it.effect("locks the grid until green and spends one full charge per boost", () =>
  Effect.gen(function* () {
    const story = yield* grid
    story.tick(179)
    story.raise(pilot, Pilot.Boost)
    story.tick()
    expect(story.model(Race)).toMatchObject({ ticks: 0, speed: 0, charge: 1, boost: 0 })
    story.raise(pilot, Pilot.Boost)
    story.tick()
    expect(story.model(Race)).toMatchObject({ ticks: 1, charge: 0, boost: 89 })
    story.tick(60)
    story.raise(pilot, Pilot.Boost)
    story.tick(29)
    expect(story.model(Race)).toMatchObject({ ticks: 90, charge: 0, boost: 0 })
    story.tick()
    expect(story.model(Race)!.charge).toBeGreaterThan(0)
  })
)

it.effect("the start pad fires once across a checkpoint and braking slows the burst", () =>
  Effect.gen(function* () {
    const story = yield* grid
    story.tick(180 + 140)
    const checkpoint = story.checkpoint()
    expect(story.model(Race)!.distance).toBeLessThan(pads[0]!.distance)
    story.tick(20)
    const boosted = story.model(Race)!
    expect(boosted.distance).toBeGreaterThan(pads[0]!.distance)
    expect(boosted.boost).toBeGreaterThan(0)
    expect(story.emitted.filter(e => e.tag === "Boosted")).toHaveLength(1)
    story.restore(checkpoint)
    story.tick(20)
    expect(story.model(Race)).toEqual(boosted)
    story.hold(pilot, Pilot.Brake, true)
    story.tick(10)
    expect(story.model(Race)!.speed).toBeLessThan(boosted.speed)
    expect(story.model(Race)!.boost).toBe(boosted.boost - 10)
  })
)

it.effect("hitting a rail costs speed and deflects the pilot back onto the road", () =>
  Effect.gen(function* () {
    const story = yield* grid
    story.tick(180 + 60)
    story.hold(pilot, Pilot.Right, true)
    for (let i = 0; i < 60 && !story.model(Race)!.hit; i++) story.tick()
    const impact = story.model(Race)!
    expect(impact.x).toBe(halfWidth - 2)
    expect(story.emitted.at(-1)?.tag).toBe("Impact")
    expect(impact.hit).toBeGreaterThan(0)
    expect(impact.speed).toBeLessThan(39)
    story.hold(pilot, Pilot.Right, false)
    story.tick()
    expect(story.model(Race)!.x).toBeLessThan(impact.x)
  })
)

it.effect("a pilot can beat all five rivals, finish once and restart on the grid", () =>
  Effect.gen(function* () {
    const story = yield* grid
    const start = story.checkpoint()
    story.tick(180)
    // Correct toward the middle five times a second, using only digital inputs.
    for (let i = 0; i < 500; i++) {
      const m = story.model(Race)!
      if (m.finished) break
      story.hold(pilot, Pilot.Steer, Math.abs(m.x) > 4 ? -Math.sign(m.x) : 0)
      if (m.charge === 1 && m.boost === 0) story.raise(pilot, Pilot.Boost)
      story.tick(12)
    }
    const result = story.model(Race)!
    expect(result.distance).toBe(length * laps)
    expect(result.splits).toHaveLength(laps)
    expect(result.splits.reduce((a, b) => a + b, 0)).toBe(result.ticks)
    expect(place(result)).toBe(1)
    story.press(pilot, Pilot.Boost)
    expect(story.model(Race)).toEqual(result)
    expect(story.emitted.filter(e => e.tag === "Finished").map(e => e.body)).toEqual([
      new Finished({ ticks: result.ticks, place: 1 })
    ])
    story.restore(start)
    expect(story.model(Race)).toMatchObject({ ticks: -180, finished: false, splits: [], distance: 0 })
    expect(place(story.model(Race)!)).toBe(6)
  })
)

it.effect("a boosted contact deflects both ships and replays from a checkpoint", () =>
  Effect.gen(function* () {
    const story = yield* grid
    story.tick(180)
    story.raise(pilot, Pilot.Boost)
    story.tick(60)
    const checkpoint = story.checkpoint()
    for (let tick = 0; tick < 30 && !story.model(Race)!.contacts.some(c => c.a === 0); tick++) story.tick()
    const collision = story.model(Race)!
    const contact = collision.contacts.find(c => c.a === 0)!
    expect(contact).toBeDefined()
    expect(collision.kick * collision.rivals[contact.b - 1]!.kick).toBeLessThan(0)
    expect(collision.boost).toBeGreaterThan(0)
    expect(collision.hit).toBe(0)
    expect(story.emitted.filter(e => e.tag === "Impact")).toHaveLength(1)
    story.restore(checkpoint)
    story.tick(collision.ticks - 60)
    expect(story.model(Race)).toEqual(collision)
  })
)
