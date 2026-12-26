import { Effect } from "effect"
import { expect, it } from "@effect/vitest"
import { Player } from "arcadekit"
import { Story } from "arcadekit/testing"
import { CourtGame, Pad } from "./fixtures/pong/court.ts"

const you = Player.Id.make("0")

it.effect("one press reverses the paddle once, however long the key is held", () => Effect.gen(function*() {
  const story = yield* Story.simulate(CourtGame, { roster: [you] })
  const y = () => story.read(court => court.you.y)
  story.tick(5)
  expect(y()).toBe(200)
  story.hold(you, Pad.Turn, true)
  story.tick(10)
  expect(y()).toBe(160)
  story.hold(you, Pad.Turn, false)
  story.tick()
  story.press(you, Pad.Turn)
  expect(y()).toBeGreaterThan(156)
}))
