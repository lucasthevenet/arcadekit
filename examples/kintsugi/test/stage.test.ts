import { describe, expect, it } from "@effect/vitest"
import { maxHealth, phaseTicks, type DuelState, type Phase } from "../src/fight/model.ts"
import { begin } from "../src/fight/rules.ts"
import {
  boltAngle, daylight, fills, flash, lanterns, lightningAt, propBoxes, setting, strike, tension
} from "../src/view/stage.ts"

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

  it("strikes at once, flickers and dies away", () => {
    expect(flash(-0.01)).toBe(0)
    expect(flash(0.001)).toBeGreaterThan(0.6)
    expect(flash(0.18)).toBeLessThan(flash(0.2))
    expect(flash(0.7)).toBeLessThan(0.05)
    expect(flash(5)).toBe(0)
  })

  it("has lightning once in every interval, and only in the storm", () => {
    for (let slot = 0; slot < 20; slot++) {
      const times = Array.from({ length: 300 }, (_, i) => (slot + i / 300) * strike)
      expect(loudest(times.map(lightningAt))).toBeGreaterThan(0.3)
      expect(new Set(times.map(boltAngle)).size).toBe(1)
    }
    for (const t of seconds) {
      expect(setting(at(1), t).mood.lightning).toBe(0)
      expect(setting(at(2), t).mood.lightning).toBe(0)
    }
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
