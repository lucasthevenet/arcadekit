/** Which second of a device is heard, from what a browser says of it. */
import { describe, expect, it } from "vitest"
import { Ear } from "../src/internal/audio/ear.js"

/** Ask 60 times a second, and get how far off each answer is, in ms. `lost` is how much the device has lost by then. */
const listening = (ear: Ear, frames: number, from: number, lost: (frame: number) => number, stamp = true) =>
  Array.from({ length: frames }, (_, i) => {
    const now = from + i / 60, heard = now + 5 - lost(i)
    // What it has taken goes up in steps of 10 ms, and the speaker is 30 ms behind the end of a step.
    ear.listen({ now, taken: heard + 0.03 + (now % 0.01), stamp: stamp ? { heard: heard - 0.02, at: now - 0.02 } : undefined, latency: 0.03 })
    return (ear.at(now)! - now - 5) * 1000
  })

describe("the ear of a device", () => {
  it("is not moved by a stamp that is wrong", () => {
    expect(Math.max(...listening(new Ear(), 60, 10, i => i % 10 === 5 ? 0.012 : 0).map(Math.abs))).toBeLessThan(1e-6)
  })

  it("follows a device that lost samples within five frames", () => {
    const ear = new Ear()
    listening(ear, 60, 10, () => 0)
    const after = listening(ear, 20, 11, () => 0.01)
    expect([after[2], after[4], after[19]]).toEqual([0, -10, -10].map(it => expect.closeTo(it, 6)))
  })

  it("goes by the lowest of what was taken in a browser without stamps", () => {
    const answers = listening(new Ear(), 60, 10, () => 0, false).slice(9)
    expect(Math.min(...answers)).toBeGreaterThanOrEqual(-1e-6)
    expect(Math.max(...answers)).toBeLessThan(2)
  })

  it("does not take a stamp of before a pause, or one that says nothing yet", () => {
    for (const stamp of [{ heard: 4.96, at: 15 }, { heard: 0, at: 0 }]) {
      const ear = new Ear()
      ear.listen({ now: 20, taken: 5, stamp, latency: 0.032 })
      expect(ear.at(20)).toBeCloseTo(4.968, 9)
    }
  })

  it("knows nothing before it has listened, and after it forgot", () => {
    const ear = new Ear()
    expect(ear.at(1)).toBeUndefined()
    listening(ear, 9, 10, () => 0)
    ear.forget()
    expect([ear.at(11), ear.due(10)]).toEqual([undefined, true])
  })
})
