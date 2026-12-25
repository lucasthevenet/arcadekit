import { expect, it } from "@effect/vitest"
import { Effect, Stream } from "effect"
import { Input } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { fade, Game, gameLogic, Loading, Menu, Ready, type Records } from "../src/game/game.ts"
import { goal, paces } from "../src/game/rival.ts"
import { Ride, type RideState } from "../src/ride/contract.ts"
import { Skater } from "../src/ride/controls.ts"
import { pilot } from "../src/ride/pilot.ts"
import { RideLogic } from "../src/ride/ride.ts"
import { courses } from "../src/road/courses.ts"

// The real tree and the real keys. Only the picture, the sound and the storage are replaced, so no test needs a GPU.
function open(records: Records = {}) {
  const log = { heard: [] as string[], saved: [] as Records[] }
  const write = (line: string) => Effect.sync(() => void log.heard.push(line))
  const logic = gameLogic({
    road: "coast",
    records,
    save: (_road, records) => Effect.sync(() => void log.saved.push(records)),
    load: () => Stream.make(new Loading({ share: 0.5 }), new Ready()),
    away: Stream.empty,
    mute: muted => write(muted ? "mute" : "unmute"),
    rest: resting => write(resting ? "rest" : "go on"),
    play: cue => write(cue)
  })
  const ride = Browser.scene(RideLogic).make({ view: h => h.div() })
  const view = Browser.scene(logic).make({ view: h => h.main(h.children.ride(ride)) })
  return Effect.map(Story.run(view, { actions: [Menu, Skater] }), story => {
    const until = (done: Effect.Effect<boolean>, most: number) =>
      Effect.gen(function* () {
        for (let ticks = 0; ticks < most; ticks++) {
          if (yield* done) return ticks
          yield* story.tick()
          yield* Effect.yieldNow
        }
        throw new Error(`Nothing happened in ${most} ticks`)
      })
    const game = Effect.map(story.model(Game), model => model!)
    const ride = Effect.map(story.model(Ride), model => model!)
    /** From the loading screen to the first tick of a ride of one's own. */
    const start = Effect.gen(function* () {
      yield* until(Effect.map(game, m => m.ride !== null), 60)
      yield* story.tap(0, Input.key("Enter"))
      yield* until(Effect.map(game, m => m.ride?.demo === false), fade + 2)
      yield* story.tick()
    })
    /** A sound is an effect, so it comes a moment after the tick that asked for it. */
    const heard = Effect.andThen(Effect.yieldNow, Effect.sync(() => log.heard))
    return { ...story, saved: log.saved, heard, until, game, ride, start }
  })
}
type Opened = Effect.Success<ReturnType<typeof open>>

/** Hold the keys like somebody who knows the road. */
const press = (story: Opened, { player, rival, cars, props }: RideState) =>
  Effect.gen(function* () {
    const hands = pilot(courses.coast.road, player, {
      effort: 0.5,
      lane: 1.8,
      obstacles: [
        ...cars.map(car => ({ s: car.s, u: car.u, v: car.v * car.direction, half: 1.6, long: 2.8 })),
        ...props.map(({ s, u, size }) => ({ s, u, v: 0, half: 0.7 + size, long: 0.5 })),
        { s: rival.s, u: rival.u, v: rival.v, half: 0.9, long: 1 }
      ]
    })
    yield* story.hold(0, Skater.Steer, hands.steer)
    yield* story.hold(0, Skater.Tuck, hands.tuck > 0.5)
    yield* story.hold(0, Skater.Slide, hands.slide)
  })

it.effect("a demo plays behind the start screen until a key starts a ride", () =>
  Effect.gen(function* () {
    const story = yield* open()
    expect(yield* story.game).toMatchObject({ screen: "loading", ride: null })
    yield* story.until(Effect.map(story.game, m => m.ride !== null), 60)
    expect(yield* story.game).toMatchObject({ screen: "start", share: 1, ride: { demo: true } })
    yield* story.start
    expect(yield* story.game).toMatchObject({
      screen: "ride",
      ride: { demo: false, number: 1, beginner: true, goal: paces.coast.first }
    })
    expect((yield* story.ride).ticks).toBeLessThan(3)
    expect(yield* story.heard).toEqual(["choose", "start"])
  })
)

it.effect("a pause freezes the ride, and R starts it again with the same traffic", () =>
  Effect.gen(function* () {
    const story = yield* open()
    yield* story.start
    const cars = (yield* story.ride).ahead
    yield* story.tick(90)
    yield* story.tap(0, Input.key("Escape"))
    const paused = yield* story.ride
    yield* story.tick(100)
    expect(yield* story.ride).toEqual(paused)
    yield* story.tap(0, Input.key("Escape"))
    yield* story.tick(4)
    expect((yield* story.ride).player.s).toBeGreaterThan(paused.player.s)
    yield* story.tap(0, Input.key("KeyR"))
    yield* story.tick(fade)
    expect(yield* story.game).toMatchObject({ screen: "ride", ride: { number: 1, demo: false } })
    const again = yield* story.ride
    expect(again.ticks).toBeLessThan(6)
    expect(again.ahead).toEqual(cars)
    expect(yield* story.heard).toEqual(["choose", "start", "rest", "back", "go on", "start"])
  })
)

it.effect("after a crash the same ride comes back by itself", () =>
  Effect.gen(function* () {
    const story = yield* open({ coast: { time: 60, points: 100, number: 4 } })
    yield* story.start
    const { id } = (yield* story.game).ride!
    yield* story.hold(0, Skater.Steer, 1)
    yield* story.until(Effect.map(story.ride, m => m.player.fallen !== null), 900)
    yield* story.hold(0, Skater.Steer, 0)
    yield* story.tick()
    expect((yield* story.game).notice).not.toBeNull()
    // From the first white to the new ride it takes well under a second.
    yield* story.until(Effect.map(story.game, m => m.next === fade), 300)
    expect(yield* story.until(Effect.map(story.game, m => m.ride?.id !== id), 60)).toBeLessThan(20)
    expect(yield* story.game).toMatchObject({ screen: "ride", ride: { number: 4 }, notice: null })
    expect((yield* story.game).records.coast?.time).toBe(60)
  })
)

it.effect("a press during the fall brings the next try sooner", () =>
  Effect.gen(function* () {
    const story = yield* open({ coast: { time: 60, points: 100, number: 4 } })
    yield* story.start
    yield* story.hold(0, Skater.Steer, 1)
    yield* story.until(Effect.map(story.ride, m => m.player.fallen !== null), 900)
    yield* story.tap(0, Input.key("Space"))
    expect((yield* story.game).next).toBeGreaterThan(fade)
    yield* story.tick(40)
    yield* story.tap(0, Input.key("Space"))
    expect((yield* story.game).next).toBeLessThanOrEqual(fade)
  })
)

it.effect("the line saves the best time, and the rival wants to beat it", () =>
  Effect.gen(function* () {
    const story = yield* open()
    yield* story.start
    yield* story.until(
      Effect.gen(function* () {
        const ride = yield* story.ride
        yield* press(story, ride)
        return ride.player.finished !== null
      }),
      5000
    )
    yield* story.tick()
    const { screen, result, records } = yield* story.game
    expect(screen).toBe("end")
    const { slides, passes, clock, rival } = result!.parts
    expect(slides + passes + clock + rival).toBe(result!.points)
    expect(result!.record).toBe(true)
    expect(records.coast).toEqual({ time: result!.time, points: result!.points, number: 1 })
    yield* Effect.yieldNow
    expect(story.saved.at(-1)).toEqual(records)

    yield* story.click(Game, Menu.Onward)
    yield* story.tick(fade + 2)
    const next = goal("coast", result!.time)
    expect(next).not.toBe(paces.coast.first)
    expect(yield* story.game).toMatchObject({ screen: "ride", ride: { number: 2, goal: next, beginner: false } })
  })
)

it("the rival stays a little ahead of the best time, within what he can do", () => {
  const { fastest, slowest } = paces.coast
  expect(goal("coast", 53)).toBeLessThan(53)
  expect(goal("coast", 53)).toBeGreaterThan(52)
  expect(goal("coast", 90)).toBe(slowest)
  expect(goal("coast", 30)).toBe(fastest)
})

it.effect("M mutes and unmutes on every screen", () =>
  Effect.gen(function* () {
    const story = yield* open()
    yield* story.tap(0, Input.key("KeyM"))
    expect((yield* story.game).muted).toBe(true)
    yield* story.start
    yield* story.tap(0, Input.key("KeyM"))
    expect((yield* story.game).muted).toBe(false)
    expect(yield* story.heard).toEqual(["mute", "choose", "start", "unmute"])
  })
)
