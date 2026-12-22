/** Wind Relay: menus around a session, a pause that stops its clock, and a save that brings it back. */
import { Effect, type Scope } from "effect"
import { describe, expect, it } from "vitest"
import { Story } from "arcadekit/testing"
import { Race } from "../examples/race/race.ts"
import { RelayScreen } from "../examples/relay/relay-canvas.ts"
import { Keys, Lobby, Pause, Results, Resume, WindRelay } from "../examples/relay/relay.ts"

const open = Story.run(RelayScreen, { actions: [Keys] })
const run = <A, E>(body: Effect.Effect<A, E, Scope.Scope>) => Effect.runPromise(Effect.scoped(body))

describe("Wind Relay", () => {
  it("goes from the lobby through a race to its result and back", () =>
    run(Effect.gen(function*() {
      const story = yield* open
      yield* story.press(0, Keys.confirm)
      expect(yield* story.model(Lobby)).toBeUndefined()
      yield* story.press(0, Keys.boost)
      expect((yield* story.model(Race))!.charges).toBe(1)
      for (let race = yield* story.model(Race); race; race = yield* story.model(Race)) yield* story.tick()
      expect(yield* story.model(WindRelay)).toEqual({ _tag: "Results", runId: "practice", ticks: 88 })
      // The race is gone, so its key does nothing and the result's does.
      yield* story.press(0, Keys.boost)
      expect(yield* story.view(Results)).toBeDefined()
      yield* story.press(0, Keys.confirm)
      expect(yield* story.model(WindRelay)).toEqual({ _tag: "Lobby" })
    })))

  it("stops the race's clock while paused and lets no key through the menu", () =>
    run(Effect.gen(function*() {
      const story = yield* open
      yield* story.press(0, Keys.confirm)
      yield* story.tick(5)
      yield* story.press(0, Keys.pause)
      const held = yield* story.model(Race)
      expect(yield* story.model(Pause)).toBeDefined()
      yield* story.press(0, Keys.boost)
      yield* story.press(0, Keys.pause)
      yield* story.tick(30)
      expect(yield* story.model(Race)).toEqual(held)
      yield* story.press(0, Keys.confirm)
      yield* story.tick(3)
      const after = (yield* story.model(Race))!
      expect(after.ticks).toBeGreaterThan(held!.ticks)
      // The press made while paused never reached the race, then or now.
      expect(after.charges).toBe(2)
    })))

  it("reopens a saved race paused, exactly where it was", () =>
    run(Effect.gen(function*() {
      const first = yield* open
      yield* first.press(0, Keys.confirm)
      yield* first.press(0, Keys.boost)
      yield* first.tick(4)
      yield* first.press(0, Keys.pause)
      const checkpoint = (yield* first.checkpoint(Race))!
      const second = yield* open
      yield* second.send(WindRelay, new Resume({ runId: "practice", checkpoint }))
      yield* second.tick(10)
      expect(yield* second.checkpoint(Race)).toBe(checkpoint)
      yield* second.press(0, Keys.confirm)
      yield* second.tick()
      expect((yield* second.model(Race))!.ticks).toBeGreaterThan((yield* first.model(Race))!.ticks)
    })))
})
