import { describe, expect, it } from "@effect/vitest"
import { maxHealth, phaseTicks, type DuelState, type Phase } from "../src/fight/model.ts"
import { begin } from "../src/fight/rules.ts"
import { boltAngle, boltAt, glare, lightningAt, strike, strikes, thunderBetween } from "../src/game/storm.ts"
import { propBoxes } from "../src/render/props.ts"
import { daylight, fills, lanterns, setting, tension } from "../src/view/stage.ts"

const start = begin({ looks: [0, 1], cpu: [null, null], training: false, quick: true })
const at = (round: number, phase: Phase = "fight", phaseTick = 600): DuelState =>
  ({ ...start, round, phase, phaseTick })
const seconds = Array.from({ length: 400 }, (_, i) => i * 0.0731)
const loudest = (v: readonly number[]) => Math.max(...v)

describe("stage", () => {
  it("changes with the round and stays in the storm", () => {
    expect([1, 2, 3, 4, 9].map(round => setting(at(round), 5).mood.stage)).toEqual([0, 1, 2, 2, 2])
  })

  it("only names props that have a box, and never more than fit beside two fighters", () => {
    for (const round of [1, 2, 3]) {
      const { props } = setting(at(round), 3)
      expect(props.length).toBeLessThanOrEqual(4)
      for (const prop of props) expect(propBoxes[prop.kind]).toBeDefined()
    }
  })

  it("puts the flames of the paper lanterns right behind the lamps, where the shader looks for them", () => {
    for (const t of seconds) {
      const { lights } = setting(at(2), t)
      expect(lights).toHaveLength(fills + lanterns)
      // Low over the water, and outside the lane where the fighters walk.
      for (const light of lights.slice(fills)) {
        expect(light.at[1]).toBeGreaterThan(0.1)
        expect(light.at[1]).toBeLessThan(0.3)
        expect(light.at[2]).toBeLessThan(-0.6)
      }
    }
  })

  it("leaves room for the lights of the effects", () => {
    for (const round of [1, 2, 3]) {
      for (const t of seconds) expect(setting(at(round), t).lights.length).toBeLessThanOrEqual(8)
    }
  })

  it("strikes at once and only ever fades after that, so a strike is a single flash", () => {
    expect(glare(-0.01)).toBe(0)
    expect(glare(0)).toBe(1)
    for (let since = 0; since < 1.3; since += 1 / 240) expect(glare(since + 1 / 240)).toBeLessThanOrEqual(glare(since))
    expect(glare(0.7)).toBeLessThan(0.05)
  })

  it("has lightning once in every interval, and only in the storm", () => {
    const starts: number[] = []
    for (let slot = 0; slot < 20; slot++) {
      const times = Array.from({ length: 3000 }, (_, i) => (slot + i / 3000) * strike)
      expect(loudest(times.map(lightningAt))).toBeGreaterThan(0.5)
      expect(new Set(times.map(boltAt).map(boltAngle)).size).toBe(1)
      starts.push(times.find(t => lightningAt(t) > 0)!)
      expect(strikes(slot * strike, (slot + 1) * strike - 0.01)).toBe(true)
    }
    // The replay of a knockout shows a little less than 3.4 seconds over and over, and never two strikes of them.
    for (let i = 1; i < starts.length; i++) expect(starts[i]! - starts[i - 1]!).toBeGreaterThan(3.4)
    for (const tick of seconds.map(t => Math.round(t * 60))) {
      expect(setting({ ...at(1), tick }, 0).mood.lightning).toBe(0)
      expect(setting({ ...at(2), tick }, 0).mood.lightning).toBe(0)
    }
  })

  it("thunders once for every strike that is seen, and shows none to whoever turned flashes off", () => {
    let heard = 0
    let seen = 0
    for (let tick = 1; tick < strike * 60 * 10; tick++) {
      const duel = { ...at(3), tick }
      const power = thunderBetween(tick - 1, duel)
      if (power > 0) heard++
      seen = Math.max(seen, setting(duel, 0).mood.lightning)
      expect(setting(duel, 0, 0, { lightning: 0, struck: 0 }).mood.lightning).toBe(0)
      expect(thunderBetween(tick - 1, { ...at(2), tick })).toBe(0)
    }
    expect(heard).toBe(10)
    expect(seen).toBeGreaterThan(0.5)
  })

  it("sinks into the dark at the end of a knockout, just before the round changes the sky", () => {
    expect(daylight(at(1, "broken", 60))).toBe(1)
    expect(daylight(at(1, "broken", phaseTicks.broken - 1))).toBeLessThan(0.05)
    expect(daylight(at(2, "whole", 0))).toBeLessThan(0.05)
    expect(daylight(at(2, "whole", 120))).toBe(1)
    expect(daylight(at(2))).toBe(1)
  })

  it("darkens when a fighter is about to break", () => {
    const hurt = { ...start.fighters[0], health: maxHealth * 0.05 }
    const weak: DuelState = { ...at(1), fighters: [hurt, start.fighters[1]] }
    expect(tension(at(1))).toBe(0)
    expect(tension(weak)).toBeGreaterThan(0.5)
    expect(setting(weak, 4).mood.ambient[1]).toBeLessThan(setting(at(1), 4).mood.ambient[1])
    expect(setting(weak, 4).mood.sunColor[0]).toBeGreaterThan(setting(at(1), 4).mood.sunColor[0])
  })
})
