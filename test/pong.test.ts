import { Effect } from "effect"
import { expect, it } from "@effect/vitest"
import { Player } from "arcadekit"
import { Story } from "arcadekit/testing"
import { Court, CourtLogic, Pad } from "../examples/pong/court.ts"

const you = Player.Id.make("0")

it.effect("one press reverses the paddle once, however long the key is held", () => Effect.gen(function*() {
  const story = yield* Story.simulate(CourtLogic, { roster: [you] })
  const left = () => story.model(Court)!.left
  story.tick(5)
  expect(left()).toBe(200)
  story.hold(you, Pad.Turn, true)
  story.tick(10)
  expect(left()).toBe(160)
  story.hold(you, Pad.Turn, false)
  story.tick()
  story.press(you, Pad.Turn)
  expect(left()).toBeGreaterThan(156)
}))
