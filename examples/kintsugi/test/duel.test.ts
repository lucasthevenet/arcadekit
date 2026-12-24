import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Player } from "arcadekit"
import { Story } from "arcadekit/testing"
import { Duelist } from "../src/fight/controls.ts"
import { Duel, DuelLogic } from "../src/fight/duel.ts"
import { phaseTicks } from "../src/fight/model.ts"
import { gaits } from "../src/fight/moves.ts"

const left = Player.Id.make("0")
const right = Player.Id.make("1")
const open = Story.simulate(DuelLogic, {
  props: { looks: [0, 1], cpu: [null, null], training: false, quick: true }, roster: [left, right], seed: 7
})

it.effect("moves each fighter with its own player's stick, on the tick it was pushed", () => Effect.gen(function*() {
  const story = yield* open
  story.tick(phaseTicks.ready)
  const [a, b] = story.model(Duel)!.fighters
  story.hold(left, Duelist.Move, 1)
  story.hold(right, Duelist.Move, 1)
  story.tick()
  const [c, d] = story.model(Duel)!.fighters
  expect(c.x - a.x).toBeCloseTo(gaits[0].walk)
  expect(d.x - b.x).toBeCloseTo(gaits[1].back)
}))
