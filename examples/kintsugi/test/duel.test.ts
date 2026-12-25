import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Input } from "arcadekit"
import { Property, Story } from "arcadekit/testing"
import { Duelist } from "../src/fight/controls.ts"
import { stick as pad, thumbs } from "../src/fight/thumbs.ts"
import { Duel, DuelLogic } from "../src/fight/duel.ts"
import {
  arena, entrance, mark, maxCombo, maxHealth, maxImpacts, maxWounds, phaseTicks, type DuelProps
} from "../src/fight/model.ts"
import { gaits } from "../src/fight/moves.ts"
import { enter, hall, players } from "./dojo.ts"

const [left, right] = players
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

it.effect("walks with the D-pad, and crouches, guards low and jumps with the stick", () =>
  Effect.gen(function*() {
    const { fighter, story } = hall(yield* enter())
    const doing = () => {
      story.tick(4)
      return fighter(0).action
    }
    story.hold(left, Duelist.Right, true)
    expect(doing()).toBe("walk")
    expect(fighter(0).vx).toBeGreaterThan(0)
    story.hold(left, Duelist.Right, false)
    story.hold(left, Duelist.Lean, 1)
    expect(doing()).toBe("crouch")
    // The stick pulled down and back guards low, all with one thumb.
    story.hold(left, Duelist.Move, -1)
    story.hold(right, Duelist.Left, true)
    story.tick(50)
    story.hold(right, Duelist.Left, false)
    story.hold(right, Duelist.Down, true)
    story.press(right, Duelist.Light)
    expect(doing()).toBe("crouchBlock")
    story.tick(40)
    story.hold(left, Duelist.Lean, -1)
    expect(doing()).toBe("jump")
    expect(fighter(0).vx).toBeLessThan(0)
  }))

it("reads both directions in the corners of a stick, and nothing from a worn one", () => {
  const stick = (x: number, y: number) =>
    Input.sampler({ actions: [Duelist] }).sample([{ axes: [x, y], buttons: [] }]).actions
  expect(stick(0.7, 0.7)).toEqual({ [Duelist.Move.id]: 1, [Duelist.Lean.id]: 1 })
  expect(stick(-0.95, -0.2)).toEqual({ [Duelist.Move.id]: -1 })
  expect(stick(0.25, -0.3)).toEqual({})
})

it("plays the first seat with two thumbs, and ignores a mouse that rests on their places", () => {
  const [one, two] = [0, 1].map(seat => Input.sampler({ actions: [Duelist], seat })) as [Input.Sampler, Input.Sampler]
  const point = (event: Input.Pointer) => [one, two].forEach(seat => seat.pointer(event))
  const middle = ({ height, width, x, y }: Input.Zone) => ({ x: x + width / 2, y: y + height / 2 })
  const left = { ...middle(pad), x: pad.x + 0.01 }
  point({ type: "move", id: 1, device: "mouse", ...left, buttons: 0 })
  expect(one.sample().actions).toEqual({})
  // The left thumb slides from one side to the other while the right one hits every button.
  point({ type: "down", id: 2, device: "touch", ...left, buttons: 1 })
  expect(one.sample().actions).toEqual({ [Duelist.Move.id]: -1 })
  point({ type: "move", id: 2, device: "touch", ...left, x: pad.x + pad.width, buttons: 1 })
  for (const [name, zone] of Object.entries(thumbs)) {
    point({ type: "down", id: 3, device: "touch", ...middle(zone), buttons: 1 })
    expect(one.sample().actions)
      .toEqual({ [Duelist.Move.id]: 1, [Duelist[name as keyof typeof thumbs].id]: { held: true, pressed: true } })
    point({ type: "up", id: 3, device: "touch", ...middle(zone), buttons: 0 })
    one.sample()
  }
  expect(two.sample().actions).toEqual({})
})

it("gives the second player of a keyboard without a number pad every attack", () => {
  const hands = Input.sampler({ actions: [Duelist], seat: 1 })
  const keys = ["Comma", "Period", "Slash", "Semicolon", "Quote", "BracketLeft", "BracketRight"]
  for (const key of keys) hands.key(key, true)
  const { Art, Dash, Grab, Heavy, Light, Mend, Special } = Duelist
  expect(Object.keys(hands.sample().actions).sort())
    .toEqual([Art, Dash, Grab, Heavy, Light, Mend, Special].map(action => action.id))
})

it.effect("lets whoever plays against the CPU use the controls of both seats", () => Effect.gen(function*() {
  for (const cpu of [null, 0] as const) {
    const { fighter, story } = hall(yield* enter({ cpu: [null, cpu] }))
    const { x } = fighter(0)
    story.hold(right, Duelist.Move, -1)
    story.tick(3)
    if (cpu === null) expect(fighter(0).x).toBe(x)
    else expect(fighter(0).x).toBeLessThan(x)
    story.hold(right, Duelist.Move, 0)
    story.hold(left, Duelist.Move, 1)
    story.tick(6)
    expect(fighter(0).x).toBeGreaterThan(x)
  }
}))

it.effect("does not guard on both sides when left and right are held at once", () => Effect.gen(function*() {
  const { fighter, meet, state, story } = hall(yield* enter())
  meet()
  story.hold(left, Duelist.Move, -1)
  story.hold(left, Duelist.Right, true)
  story.tick()
  expect(fighter(0).action).toBe("idle")
  story.press(right, Duelist.Light)
  story.tick(8)
  expect(state().fighters[0].health).toBeLessThan(maxHealth)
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
      props: { ...props, cpu }, roster: ["0", "1"], scenes: [Duel], seed: "duel", runs: 14,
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
