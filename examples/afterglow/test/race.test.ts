import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Player } from "arcadekit"
import { Story } from "arcadekit/testing"
import { Flight } from "../src/controls.ts"
import { handling, lights, ticksPerSecond } from "../src/race/handling.ts"
import { fieldSize, player, Race, RaceLogic } from "../src/race/race.ts"
import { gap, sample, trackOf } from "../src/track/index.ts"

const you = Player.Id.make("0")

const open = (props: Partial<(typeof Race)["~arcadekit/Shape"]["props"]> = {}, seed = 7) =>
  Story.simulate(RaceLogic, { props: { course: "halcyon", laps: 3, demo: false, ...props }, seed, roster: [you] })

const mine = (story: Story.Story) => story.model(Race)!.board[player]!
const heard = (story: Story.Story, tag: string) => story.emitted.filter(fact => fact.tag === tag).map(({ body }) => body as Record<string, number>)

describe("the start", () => {
  it.effect("holds everybody on the grid and counts them down", () => Effect.gen(function*() {
    const story = yield* open()
    const grid = story.model(Race)!.board.map(({ distance }) => distance)
    story.hold(you, Flight.Burn, true)
    story.tick(lights)
    expect(story.model(Race)!.board.map(({ distance }) => distance)).toEqual(grid)
    expect(heard(story, "Counted").map(({ left }) => left)).toEqual([3, 2, 1, 0])
    story.tick(ticksPerSecond)
    expect(story.model(Race)!.board.every(({ speed }) => speed > 0)).toBe(true)
  }))
})

describe("a craft", () => {
  it.effect("trades the reactor for speed", () => Effect.gen(function*() {
    const [calm, burning] = [yield* open(), yield* open()]
    burning.hold(you, Flight.Burn, true)
    for (const story of [calm, burning]) story.tick(lights + 2 * ticksPerSecond)
    expect(mine(burning).distance).toBeGreaterThan(mine(calm).distance + 10)
    expect(mine(burning).energy).toBeLessThan(mine(calm).energy - 0.3)
  }))

  it.effect("goes out when it burns the reactor dry and comes back later", () => Effect.gen(function*() {
    const story = yield* open()
    story.hold(you, Flight.Burn, true)
    for (let i = 0; i < 20 * ticksPerSecond && !mine(story).spent; i++) story.tick()
    expect(mine(story).spent).toBe(true)
    expect(heard(story, "Flamedout").filter(({ craft }) => craft === player)).toHaveLength(1)
    story.hold(you, Flight.Burn, false)
    for (let i = 0; i < 20 * ticksPerSecond && mine(story).spent; i++) story.tick()
    expect(mine(story).energy).toBeGreaterThanOrEqual(handling.spent.until)
  }))

  it.effect("stays between the rails and pays for touching them", () => Effect.gen(function*() {
    const story = yield* open()
    story.hold(you, Flight.Steer, 1)
    const track = trackOf("halcyon")
    for (let i = 0; i < lights + 5 * ticksPerSecond; i++) {
      story.tick()
      const { distance, offset } = mine(story)
      const tip = Math.abs(offset) + handling.hull.width / 2
      expect(tip).toBeLessThanOrEqual(sample(track, track.half, distance) + 0.01)
    }
    expect(heard(story, "Struck").some(({ craft }) => craft === player)).toBe(true)
  }))

  it.effect("turns harder on the airbrake and is slower for it", () => Effect.gen(function*() {
    const [open_, braked] = [yield* open(), yield* open()]
    for (const story of [open_, braked]) story.tick(lights + 2 * ticksPerSecond)
    braked.hold(you, Flight.Airbrake, true)
    for (const story of [open_, braked]) {
      story.hold(you, Flight.Steer, 1)
      story.tick(20)
    }
    expect(mine(braked).offset).toBeGreaterThan(mine(open_).offset)
    expect(mine(braked).speed).toBeLessThan(mine(open_).speed)
  }))

  it.effect("is pulled along and charged in the wake of another", () => Effect.gen(function*() {
    const story = yield* open()
    story.tick(lights)
    // Everybody starts in a wake but the two in front.
    const { energy } = mine(story)
    story.tick(ticksPerSecond)
    expect(mine(story).draft).toBeGreaterThan(0.25)
    expect(mine(story).energy).toBeGreaterThan(energy + handling.trickle)
  }))

  it.effect("flies by thumbs: one steers to its side and both burn", () => Effect.gen(function*() {
    const story = yield* open()
    story.tick(lights + ticksPerSecond)
    const { offset } = mine(story)
    story.hold(you, Flight.Port, true)
    story.tick(20)
    expect(mine(story).offset).toBeLessThan(offset)
    story.hold(you, Flight.Starboard, true)
    story.tick(20)
    expect(mine(story).heat).toBeGreaterThan(0.5)
  }))
})

describe("a race", () => {
  it.effect.each(["halcyon", "umbra"] as const)("is flown to the end by the autopilot on %s", course => Effect.gen(function*() {
    const story = yield* open({ course, laps: 1, demo: true })
    for (let i = 0; i < 60 * ticksPerSecond && heard(story, "Finished").length < fieldSize; i++) story.tick()
    const { board } = story.model(Race)!
    const order = [...board].sort((a, b) => a.rank - b.rank)
    expect(order.map(({ rank }) => rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    order.slice(1).forEach(({ finish }, i) => expect(finish).toBeGreaterThanOrEqual(order[i]!.finish))
    // The log and the announcements tell the same story, and the only lap is the best one.
    for (const { craft, rank, time } of heard(story, "Finished")) {
      expect(board[craft!]).toMatchObject({ rank, finish: time, best: time, lap: 1 })
    }
  }))

  it.effect("gives every craft that flies over a pad a kick", () => Effect.gen(function*() {
    const story = yield* open({ demo: true })
    for (let i = 0; i < 40 * ticksPerSecond && heard(story, "Kicked").length === 0; i++) story.tick()
    const [{ craft }] = heard(story, "Kicked") as [{ craft: number }]
    const { distance, speed } = story.model(Race)!.board[craft]!
    const near = trackOf("halcyon").course.pads.map(({ knot }) => Math.abs(gap(trackOf("halcyon"), distance, trackOf("halcyon").distanceOf(knot))))
    expect(Math.min(...near)).toBeLessThan(5)
    story.tick(ticksPerSecond / 2)
    expect(story.model(Race)!.board[craft]!.speed).toBeGreaterThan(speed)
  }))

  it.effect("flies a craft on after the flag, whatever its pilot does", () => Effect.gen(function*() {
    const story = yield* open({ laps: 1 })
    for (let i = 0; i < 90 * ticksPerSecond && mine(story).finish === 0; i++) story.tick()
    const { finish, distance } = mine(story)
    expect(finish).toBeGreaterThan(0)
    const knocks = () => heard(story, "Struck").filter(({ craft }) => craft === player).length
    const before = knocks()
    story.hold(you, Flight.Steer, 1)
    story.tick(5 * ticksPerSecond)
    expect(mine(story).finish).toBe(finish)
    expect(mine(story).distance).toBeGreaterThan(distance + 400)
    expect(knocks()).toBe(before)
  }))

  it.effect("ends the same way from the same seed, and from any moment it was saved at", () => Effect.gen(function*() {
    const [first, second] = [yield* open({}, 3), yield* open({}, 3)]
    for (const story of [first, second]) {
      story.hold(you, Flight.Steer, 0.4)
      story.tick(lights + 4 * ticksPerSecond)
    }
    const saved = first.checkpoint()
    expect(second.checkpoint()).toBe(saved)
    first.tick(4 * ticksPerSecond)
    const end = first.checkpoint()
    second.tick(17)
    second.restore(saved)
    second.tick(4 * ticksPerSecond)
    expect(second.checkpoint()).toBe(end)
  }))
})
