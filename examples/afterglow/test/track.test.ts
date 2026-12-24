import { describe, expect, it } from "vitest"
import { Vec3 } from "arcadekit/math"
import { courses, frameAt, gap, lift, sample, trackOf } from "../src/track/index.ts"

const ids = Object.values(courses).map(({ id }) => id)

describe.each(ids)("the road of %s", id => {
  const track = trackOf(id)

  it("closes on itself in even steps", () => {
    track.frames.forEach(({ position }, i) => {
      const next = track.frames[(i + 1) % track.frames.length]!
      expect(Vec3.distance(position, next.position)).toBeGreaterThan(track.step * 0.97)
      expect(Vec3.distance(position, next.position)).toBeLessThan(track.step * 1.01)
    })
  })

  it("has square axes everywhere, between samples too", () => {
    for (let distance = -500; distance < track.length + 500; distance += 7.3) {
      const { forward, right, up } = frameAt(track, distance)
      for (const axis of [forward, right, up]) expect(Vec3.length(axis)).toBeCloseTo(1, 9)
      expect(Vec3.dot(forward, right)).toBeCloseTo(0, 9)
      expect(Vec3.dot(forward, up)).toBeCloseTo(0, 9)
      expect(Vec3.dot(right, up)).toBeCloseTo(0, 9)
    }
  })

  it("turns no sharper than a craft can follow and never folds over itself", () => {
    track.bend.forEach((bend, i) => expect(Math.abs(bend) * track.half[i]!).toBeLessThan(0.25))
  })

  it("keeps the racing line between the rails", () => {
    track.line.forEach((offset, i) => expect(Math.abs(offset)).toBeLessThan(track.half[i]! - 4))
  })

  it("leaves room for the craft on another part of the road", () => {
    const near = 60
    for (let i = 0; i < track.frames.length; i += 3) {
      for (let j = i + near; j < track.frames.length + i - near && j < track.frames.length; j += 3) {
        expect(Vec3.distance(track.frames[i]!.position, track.frames[j]!.position)).toBeGreaterThan(24)
      }
    }
  })

  it("reads a distance the same on every lap", () => {
    expect(sample(track, track.bend, 1234.5)).toBeCloseTo(sample(track, track.bend, 1234.5 + track.length * 2), 9)
    expect(gap(track, track.length - 10, track.length * 2 + 15)).toBeCloseTo(25, 6)
    expect(Vec3.distance(lift(frameAt(track, 100), 5), frameAt(track, 100).position)).toBeCloseTo(5, 9)
  })
})
