import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Player } from "arcadekit"
import { Property, Story } from "arcadekit/testing"
import { Duelist } from "../src/fight/controls.ts"
import { Duel, DuelLogic, Hands } from "../src/fight/duel.ts"
import {
  arena, entrance, mark, maxCombo, maxImpacts, maxWounds, phaseTicks, type DuelProps
} from "../src/fight/model.ts"
import { gaits } from "../src/fight/moves.ts"

const left = Player.Id.make("0")
const right = Player.Id.make("1")
const props: DuelProps = { looks: [0, 1], cpu: [null, null], training: false, quick: true }
const open = Story.simulate(DuelLogic, { props, roster: [left, right], seed: 7 })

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

it.effect("walks both fighters on before the first round", () => Effect.gen(function*() {
  const story = yield* Story.simulate(DuelLogic, { props: { ...props, quick: false }, roster: [left, right], seed: 7 })
  expect(story.model(Duel)!.fighters.map(f => f.x)).toEqual([-mark - entrance.distance, mark + entrance.distance])
  story.hold(left, Duelist.Move, -1)
  story.tick(phaseTicks.enter)
  expect(story.model(Duel)).toMatchObject({
    phase: "ready", fighters: [{ x: -mark, action: "idle" }, { x: mark, action: "idle" }]
  })
}))

it.effect("carries on exactly from a saved state", () => Effect.gen(function*() {
  const story = yield* Story.simulate(DuelLogic, { props: { ...props, cpu: [2, 1] }, roster: [left, right], seed: 3 })
  story.tick(500)
  const saved = story.checkpoint()
  story.tick(300)
  const once = story.model(Duel)
  story.restore(saved)
  story.tick(300)
  expect(story.model(Duel)).toEqual(once)
}), 30_000)

// Buttons are drawn afresh for every tick, which is wilder than any player.
for (const cpu of [[null, null], [null, 2]] as const) {
  it.effect(`stays sound under any hands ${cpu[1] === null ? "" : "against the CPU"}`, () =>
    Property.check(DuelLogic, {
      props: { ...props, cpu }, roster: ["0", "1"], scenes: [Hands], seed: "duel", runs: 14,
      minTicks: phaseTicks.ready + 100, maxTicks: 460, checkpointEvery: 40,
      invariant(now, before) {
        const duel = now.model(Duel)!
        const last = before.model(Duel)!
        if (duel.impacts.length > maxImpacts) throw new Error("Too many impacts are kept")
        const apart = Math.abs(duel.fighters[0].x - duel.fighters[1].x)
        if (apart > arena.apart + 1e-9) throw new Error("They lost sight of each other")
        duel.fighters.forEach((f, seat) => {
          const was = last.fighters[seat]!
          const same = f.turn === was.turn
          if (same && f.action !== was.action) throw new Error(`${was.action} became ${f.action} unnoticed`)
          if (Math.abs(f.x - was.x) > 0.3) throw new Error(`Seat ${seat} jumped ${f.x - was.x} m`)
          if (f.wounds.length > maxWounds) throw new Error("Too many wounds")
          // An Art that began in time may add its own seven hits.
          if (f.combo > maxCombo + 7) throw new Error(`A combo of ${f.combo}`)
          const frozen = duel.freeze > 0 && last.freeze > duel.freeze
          if (frozen && f.frame !== was.frame) throw new Error("Moved during hitstop")
        })
      }
    }), 60_000)
}
