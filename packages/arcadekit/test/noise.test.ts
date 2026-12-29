/** Smooth random numbers: `Noise.simplex` and `Noise.value` of `arcadekit/math`, alone and in a game. */
import { Effect, Random } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Node } from "arcadekit"
import { Noise, Vec3 } from "arcadekit/math"
import { Story } from "arcadekit/testing"
import { everywhere, quiet } from "./everywhere.ts"
import { expected, found } from "./noise.browser.ts"

const both = [["simplex", Noise.simplex], ["value", Noise.value]] as const
/** Both kinds in one, two and three dimensions. Each takes three coordinates and uses the first `n`. */
const kinds = both.flatMap(([kind, noise]) => {
  type At = (seed: number, pattern: Noise.Pattern, x: number, y: number, z: number) => number
  const line: At = (seed, pattern, x) => noise(seed, pattern, x), plane: At = (seed, pattern, x, y) => noise(seed, pattern, x, y), space: At = noise
  return [line, plane, space].map((at, i) => ({ name: `${kind} ${i + 1}D`, n: i + 1, at }))
})
let drawn = 20261229
const random = (from: number, to: number) => from + (to - from) * ((drawn = Math.imul(drawn, 1664525) + 1013904223 >>> 0) / 2 ** 32)
const anywhere = () => [random(-1e4, 1e4), random(-1e4, 1e4), random(-1e4, 1e4)] as const
const unit: Noise.Pattern = { size: 1 }
/** 0 for two rows of numbers that have nothing to do with each other, and 1 for the same. */
function alike(a: readonly number[], b: readonly number[]) {
  let xy = 0, xx = 0, yy = 0
  for (const [i, x] of a.entries()) xy += x * b[i]!, xx += x * x, yy += b[i]! * b[i]!
  return Math.abs(xy / Math.sqrt(xx * yy))
}

describe("noise", () => {
  it("is from -1 to 1, and about a quarter of it is above 0.4, with one octave and with five", () => {
    for (const { name, at } of kinds) for (const octaves of [1, 5]) {
      const all = Array.from({ length: 50_000 }, (_, seed) => at(seed, { size: 40, octaves }, ...anywhere())), what = `${name}, octaves: ${octaves}`
      expect(all.every(v => v >= -1 && v <= 1), what).toBe(true)
      for (const share of [all.filter(v => v > 0.4).length / 50_000, all.filter(v => v < -0.4).length / 50_000]) {
        expect(share, what).toBeGreaterThan(0.2)
        expect(share, what).toBeLessThan(0.28)
      }
    }
    // So far out a number has no fraction left.
    for (const { at } of kinds) expect(Math.abs(at(1, { size: 1, octaves: 16 }, 1e300, -1e300, 1e300))).toBeLessThanOrEqual(1)
  })

  it("has one hilltop a size from the next, for both kinds and in every dimension", () => {
    for (const { name, n, at } of kinds) {
      const size = [20, 16, 10][n - 1]!, wide = [200_000, 700, 110][n - 1]!
      const place = (i: number) => [i % wide, Math.floor(i / wide) % wide, Math.floor(i / wide ** 2)] as const
      const heights = Float64Array.from({ length: wide ** n }, (_, i) => at(5, { size }, ...place(i)))
      const steps = (used: boolean) => used ? [-1, 0, 1] : [0]
      const beside = steps(true).flatMap(x => steps(n > 1).flatMap(y => steps(n > 2).map(z => x + wide * y + wide ** 2 * z))).filter(by => by !== 0)
      const inside = (i: number) => place(i).slice(0, n).every(at => at > 0 && at < wide - 1)
      const tops = heights.filter((height, i) => inside(i) && beside.every(by => heights[i + by]! < height)).length
      // The edge of the line, the square or the cube that each top has to itself.
      const apart = ((wide - 2) ** n / tops) ** (1 / n) / size
      expect(Math.abs(apart - 1), `${name}: ${apart} sizes`).toBeLessThan(0.03)
    }
  })

  it("is as high at 0, where games begin, as anywhere, and is not 0 at whole places", () => {
    for (const { name, at } of kinds) {
      let there = 0, elsewhere = 0
      for (let seed = 0; seed < 50_000; seed++) there += at(seed, unit, 0, 0, 0) ** 2, elsewhere += at(seed, unit, ...anywhere()) ** 2
      expect(Math.abs(Math.sqrt(there / 50_000) - Math.sqrt(elsewhere / 50_000)), name).toBeLessThan(0.01)
      for (const size of [1, 2, 3, 24]) for (let i = 0; i < 1000; i++) if (at(5, { size }, i, i % 7, i % 11) === 0) expect(i, name).toBe("not 0")
    }
  })

  it("has no step and no crease, also where the number of a cell passes 2^31", () => {
    /** The most that it bends within `by`, for each `by`². Beside a step or a crease this has no limit. */
    const bend = (at: (t: number) => number, by: number, count: number) => {
      let most = 0, a = at(0), b = at(by)
      for (let i = 2; i < count; i++) {
        const c = at(i * by)
        most = Math.max(most, Math.abs(a - 2 * b + c))
        a = b, b = c
      }
      return most / by ** 2
    }
    // How many cells go by in one size along the way (1, 1, 1).
    const cells = [0.91 / 13 * (5 + 17 * 0.3660254037844386), 0.77 * Math.sqrt(3), 0.795 * 2, 3, Math.sqrt(5), Math.cbrt(7)]
    for (const [k, { name, n, at }] of kinds.entries()) {
      for (let seed = 0; seed < 20; seed++) {
        const from = anywhere(), way = Vec3.normalize(Vec3.make(random(-1, 1), n > 1 ? random(-1, 1) : 0, n > 2 ? random(-1, 1) : 0))
        const along = (t: number) => at(seed, unit, from[0] + way.x * t, from[1] + way.y * t, from[2] + way.z * t)
        expect(bend(along, 1e-3, 10_000), name).toBeLessThan(200)
      }
      for (const cell of [-(2 ** 32), -(2 ** 31), 0, 2 ** 31, 2 ** 32]) {
        const from = cell / cells[k]! - 3, along = (t: number) => at(3, unit, from + t, from + t, from + t)
        expect(bend(along, 0.01, 600), `${name} at cell ${cell}`).toBeLessThan(600)
      }
    }
  })

  it("goes up and down on no beat", () => {
    for (const seed of [1, 2]) {
      const zeros: number[] = []
      for (let x = 0; x < 400; x += 0.01) if (Noise.simplex(seed, unit, x) < 0 !== Noise.simplex(seed, unit, x + 0.01) < 0) zeros.push(x)
      let beat = 0
      for (let often = 0.5; often < 4; often += 0.0005) {
        let c = 0, s = 0
        for (const x of zeros) c += Math.cos(2 * Math.PI * x * often), s += Math.sin(2 * Math.PI * x * often)
        beat = Math.max(beat, Math.hypot(c, s) / zeros.length)
      }
      // A metronome has 1.
      expect(beat).toBeLessThan(0.5)
    }
  })

  it("is another one for every seed, kind and number of dimensions", () => {
    for (const [name, noise] of both) {
      const field = (seed: number) => Array.from({ length: 3600 }, (_, i) => noise(seed, unit, i % 60 * 1.3, Math.floor(i / 60) * 1.3))
      for (let seed = -10; seed < 10; seed++) {
        const one = field(seed)
        for (const other of [seed + 1, seed + 2, seed + 2 ** 22, seed + 2 ** 32, -seed - 1000]) {
          expect(alike(one, field(other)), `${name}: ${seed} and ${other}`).toBeLessThan(0.1)
        }
      }
    }
    const near = kinds.map(({ at }) => Array.from({ length: 10_000 }, (_, seed) => at(seed, unit, 0.03, 0.02, 0)))
    for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) {
      expect(alike(near[i]!, near[j]!), `${kinds[i]!.name} and ${kinds[j]!.name}`).toBeLessThan(0.1)
    }
  })

  it("has the same bits in every engine", () => expect(found()).toEqual(expected))

  it("refuses what is no place, no seed and no pattern, and takes -0 for 0", () => {
    for (const [, noise] of both) {
      const bad = (...all: readonly unknown[]) => expect(() => Reflect.apply(noise, undefined, all), String(all)).toThrow(RangeError)
      for (const n of [NaN, Infinity, -Infinity, undefined]) {
        bad(1, unit, n)
        bad(1, unit, 0, n)
        bad(1, unit, 0, 0, n)
      }
      bad(1, unit)
      bad(1, unit, 0, 0, 0, 0)
      bad(1, { size: 1e-300 }, 1e300)
      for (const seed of [0.5, 2 ** 53, NaN, Infinity]) bad(seed, unit, 0)
      for (const size of [0, -1, NaN, Infinity, undefined]) bad(1, { size }, 0)
      for (const octaves of [0, 1.5, 17, NaN]) bad(1, { size: 1, octaves }, 0)
    }
    for (const { at } of kinds) {
      expect(at(3, unit, -0, -0, -0)).toBe(at(3, unit, 0, 0, 0))
      expect(at(-0, unit, 0.3, 0, 0)).toBe(at(0, unit, 0.3, 0, 0))
    }
  })
})

describe("in a game", () => {
  const hills: Noise.Pattern = { size: 200, octaves: 5 }
  class Planet extends Node.Service<Planet>()("Planet", {
    make: Effect.gen(function*() {
      const seed = yield* Node.state(yield* Random.nextInt), x = yield* Node.state(0), up = yield* Node.state(0)
      yield* Node.process(Effect.gen(function*() {
        // It flies to the next planet now and then.
        if ((yield* Node.tick) % 25 === 0) yield* seed.update(seed => seed + 1)
        yield* x.set((yield* x.get) + 8 * (yield* Node.delta))
        yield* up.set(20 + 20 * Noise.simplex(yield* seed.get, hills, yield* x.get, 0))
      }))
      return { all: Effect.all([seed.get, x.get, up.get]) }
    })
  }) {}
  const game = Node.simulation(Planet)

  it("goes on the same from every checkpoint and after every rollback", () => everywhere(game, quiet(60)))

  it.effect("has the ground of another match after it loads the checkpoint of that", () => Effect.gen(function*() {
    const one = yield* Story.simulate(game, { seed: 7 }), other = yield* Story.simulate(game, { seed: 8 })
    one.tick(120)
    other.tick(30)
    expect(other.read(planet => planet.all)).not.toEqual(one.read(planet => planet.all))
    other.restore(one.checkpoint())
    one.tick(300)
    other.tick(300)
    expect(other.checkpoint()).toBe(one.checkpoint())
  }))

  it.effect("has as many worlds as a match draws seeds", () => Effect.gen(function*() {
    class Atlas extends Node.Service<Atlas>()("Atlas", {
      make: Effect.map(Effect.replicateEffect(Random.nextInt, 3000), seeds => ({ seeds }))
    }) {}
    const { seeds } = (yield* Story.simulate(Node.simulation(Atlas))).read(atlas => Effect.succeed(atlas))
    expect(new Set(seeds.map(seed => Noise.simplex(seed, unit, 0.3, 0.7))).size).toBe(3000)
  }))
})
