/** Wind Relay: menus around a session, a pause that stops its clock, and a save that brings it back. */
import { Effect, Option, type Scope } from "effect"
import { describe, expect, it } from "vitest"
import { Input } from "arcadekit"
import { Canvas } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { Pad, PadKeys, Race } from "./fixtures/race/race.ts"
import { DefaultKeys, Keys, Lobby, PauseMenu, Racing, RelayScreen, Results, WindRelay } from "./fixtures/relay/relay.ts"

const open = Effect.provide(Story.run(RelayScreen).pipe(Effect.provide(Input.layer(DefaultKeys, PadKeys))), Canvas.layer)
const run = <A, E>(body: Effect.Effect<A, E, Scope.Scope>) => Effect.runPromise(Effect.scoped(body))
type Page = Story.Local<typeof WindRelay.Service>

const race = (story: Page) => story.look(Race, race => race.now)
const checkpoint = (story: Page) =>
  Effect.map(story.look(Racing, ({ match }) => match.checkpoint), saved => Option.getOrThrow(saved!))
/** Which screens are on. */
const screens = (story: Page) => Effect.map(Effect.all({
  lobby: story.look(Lobby, () => true), race: story.look(Racing, () => true), pause: story.look(PauseMenu, () => true),
  results: story.look(Results, () => true)
}), on => Object.entries(on).flatMap(([name, on]) => on ? [name] : []))

describe("Wind Relay", () => {
  it("goes from the lobby through a race to its result and back", () =>
    run(Effect.gen(function*() {
      const story = yield* open
      expect(yield* screens(story)).toEqual(["lobby"])
      yield* story.press(0, Keys.Confirm)
      expect(yield* screens(story)).toEqual(["race"])
      yield* story.press(0, Pad.Boost)
      expect((yield* race(story))!.charges).toBe(1)
      while (yield* race(story)) yield* story.tick()
      expect(yield* story.look(Results, ({ ticks }) => ticks)).toBe(88)
      // The race is gone, so its key does nothing and the result's does.
      yield* story.press(0, Pad.Boost)
      expect(yield* screens(story)).toEqual(["results"])
      yield* story.press(0, Keys.Confirm)
      expect(yield* screens(story)).toEqual(["lobby"])
    })))

  it("stops the race's clock while paused and lets no key through the menu", () =>
    run(Effect.gen(function*() {
      const story = yield* open
      yield* story.press(0, Keys.Confirm)
      yield* story.tick(5)
      yield* story.press(0, Keys.Pause)
      const held = yield* race(story)
      expect(yield* screens(story)).toEqual(["race", "pause"])
      yield* story.press(0, Pad.Boost)
      yield* story.press(0, Keys.Pause)
      yield* story.tick(30)
      expect(yield* race(story)).toEqual(held)
      yield* story.press(0, Keys.Confirm)
      yield* story.tick(3)
      expect(yield* screens(story)).toEqual(["race"])
      const after = (yield* race(story))!
      expect(after.ticks).toBeGreaterThan(held!.ticks)
      // The press made while paused never reached the race, then or now.
      expect(after.charges).toBe(2)
    })))

  it("reopens a saved race paused, exactly where it was", () =>
    run(Effect.gen(function*() {
      const first = yield* open
      yield* first.press(0, Keys.Confirm)
      yield* first.press(0, Pad.Boost)
      yield* first.tick(4)
      yield* first.press(0, Keys.Pause)
      const saved = yield* checkpoint(first)
      const second = yield* open
      yield* second.click(WindRelay, relay => relay.resume({ runId: "practice", checkpoint: saved }))
      yield* second.tick(10)
      expect(yield* checkpoint(second)).toBe(saved)
      yield* second.press(0, Keys.Confirm)
      yield* second.tick()
      expect((yield* race(second))!.ticks).toBeGreaterThan((yield* race(first))!.ticks)
    })))
})
