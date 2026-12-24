import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Input } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { Game, gameLogic, Menu } from "../src/game/game.ts"
import { Pilot } from "../src/race/controls.ts"
import { Race, RaceLogic } from "../src/race/race.ts"

// Keep the real local tree and physical bindings. Only the display and
// platform services are replaced, so the test needs neither WebGL nor storage.
const race = Browser.scene(RaceLogic).make({ view: h => h.div() })
function open(audio: string[]) {
  const logic = gameLogic({
    best: null,
    save: () => Effect.void,
    mute: () => Effect.void,
    raceAudio: action =>
      Effect.sync(() => {
        audio.push(action)
      }),
    sound: () => Effect.void
  })
  const view = Browser.scene(logic).make({ view: h => h.main(h.children.race(race)) })
  return Story.run(view, { actions: [Menu, Pilot] })
}

it.effect("pausing freezes the clock and restarting replaces the session", () =>
  Effect.gen(function* () {
    const audio: string[] = []
    const story = yield* open(audio)
    yield* story.tap(0, Input.key("Enter"))
    yield* story.tick(190)
    yield* story.tap(0, Input.key("Space"))
    yield* story.tap(0, Input.key("Escape"))
    const paused = yield* story.model(Race)
    expect(paused!.boost).toBeGreaterThan(0)
    yield* story.tick(100)
    expect(yield* story.model(Race)).toEqual(paused)
    yield* story.tap(0, Input.key("Enter"))
    yield* story.tick(4)
    expect((yield* story.model(Race))!.distance).toBeGreaterThan(paused!.distance)
    yield* story.tap(0, Input.key("KeyR"))
    expect(yield* story.model(Race)).toMatchObject({ distance: 0, charge: 1, boost: 0 })
    yield* story.click(Game, Menu.Leave)
    yield* story.tick()
    expect(yield* story.model(Game)).toMatchObject({ screen: "title" })
    expect(yield* story.model(Race)).toBeUndefined()
    yield* Effect.yieldNow
    expect(audio).toEqual(["start", "pause", "resume", "start", "stop"])
  })
)

it.effect("the confirmed finish sets a record that survives the next grid", () =>
  Effect.gen(function* () {
    const audio: string[] = []
    const story = yield* open(audio)
    yield* story.tap(0, Input.key("Enter"))
    yield* story.tick(5500)
    const time = (yield* story.model(Race))!.ticks
    expect(yield* story.model(Game)).toMatchObject({ screen: "results", best: time, record: true })
    yield* story.tap(0, Input.key("Enter"))
    expect(yield* story.model(Game)).toMatchObject({ screen: "race", best: time, record: false })
    expect((yield* story.model(Race))!.ticks).toBeLessThan(0)
    yield* Effect.yieldNow
    expect(audio).toEqual(["start", "stop", "start"])
  })
)
