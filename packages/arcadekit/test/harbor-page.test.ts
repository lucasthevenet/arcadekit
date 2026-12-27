import { type Context, Effect, Option, type Scope } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Player, Seat } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { Story } from "arcadekit/testing"
import {
  AppView, Countdown, Desktop, Hud, Inventory, LeftSail, Menu, PauseMenu, Race, RaceGame, RaceScreen, RightSail, Sail, Settings, System, SystemKeys, Title, Ui, UiKeys
} from "./fixtures/harbor/index.ts"

const one = Player.Id.make("0")
const two = Player.Id.make("1")

const run = <A, E>(body: Effect.Effect<A, E, Desktop | Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(Effect.provideService(body, Desktop, {
    screenshot: Effect.void,
    quit: Effect.void
  })))

const open = Story.run(AppView).pipe(Effect.provide(Input.layerSeats([
  { controls: [UiKeys, SystemKeys, LeftSail] }, { controls: [UiKeys, SystemKeys, RightSail] }
])))
type Open = Effect.Success<typeof open>

const boats = (story: Open) => story.look(Race, race => race.fleet)
/** How hard each boat was driven in the last tick. */
const speeds = (story: Open) => Effect.map(boats(story), fleet => fleet?.map(boat => boat.speed))
const phase = (story: Open) => story.look(Race, race => race.phase)
const steering = (race: Context.Service.Shape<typeof Race>) => Effect.flatMap(race.fleet, Effect.forEach(boat =>
  Effect.map(race.next(boat.rounded), buoy => {
    const off = Math.atan2(buoy.y - boat.y, buoy.x - boat.x) - boat.heading
    return Math.max(-1, Math.min(1, Math.atan2(Math.sin(off), Math.cos(off)) * 30))
  })))

/** Steer each boat at its next buoy and hold the throttle open, for one tick. */
const sail = Effect.fnUntraced(function*(story: Open) {
  for (const [seat, steer] of ((yield* story.look(Race, steering)) ?? []).entries()) {
    yield* story.hold(seat, Sail.Steer, steer)
    yield* story.hold(seat, Sail.Throttle, 1)
  }
  yield* story.tick()
})
const times = <E, R>(count: number, effect: Effect.Effect<unknown, E, R>) =>
  Effect.forEach(Array.from({ length: count }), () => effect, { discard: true })
/** The laps each HUD has heard of. */
const heard = (story: Open) => story.look(RaceScreen, screen => Effect.flatMap(screen.huds, Effect.forEach(hud => hud.laps)))

describe("harbor rush, the page", () => {
  it("starts a race from the title screen and shows a hud per seat", () =>
    run(Effect.gen(function*() {
      const story = yield* open
      expect(yield* story.look(Title, title => title.winner)).toBeNull()
      expect(yield* phase(story)).toBeUndefined()

      yield* story.press(0, Ui.Confirm) // Title > New race
      expect(yield* phase(story)).toBe("Start")
      expect(yield* story.look(Title, () => true)).toBeUndefined()
      yield* story.tick()
      expect(yield* story.look(RaceScreen, screen => Effect.map(screen.huds, huds => huds.map(hud => hud.player)))).toEqual([one, two])
      expect(yield* story.look(Hud, hud => hud.sailing)).toBeNull()
    })))

  it("blocks boats while the countdown and the pause menu exist", () =>
    run(Effect.gen(function*() {
      const story = yield* open
      yield* story.press(0, Ui.Confirm)
      yield* story.hold(0, Sail.Throttle, 1)
      yield* story.hold(1, Sail.Throttle, 1)
      const before = (yield* story.look(Countdown, countdown => countdown.left))!
      yield* story.tick(60)
      expect(yield* speeds(story)).toEqual([0, 0]) // the countdown captures `Sail`
      expect(yield* story.look(Countdown, countdown => countdown.left)).toBeCloseTo(before - 1)
      yield* story.tick(150)
      expect(yield* story.look(Countdown, () => true)).toBeUndefined()
      expect((yield* speeds(story))!.every(speed => speed > 0)).toBe(true)

      yield* story.press(1, System.Pause)
      expect(yield* story.look(PauseMenu, menu => menu.seat)).toBe(1)
      expect(yield* speeds(story)).toEqual([0, 0])
      // The menu belongs to the player who paused: another one's confirm does not reach it.
      yield* story.press(0, Ui.Confirm)
      expect(yield* story.look(PauseMenu, menu => menu.seat)).toBe(1)
      yield* story.press(1, Ui.Confirm)
      expect(yield* story.look(PauseMenu, () => true)).toBeUndefined()
      expect((yield* speeds(story))!.every(speed => speed > 0)).toBe(true)
    })))

  it("gives a shared screen to every seat, whoever opened it", () =>
    run(Effect.gen(function*() {
      const story = yield* open
      yield* story.press(0, Ui.Confirm)
      yield* story.tick(200)
      yield* story.press(1, System.Pause)
      yield* story.press(1, Ui.Down)
      yield* story.press(1, Ui.Down) // Quit race
      yield* story.press(1, Ui.Confirm)
      expect(yield* story.look(Title, title => title.winner)).toBeNull()
      yield* story.press(0, Ui.Down)
      expect(yield* story.look(Menu, menu => menu.index)).toBe(1)
    })))

  it("keeps an inventory to its own player", () =>
    run(Effect.gen(function*() {
      const story = yield* open
      yield* story.press(0, Ui.Confirm)
      yield* story.tick(200)
      yield* story.press(0, Sail.Bag)
      yield* story.hold(0, Sail.Steer, 1)
      yield* story.hold(1, Sail.Steer, 1)
      yield* story.tick()
      expect(yield* story.look(Inventory, bag => bag.index)).toBe(0)
      const [first, second] = (yield* boats(story))!
      expect(first!.heading).toBe(0)
      expect(second!.heading).toBeGreaterThan(0)
    })))

  it("presses a button for the seat whose branch a view is in", () =>
    run(Effect.gen(function*() {
      const story = yield* open
      yield* story.press(0, Ui.Confirm)
      yield* story.tick(200)
      yield* story.click(Hud, hud => hud.push)
      yield* story.tick()
      const [first, second] = (yield* boats(story))!
      expect(first!.boost).toBeGreaterThan(0)
      expect(second!.boost).toBe(0)
    })))

  it("hears each lap of its own player once, when the session confirms it", () =>
    run(Effect.gen(function*() {
      const story = yield* open
      yield* story.press(0, Ui.Confirm)
      let laps: readonly number[] = [0, 0]
      for (let at = 0; at < 1500 && laps[0] === 0; at++) {
        yield* sail(story)
        laps = (yield* heard(story))!
      }
      // A hud hears its own player's laps only, so the seat still short of the buoy has heard nothing.
      expect(laps).toEqual([1, 0])
      expect(yield* story.look(Hud, hud => hud.banner)).toBe(1)
      yield* times(91, sail(story))
      expect(yield* story.look(Hud, hud => hud.banner)).toBeNull()
    })))

  it("ends the race after the laps the page asked for, and names the winner on the title", () =>
    run(Effect.gen(function*() {
      const story = yield* open
      yield* story.press(0, Ui.Confirm)
      let laps = 0
      for (let at = 0; at < 6000 && (yield* phase(story)) !== undefined; at++) {
        yield* sail(story)
        laps = Math.max(laps, ...(yield* heard(story)) ?? [])
      }
      expect(laps).toBe(2) // The third lap ends the race, and the huds go with it.
      expect(yield* story.look(Title, title => title.winner)).toEqual(expect.any(String))
    })), 30_000)

  it("rebinds one seat through the settings screen", () =>
    run(Effect.gen(function*() {
      const story = yield* open
      yield* story.press(0, Ui.Down) // New race > Settings
      yield* story.press(0, Ui.Confirm)
      expect(yield* story.look(Settings, settings => settings.row)).toBe(0)
      const labels = story.look(Settings, ({ keys }) => Effect.all([
        keys.label(Ui.Up), Effect.flatMap(Seat.of(Seat.Id.make(1)).bindings, keys => keys.label(Ui.Up)),
        Effect.map(keys.listening, action => action?.id ?? null)
      ]))
      expect(yield* labels).toEqual(["ArrowUp Pad 12", "ArrowUp Pad 12", null])

      yield* story.press(0, Ui.Confirm) // listen for the key of Ui.Up on seat 0
      expect((yield* labels)![2]).toBe("Ui.Up")
      yield* story.tap(0, Input.key("KeyQ"))
      expect(yield* labels).toEqual(["Q Pad 12", "ArrowUp Pad 12", null]) // the other seat keeps its default

      // The last row restores the defaults.
      const last = (yield* story.look(Settings, settings => settings.slots))!.length
      for (let row = 0; row < last; row++) yield* story.press(0, Ui.Down)
      yield* story.press(0, Ui.Confirm)
      expect(yield* labels).toEqual(["ArrowUp Pad 12", "ArrowUp Pad 12", null])
    })))

  it("hears a key that two seats share once", () =>
    run(Effect.gen(function*() {
      const story = yield* open
      yield* story.tap(0, Input.key("ArrowDown"))
      expect(yield* story.look(Menu, menu => menu.index)).toBe(1)
      yield* story.tap(0, Input.key("ArrowUp"))
      yield* story.tap(0, Input.key("Enter"))
      yield* story.tap(0, Input.key("Escape"))
      expect(yield* story.look(PauseMenu, menu => menu.seat)).toBe(0)
      yield* story.tap(1, Input.key("Escape"))
      expect(yield* story.look(PauseMenu, () => true)).toBeUndefined()
    })))

  it("replays the race the page ran, without the pause menu in it", () =>
    run(Effect.gen(function*() {
      const story = yield* open
      yield* story.press(0, Ui.Confirm)
      yield* times(220, sail(story))
      yield* story.press(1, System.Pause)
      yield* story.tick(5)
      yield* story.press(1, Ui.Confirm)
      yield* times(60, sail(story))
      const { recording, checkpoint } = (yield* story.look(RaceScreen, ({ match }) =>
        Effect.map(Effect.all({ recording: match.recording, checkpoint: match.checkpoint }), all => ({
          recording: Option.getOrThrow(all.recording), checkpoint: Option.getOrThrow(all.checkpoint)
        }))))!
      expect(recording.ticks.length).toBeGreaterThan(280)

      // The frames were taken after the page: while seat 1 had the menu open, neither boat got its throttle.
      const throttle = recording.ticks.map(({ frames }) => Object.values(frames).some(frame => Sail.Throttle.id in frame.actions))
      expect(throttle.slice(230, 280)).toContain(true)
      expect(throttle).toContain(false)
      const again = yield* Replay.run(RaceGame, recording)
      expect(again.diverged).toEqual([])
      expect(again.checkpoint).toBe(checkpoint)
    })))
})
