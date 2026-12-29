/** What moves at an even rate or speeds up and brakes: `moveTowards`, `clampLength` and `accelerate` of `arcadekit/math`. */
import { Effect } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Node } from "arcadekit"
import { Scalar, Vec2, Vec3 } from "arcadekit/math"
import { does, everywhere, through } from "./everywhere.ts"

const run: Scalar.Handling = { speed: 6, accelerate: 0.2, brake: 0.1, turn: 0.08 }
let seed = 20261228
const random = (from: number, to: number) => from + (to - from) * ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 2 ** 32)
const handling = (): Scalar.Handling => ({ speed: random(1, 20), accelerate: random(0, 1), brake: random(0, 1), turn: random(0, 1) })
const flat = (far: number) => Vec2.scale(Vec2.fromAngle(random(-Math.PI, Math.PI)), far)
const deep = (far: number) => Vec3.scale(Vec3.normalize(Vec3.make(random(-1, 1), random(-1, 1), random(-1, 1))), far)
/** A stick at rest, all the way, or something between and beyond. */
const tilt = () => random(0, 1) < 0.2 ? 0 : random(0, 1) < 0.5 ? 1 : random(0, 1.5)
const near = (a: number, b: number) => expect(Math.abs(a - b), `${a} is not ${b}`).toBeLessThan(1e-12)

describe("accelerate", () => {
  it("takes as many ticks as a time says, not one more or less", () => {
    const wrong: string[] = []
    for (const hz of [30, 50, 60, 100, 144, 240]) for (let n = 1; n <= hz * 10; n += 1 + Math.floor(n / 20)) for (const speed of [1e-13, 4.5, 7.3, 110]) {
      const time = n / hz, how = { speed, accelerate: time, brake: time, turn: time }
      for (const [from, steer, to] of [[0, 1, speed], [speed, 0, 0], [-speed, 0, 0]] as const) {
        let v: number = from
        for (let i = 1; i < n; i++) v = Scalar.accelerate(v, steer, how, 1 / hz)
        if (v === to || Scalar.accelerate(v, steer, how, 1 / hz) !== to) wrong.push(`${n} ticks at ${hz}, speed ${speed}`)
      }
    }
    expect(wrong).toEqual([])
  })

  it("uses the time that fits what the velocity does", () => {
    const how: Scalar.Handling = { speed: 10, accelerate: 1, brake: 0.5, turn: 0.25 }
    near(Scalar.accelerate(0, 1, how, 0.1), 1)
    near(Scalar.accelerate(10, 0, how, 0.1), 8)
    near(Scalar.accelerate(-10, 1, how, 0.1), -6)
    // The stick is let go half way, and a dash ends.
    near(Scalar.accelerate(10, 0.5, how, 0.1), 8)
    near(Scalar.accelerate(30, 1, how, 0.1), 28)
    // It turns around within the step: 0.05 s to stand still, and 0.05 s of speeding up.
    near(Scalar.accelerate(-2, 1, how, 0.1), 0.5)
    near(Scalar.accelerate(0, 1, how, 0.1, 0.2), 0.2)
    const { x, y } = Vec2.accelerate(Vec2.make(10, 0), Vec2.unitY, how, 0.1)
    near(x, 6)
    near(y, 1)
  })

  it("turns in the shorter of the other two times when it is told none", () => {
    near(Scalar.accelerate(-10, 1, { speed: 10, accelerate: 1, brake: 0.5 }, 0.1), -8)
    near(Scalar.accelerate(-10, 1, { speed: 10, accelerate: 0.5, brake: Infinity }, 0.1), -8)
  })

  it("is the same in one step as in two, also when it is too fast", () => {
    let worst = 0
    for (let i = 0; i < 30_000; i++) {
      const how = handling(), dt = random(0, 0.3), a = dt * random(0, 1), b = dt - a, grip = random(0, 2), fast = how.speed * random(0, i % 2 ? 1 : 4)
      const p = Vec2.scale(flat(1), tilt()), v = flat(fast), q = Vec3.scale(deep(1), tilt()), w = deep(fast)
      worst = Math.max(worst,
        Math.abs(Scalar.accelerate(v.x, p.x, how, dt, grip) - Scalar.accelerate(Scalar.accelerate(v.x, p.x, how, a, grip), p.x, how, b, grip)) / how.speed,
        Vec2.distance(Vec2.accelerate(v, p, how, dt, grip), Vec2.accelerate(Vec2.accelerate(v, p, how, a, grip), p, how, b, grip)) / how.speed,
        Vec3.distance(Vec3.accelerate(w, q, how, dt, grip), Vec3.accelerate(Vec3.accelerate(w, q, how, a, grip), q, how, b, grip)) / how.speed)
    }
    expect(worst).toBeLessThan(1e-9)
  })

  it("is never faster than what it steers for, or than it was", () => {
    let top = 0, gained = 0
    for (const how of [run, { speed: 6, accelerate: 0.1, brake: 0.3, turn: 0.5 }]) for (const tilted of [1, 0.5]) {
      let v = Vec2.zero, steer = Vec2.unitX
      for (let i = 0; i < 20_000; i++) {
        if (i % (1 + Math.floor(random(0, 8))) === 0) steer = flat(tilted)
        v = Vec2.accelerate(v, steer, how, 1 / 60)
        top = Math.max(top, Vec2.length(v) / (6 * tilted))
      }
    }
    for (let i = 0; i < 40_000; i++) {
      const how = handling(), v = flat(how.speed * random(0, 4)), steer = flat(random(0, 1)), next = Vec2.accelerate(v, steer, how, random(0, 0.3))
      gained = Math.max(gained, (Vec2.length(next) - Math.max(Vec2.length(v), Vec2.length(steer) * how.speed)) / how.speed)
    }
    expect(top).toBeLessThan(1 + 1e-12)
    expect(gained).toBeLessThan(1e-12)
    // A diagonal of a keyboard is as long as 1.4, and counts as 1.
    near(Vec2.length(Vec2.accelerate(Vec2.zero, Vec2.one, run, 1)), 6)
  })

  it("is alike in every direction, and in space as in the plane", () => {
    for (let i = 0; i < 10_000; i++) {
      const v = flat(random(0, 9)), p = flat(random(0, 1)), angle = random(-3, 3), dt = random(0, 0.05), next = Vec2.accelerate(v, p, run, dt)
      expect(Vec2.distance(Vec2.rotate(next, angle), Vec2.accelerate(Vec2.rotate(v, angle), Vec2.rotate(p, angle), run, dt))).toBeLessThan(1e-9)
      expect(Math.abs(Vec2.accelerate(Vec2.make(v.x, 0), Vec2.make(p.x, 0), run, dt).x - Scalar.accelerate(v.x, p.x, run, dt))).toBeLessThan(1e-9)
      const { x, y, z } = Vec3.accelerate(Vec3.make(v.x, v.y, 0), Vec3.make(p.x, p.y, 0), run, dt)
      if (x !== next.x || y !== next.y || z !== 0) expect({ x, y, z }).toEqual({ ...next, z: 0 })
    }
  })

  it("gives back the same object when nothing changes", () => {
    const v = Vec2.make(3.3, 1.7), up = Vec3.make(1, 2, 3)
    expect(Vec2.accelerate(v, Vec2.unitX, run, 1 / 60, 0)).toBe(v)
    expect(Vec2.accelerate(v, Vec2.unitX, run, 0)).toBe(v)
    expect(Vec2.accelerate(v, Vec2.zero, { ...run, brake: Infinity }, 1)).toBe(v)
    expect(Vec2.accelerate(Vec2.zero, Vec2.zero, run, 1)).toBe(Vec2.zero)
    // At full speed, whatever way it goes.
    for (let i = 0; i < 2000; i++) {
      const way = flat(random(0, 1)), way3 = deep(1)
      let on = v, on3 = up
      for (let i = 0; i < 40; i++) on = Vec2.accelerate(on, way, run, 1 / 60), on3 = Vec3.accelerate(on3, way3, run, 1 / 60)
      expect(Vec2.accelerate(on, way, run, 1 / 60)).toBe(on)
      expect(Vec3.accelerate(on3, way3, run, 1 / 60)).toBe(on3)
    }
    expect(Object.isFrozen(Vec2.accelerate({ x: 1, y: 2 }, Vec2.unitX, run, 1 / 60))).toBe(true)
    expect(Object.is(Scalar.accelerate(-0, 0, run, 0), 0)).toBe(true)
  })

  it("takes extreme numbers, and never ends at NaN", () => {
    const times = [0, 1e-300, 0.1, 1e9, Infinity], wrong: unknown[] = []
    for (const accelerate of times) for (const brake of times) for (const turn of times) for (const v of [0, 1e-300, 5, 1e155, 1e300])
      for (const p of [0, 1e-300, 0.5, 1e200]) for (const dt of [0, 1e-9, 1 / 60, 1e200]) for (const grip of [0, 1e-9, 1, 1e200]) for (const angle of [0, 1, 3]) {
        const next = Vec2.accelerate(Vec2.scale(Vec2.fromAngle(angle), v), Vec2.make(p, 0), { speed: 6, accelerate, brake, turn }, dt, grip)
        if (!(Vec2.length(next) <= Math.max(6, v) * (1 + 1e-12))) wrong.push({ accelerate, brake, turn, v, p, dt, grip, angle })
      }
    expect(wrong).toEqual([])
    expect(Scalar.accelerate(5, 1, { speed: 1e-300, accelerate: 0, brake: 0 }, 1e-30)).toBe(1e-300)
  })
})

describe("moveTowards", () => {
  it("goes just as far as asked, and stops on the target", () => {
    for (let i = 0; i < 20_000; i++) {
      const from = random(-30, 30), to = random(-30, 30), by = random(0, 9), a = flat(20), b = flat(20), c = deep(20), d = deep(20)
      const left = (far: number) => Math.max(0, far - by)
      near(Math.abs(Scalar.moveTowards(from, to, by) - to), left(Math.abs(to - from)))
      near(Math.abs(Scalar.angleDelta(Scalar.moveTowardsAngle(from, to, by), to)), left(Math.abs(Scalar.angleDelta(from, to))))
      near(Vec2.distance(Vec2.moveTowards(a, b, by), b), left(Vec2.distance(a, b)))
      near(Vec3.distance(Vec3.moveTowards(c, d, by), d), left(Vec3.distance(c, d)))
    }
    for (let n = 1; n < 1500; n++) {
      let at = 0
      for (let i = 0; i < n; i++) at = Scalar.moveTowards(at, 7.3, 7.3 / n)
      expect(at).toBe(7.3)
    }
    expect([Scalar.moveTowards(3, 8, Infinity), Scalar.moveTowards(-1e308, 1e308, 1e308), Scalar.moveTowards(0, 1e-9, 0)]).toEqual([8, 0, 0])
  })

  it("turns the short way, and does not wrap", () => {
    expect(Scalar.degrees(Scalar.moveTowardsAngle(Scalar.radians(350), Scalar.radians(10), 9))).toBeCloseTo(370, 9)
    expect(Scalar.degrees(Scalar.moveTowardsAngle(Scalar.radians(350), Scalar.radians(10), Scalar.radians(5)))).toBeCloseTo(355, 9)
    expect(Scalar.moveTowardsAngle(1, 2, Infinity)).toBe(2)
  })

  it("gives back the same vector when it is there, or takes no step", () => {
    const v = Vec2.make(3.3, 1.7), up = Vec3.make(1, 2, 3)
    expect(Vec3.moveTowards(up, up, 1)).toBe(up)
    expect(Vec2.moveTowards(v, Vec2.make(3.3 + 1e-9, 1.7), 0)).toBe(v)
  })
})

it("clampLength is never too long, not even by a last bit", () => {
  for (let i = 0; i < 40_000; i++) {
    const v = flat(random(0, 100)), w = deep(random(0, 100)), max = random(0, 10), cut = Vec2.clampLength(v, max), cut3 = Vec3.clampLength(w, max)
    if (!(Vec2.length(cut) <= max && Vec3.length(cut3) <= max)) expect({ v, w, max }).toBe("short enough")
    expect(Vec2.clampLength(cut, max)).toBe(cut)
    if (Vec2.length(v) > max) near(Vec2.length(cut) / max, 1)
  }
  for (let k = 0; k <= 50; k++) expect(Vec2.length(Vec2.clampLength(Vec2.make(3, 4), k * 5e-324))).toBeLessThanOrEqual(k * 5e-324)
  expect(Vec2.clampLength(2)(Vec2.make(0, 9))).toEqual({ x: 0, y: 2 })
  expect(Vec3.clampLength(Vec3.make(3, 4, 0), 0)).toEqual(Vec3.zero)
})

it("they refuse what is no number and what is negative, also when no time goes by", () => {
  const bad = (call: () => unknown) => expect(call).toThrow(RangeError)
  for (const n of [NaN, Infinity, -Infinity]) for (const dt of [0, 1 / 60]) {
    bad(() => Scalar.accelerate(n, 0, run, dt))
    bad(() => Scalar.accelerate(0, n, run, dt))
    bad(() => Vec2.accelerate({ x: n, y: 0 }, Vec2.zero, run, dt))
    bad(() => Vec3.accelerate(Vec3.zero, { x: 0, y: 0, z: n }, run, dt))
    bad(() => Scalar.moveTowards(0, n, 0))
    bad(() => Vec2.moveTowards(Vec2.zero, { x: n, y: 0 }, 0))
  }
  for (const n of [NaN, -1]) {
    bad(() => Scalar.accelerate(0, 1, run, n))
    bad(() => Scalar.accelerate(0, 1, run, 1, n))
    for (const part of ["speed", "accelerate", "brake", "turn"]) bad(() => Scalar.accelerate(0, 1, { ...run, [part]: n }, 0))
    bad(() => Scalar.moveTowards(0, 1, n))
    bad(() => Scalar.moveTowardsAngle(0, 1, n))
    bad(() => Vec2.moveTowards(Vec2.zero, Vec2.unitX, n))
    bad(() => Vec2.clampLength(Vec2.unitX, n))
  }
  bad(() => Scalar.accelerate(0, 0, { ...run, speed: 0 }, 1))
})

describe("in a game", () => {
  const Pad = Input.actions("Pad", { Move: Input.vector() })
  const walker = (scale: number) => class Walker extends Node.Service<Walker>()("Walker", {
    make: Effect.gen(function*() {
      yield* Node.timeScale(scale)
      const velocity = yield* Node.state(Vec2.zero), facing = yield* Node.state(0)
      yield* Node.process(Effect.gen(function*() {
        const { Move } = yield* Input.read(Pad), dt = yield* Node.delta
        const next = Vec2.accelerate(yield* velocity.get, Move, run, dt, 0.3)
        yield* velocity.set(next)
        if (Vec2.length(next) > 0) yield* facing.update(angle => Scalar.moveTowardsAngle(angle, Vec2.angle(next), 9 * dt))
      }))
      return { all: Effect.all([velocity.get, facing.get]) }
    })
  }) {}
  const pushes = (x: number, y: number) => ({ ...does(), frames: { 0: { ...Input.neutral, actions: { [Pad.Move.x.id]: x, [Pad.Move.y.id]: y } } } })

  it("goes on the same from every checkpoint and after every rollback", () => {
    const inputs = Array.from({ length: 60 }, (_, i) => pushes(i % 30 < 12 ? 1 : 0, i % 20 < 9 ? 0 : -1))
    everywhere(Node.simulation(walker(0.5), { input: [Pad], players: 1 }), inputs)
  })

  it("is as fast after the same time, at any rate and in slow motion", () => {
    const ends = ([[60, 1], [30, 1], [120, 1], [60, 0.5], [60, 0.25]] as const).map(([rate, scale]) => {
      const Walker = walker(scale), ticks = rate / scale
      const inputs = Array.from({ length: ticks }, (_, i) => i < ticks / 2 ? pushes(1, 0) : pushes(0, 1))
      return through(Node.simulation(Walker, { input: [Pad], players: 1, rate }), Walker, inputs, walker => walker.all).at(-1)!
    })
    for (const [velocity] of ends) expect(Vec2.distance(velocity, ends[0]![0])).toBeLessThan(1e-9)
    expect(Vec2.length(ends[0]![0])).toBeGreaterThan(3)
  })
})
