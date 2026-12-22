import { Effect, type Scope } from "effect"
import { describe, expect, it } from "vitest"
import { Actions, Player } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { Story } from "arcadekit/testing"
import {
  App, AppView, Boat, Countdown, Course, Desktop, Hud, Inventory, Menu, PauseMenu, Race, RaceLogic, Sail, Settings, System, Title, Ui
} from "../examples/harbor/index.ts"

const one = Player.Id.make("0")
const two = Player.Id.make("1")

const run = <A, E>(body: Effect.Effect<A, E, Desktop | Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(Effect.provideService(body, Desktop, {
    screenshot: Effect.void,
    quit: Effect.void
  })))

/** Steer each boat at its next buoy and hold the throttle open. */
const pilot = (story: Story.Local) =>
  Effect.gen(function*() {
    const course = yield* story.model(Course)
    if (!course) return
    for (const [seat, player] of [one, two].entries()) {
      const boat = yield* story.model(Boat, player)
      if (!boat) continue
      const buoy = course.buoys[boat.rounded % course.buoys.length]!
      const wanted = Math.atan2(buoy.y - boat.y, buoy.x - boat.x)
      const off = Math.atan2(Math.sin(wanted - boat.heading), Math.cos(wanted - boat.heading))
      yield* story.hold(seat, Sail.steer, Math.max(-1, Math.min(1, off * 30)))
      yield* story.hold(seat, Sail.throttle, 1)
    }
  })

const sail = (story: Story.Local, ticks: number) =>
  Effect.forEach(Array.from({ length: ticks }), () => Effect.andThen(pilot(story), story.tick()), { discard: true })

const open = Story.run(AppView, { seats: 2, seed: 7, actions: [Ui, System, Sail] })

describe("harbor rush, local tier", () => {
  it("starts a race from the title screen and shows a hud per seat", () =>
    run(Effect.gen(function*() {
      const story = yield* open
      expect(yield* story.model(Title)).toEqual({ settings: false })
      expect(yield* story.model(Race)).toBeUndefined()

      yield* story.press(0, Ui.confirm) // Title > New race
      expect(yield* story.model(Race)).toEqual({ phase: "Start" })
      expect(yield* story.model(Title)).toBeUndefined()

      // The race's view places one hud per seat and a pause listener, under the simulation it draws.
      const race = yield* story.view(Race)
      expect(race?.path).toBe("Host/Game/Race:1")
      expect(yield* story.model(Hud, one)).toEqual({ banner: null, laps: 0 })
      expect(yield* story.model(Hud, two)).toEqual({ banner: null, laps: 0 })
      expect((yield* story.view(Hud, one))?.path).toBe("Host/Game/Race:1/Hud:0")
    })))

  it("blocks boats while the countdown and the pause menu exist", () =>
    run(Effect.gen(function*() {
      const story = yield* open
      yield* story.press(0, Ui.confirm)
      yield* story.hold(0, Sail.throttle, 1)
      yield* story.hold(1, Sail.throttle, 1)
      yield* story.tick(60)
      expect((yield* story.input(Boat, one))?.throttle).toBe(0) // the countdown captures `sail.*`
      // A local tick never runs the simulation it grafted, so the countdown falls by exactly one a tick.
      expect(yield* story.model(Countdown)).toEqual({ ticks: 119 })
      yield* story.tick(150)
      expect(yield* story.model(Countdown)).toBeUndefined()
      expect((yield* story.input(Boat, two))?.throttle).toBe(1)

      yield* story.press(1, System.pause)
      expect(yield* story.model(PauseMenu)).toEqual({ settings: false })
      for (const player of [one, two]) {
        expect((yield* story.input(Boat, player))?.throttle).toBe(0) // pause blocks both boats
      }
      // The menu belongs to the seat that paused: another seat's confirm does not reach it.
      yield* story.press(0, Ui.confirm)
      expect(yield* story.model(PauseMenu)).toEqual({ settings: false })
      yield* story.press(1, Ui.confirm)
      expect(yield* story.model(PauseMenu)).toBeUndefined()
      expect((yield* story.input(Boat, one))?.throttle).toBe(1)
    })))

  it("gives a shared screen to every seat, whoever opened it", () =>
    run(Effect.gen(function*() {
      const story = yield* open
      yield* story.press(0, Ui.confirm)
      yield* story.tick(200)
      yield* story.press(1, System.pause) // seat 1 pauses, so the menu is seat 1's
      yield* story.press(1, Ui.down)
      yield* story.press(1, Ui.down) // Quit race
      yield* story.press(1, Ui.confirm)
      expect(yield* story.model(Title)).toEqual({ settings: false })
      // Title is `owner: "shared"`, so the seat that did not quit may use it too.
      yield* story.press(0, Ui.down)
      expect(yield* story.model(Menu)).toEqual({ index: 1 })
    })))

  it("keeps a player-owned inventory to its own player", () =>
    run(Effect.gen(function*() {
      const story = yield* open
      yield* story.press(0, Ui.confirm)
      yield* story.tick(200)
      yield* story.press(0, Sail.inventory)
      yield* story.hold(0, Sail.steer, 1)
      yield* story.hold(1, Sail.steer, 1)
      yield* story.tick()
      expect(yield* story.model(Inventory)).toEqual({ index: 0 })
      expect((yield* story.input(Boat, one))?.steer).toBe(0)
      expect((yield* story.input(Boat, two))?.steer).toBe(1)
    })))

  it("hears each lap of its own player once, through the session's confirmed events", () =>
    run(Effect.gen(function*() {
      const story = yield* open
      yield* story.press(0, Ui.confirm)
      let laps = 0
      for (let at = 0; at < 1500 && laps === 0; at++) {
        yield* pilot(story)
        yield* story.tick()
        laps = (yield* story.model(Hud, one))?.laps ?? 0
      }
      expect((yield* story.model(Hud, one))?.laps).toBe(1)
      expect((yield* story.model(Hud, one))?.banner).toBe(1)
      // A hud hears its own player's laps only, so the seat still short of the buoy has heard nothing.
      expect((yield* story.model(Hud, two))?.laps).toBe(0)
    })))

  it("ends the race after the laps the app asked for, and names the winner on the title", () =>
    run(Effect.gen(function*() {
      const story = yield* open
      yield* story.press(0, Ui.confirm)
      let laps = 0
      for (let at = 0; at < 6000 && (yield* story.model(Race)) !== undefined; at++) {
        yield* pilot(story)
        yield* story.tick()
        for (const player of [one, two]) laps = Math.max(laps, (yield* story.model(Hud, player))?.laps ?? 0)
      }
      expect(laps).toBe(2) // The third lap ends the race, and the huds go with it.
      expect(yield* story.model(App)).toMatchObject({ _tag: "Title", lastWinner: expect.any(String) })
    })), 30_000)

  it("rebinds one seat through the settings screen", () =>
    run(Effect.gen(function*() {
      const story = yield* open
      yield* story.press(0, Ui.down) // New race > Settings
      expect(yield* story.model(Menu)).toEqual({ index: 1 })
      yield* story.press(0, Ui.confirm)
      expect(yield* story.model(Settings)).toEqual({ row: 0 })

      const before = (yield* story.view(Settings))!.get("Bindings") as Actions.Bound
      expect(before.actions[0]?.id).toBe("ui.up")
      expect(before.label(0, before.actions[0]!)).toBe("ArrowUp Pad 12")

      yield* story.press(0, Ui.confirm) // listen for ui.up on seat 0
      expect(((yield* story.view(Settings))!.get("Bindings") as Actions.Bound).listening)
        .toEqual({ seat: 0, action: "ui.up" })
      yield* story.tap(0, Actions.key("KeyQ"))

      const after = (yield* story.view(Settings))!.get("Bindings") as Actions.Bound
      expect(after.listening).toBeNull()
      expect(after.label(0, after.actions[0]!)).toBe("Q")
      expect(after.label(1, after.actions[0]!)).toBe("ArrowUp Pad 12") // the other seat keeps its default
    })))

  it("replays the race the local tier ran, without the pause menu in it", () =>
    run(Effect.gen(function*() {
      const story = yield* open
      yield* story.press(0, Ui.confirm)
      yield* sail(story, 220)
      yield* story.press(1, System.pause)
      yield* story.tick(5)
      yield* story.press(1, Ui.confirm)
      yield* sail(story, 60)
      const recording = (yield* story.recording(Race))!
      expect(recording.ticks.length).toBeGreaterThan(280)

      // The frames were taken after the local pass: while seat 1 had the menu open, neither boat got its throttle.
      const throttle = recording.ticks.map(({ frames }) => Object.values(frames).some(frame => Sail.throttle.id in frame.actions))
      expect(throttle.slice(230, 280)).toContain(true)
      expect(throttle).toContain(false)
      const again = yield* Replay.run(RaceLogic, recording)
      expect(again.diverged).toEqual([])
      expect(again.checkpoint).toBe(yield* story.checkpoint(Race))
    })))
})
