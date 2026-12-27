import { expect, it } from "@effect/vitest"
import { Player } from "arcadekit"
import { Story } from "arcadekit/testing"
import { Effect } from "effect"
import { impactTicks } from "../src/race/contacts.ts"
import { Pilot } from "../src/race/controls.ts"
import { halfWidth, laps, length, pads } from "../src/race/course.ts"
import { Finished } from "../src/race/craft.ts"
import { RaceGame } from "../src/race/race.ts"

// The one-player game reads its roster's controls regardless of the player's ID.
const pilot = Player.Id.make("pilot-07")
const grid = Story.simulate(RaceGame, { roster: [pilot] })
type Grid = Effect.Success<typeof grid>
// Read all six craft and their contacts at the same committed tick.
const look = (story: Grid) =>
  story.read(race =>
    Effect.gen(function* () {
      return {
        ...(yield* race.pilot),
        ticks: yield* race.clock,
        place: yield* race.place,
        rivals: yield* race.rivals,
        contacts: yield* race.contacts
      }
    })
  )

it.effect("locks the grid until green and spends one full charge per boost", () =>
  Effect.gen(function* () {
    const story = yield* grid
    story.tick(179)
    story.raise(pilot, Pilot.Boost)
    story.tick()
    expect(look(story)).toMatchObject({ ticks: 0, speed: 0, charge: 1, boost: 0 })
    story.raise(pilot, Pilot.Boost)
    story.tick()
    expect(look(story)).toMatchObject({ ticks: 1, charge: 0, boost: 89 })
    story.tick(60)
    story.raise(pilot, Pilot.Boost)
    story.tick(29)
    expect(look(story)).toMatchObject({ ticks: 90, charge: 0, boost: 0 })
    story.tick()
    expect(look(story).charge).toBeGreaterThan(0)
  })
)

it.effect("the start pad fires once across a checkpoint and braking slows the burst", () =>
  Effect.gen(function* () {
    const story = yield* grid
    story.tick(180 + 140)
    const checkpoint = story.checkpoint()
    expect(look(story).distance).toBeLessThan(pads[0]!.distance)
    story.tick(20)
    const boosted = look(story)
    expect(boosted.distance).toBeGreaterThan(pads[0]!.distance)
    expect(boosted.boost).toBeGreaterThan(0)
    expect(story.emitted.filter(e => e.tag === "Boosted")).toHaveLength(1)
    story.restore(checkpoint)
    story.tick(20)
    expect(look(story)).toEqual(boosted)
    story.hold(pilot, Pilot.Brake, true)
    story.tick(10)
    expect(look(story).speed).toBeLessThan(boosted.speed)
    expect(look(story).boost).toBe(boosted.boost - 10)
  })
)

it.effect("hitting a rail costs speed and deflects the pilot back onto the road", () =>
  Effect.gen(function* () {
    const story = yield* grid
    story.tick(180 + 60)
    story.hold(pilot, Pilot.Right, true)
    for (let i = 0; i < 60 && !look(story).hit; i++) story.tick()
    const impact = look(story)
    expect(impact.x).toBe(halfWidth - 2)
    expect(story.emitted.at(-1)?.tag).toBe("Impact")
    expect(impact.hit).toBeGreaterThan(0)
    expect(impact.speed).toBeLessThan(39)
    story.hold(pilot, Pilot.Right, false)
    story.tick()
    expect(look(story).x).toBeLessThan(impact.x)
  })
)

it.effect("a pilot can beat all five rivals, finish once and restart on the grid", () =>
  Effect.gen(function* () {
    const story = yield* grid
    const start = story.checkpoint()
    story.tick(180)
    // Correct toward the middle five times a second, using only digital inputs.
    for (let i = 0; i < 500; i++) {
      const m = look(story)
      if (m.finished) break
      expect(Math.abs(m.x)).toBeLessThanOrEqual(halfWidth - 2)
      for (const rival of m.rivals) expect(Math.abs(rival.x)).toBeLessThanOrEqual(halfWidth - 2)
      expect(m.charge).toBeGreaterThanOrEqual(0)
      expect(m.charge).toBeLessThanOrEqual(1)
      expect(m.splits.length).toBeLessThan(laps)
      story.hold(pilot, Pilot.Steer, Math.abs(m.x) > 4 ? -Math.sign(m.x) : 0)
      if (m.charge === 1 && m.boost === 0) story.raise(pilot, Pilot.Boost)
      story.tick(12)
    }
    const result = look(story)
    expect(result.distance).toBe(length * laps)
    expect(result.splits).toHaveLength(laps)
    expect(result.splits.reduce((a, b) => a + b, 0)).toBe(result.ticks)
    expect(result.place).toBe(1)
    story.press(pilot, Pilot.Boost)
    expect(look(story)).toEqual(result)
    expect(story.emitted.filter(e => e.tag === "Finished").map(e => e.message)).toEqual([
      new Finished({ ticks: result.ticks, place: 1 })
    ])
    story.restore(start)
    expect(look(story)).toMatchObject({ ticks: -180, finished: false, splits: [], distance: 0 })
    expect(look(story).place).toBe(6)
  })
)

it.effect("a boosted contact deflects both ships and replays from a checkpoint", () =>
  Effect.gen(function* () {
    const story = yield* grid
    story.tick(180)
    story.raise(pilot, Pilot.Boost)
    story.tick(60)
    const checkpoint = story.checkpoint()
    for (let tick = 0; tick < 30 && !look(story).contacts.some(c => c.a === 0); tick++) story.tick()
    const collision = look(story)
    const contact = collision.contacts.find(c => c.a === 0)!
    expect(contact).toMatchObject({ ticks: impactTicks })
    expect(collision.kick * collision.rivals[contact.b - 1]!.kick).toBeLessThan(0)
    expect(collision.boost).toBeGreaterThan(0)
    expect(collision.hit).toBe(0)
    expect(story.emitted.filter(e => e.tag === "Impact")).toHaveLength(1)
    story.restore(checkpoint)
    story.tick(collision.ticks - 60)
    expect(look(story)).toEqual(collision)
  })
)

it.effect("replays an active rival collision without giving the pilot an impact cue", () =>
  Effect.gen(function* () {
    const story = yield* grid
    // On the hands-off opening lap, rivals 1 and 3 meet on tick 274.
    story.tick(180 + 273)
    const announced = story.emitted.length
    story.tick()
    const collision = look(story)
    expect(collision.contacts).toMatchObject([{ a: 1, b: 3, ticks: impactTicks }])
    expect(collision.rivals[0]!.kick).toBeLessThan(0)
    expect(collision.rivals[2]!.kick).toBeGreaterThan(0)
    expect(collision.kick).toBe(0)
    expect(story.emitted.slice(announced).some(e => e.tag === "Impact")).toBe(false)

    const checkpoint = story.checkpoint()
    story.tick(12)
    const later = look(story)
    expect(later.contacts[0]!.ticks).toBe(impactTicks - 12)
    story.restore(checkpoint)
    expect(look(story)).toEqual(collision)
    story.tick(12)
    expect(look(story)).toEqual(later)
  })
)
