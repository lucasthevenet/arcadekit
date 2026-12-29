/** What goes after a target: `damp`, `smoothDamp` and `spring` of `arcadekit/math`, alone and in a node. */
import { Effect } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Node } from "arcadekit"
import { Quat, Scalar, Vec2, Vec3 } from "arcadekit/math"
import { optics3D } from "../src/internal/page/camera3d.js"
import { does, everywhere, through } from "./everywhere.ts"
import { expected, found } from "./follow.browser.ts"

const rest: Scalar.Motion = { value: 0, velocity: 0 }, still: Quat.Motion = { value: Quat.identity, velocity: Vec3.zero }
const hit = { frequency: 2, damping: 0.5 }, frame = 1 / 60
const run = <A>(start: A, seconds: number, hz: number, step: (state: A, i: number, dt: number) => A) => {
  let state = start
  for (let i = 0; i < Math.round(seconds * hz); i++) state = step(state, i, 1 / hz)
  return state
}
const spread = (all: readonly number[]) => Math.max(...all) - Math.min(...all)
let seed = 20261228
const random = (from: number, to: number) => from + (to - from) * ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 2 ** 32)
const anywhere = () => Vec3.make(random(-9, 9), random(-9, 9), random(-9, 9))
const turned = () => Quat.fromEuler({ yaw: random(-9, 9), pitch: random(-9, 9), roll: random(-9, 9) })

/** The equation itself in small steps, with a target that goes evenly from `was` to `to`. */
function solved({ value: x, velocity: v }: Scalar.Motion, was: number, to: number, { frequency, damping }: Scalar.Spring, dt: number) {
  const n = 4000, h = dt / n, omega = 2 * Math.PI * frequency
  const pull = (t: number, x: number, v: number) => omega * omega * (was + (to - was) * t / dt - x) - 2 * damping * omega * v
  for (let i = 0; i < n; i++) {
    const t = i * h, a1 = pull(t, x, v), v2 = v + h / 2 * a1, a2 = pull(t + h / 2, x + h / 2 * v, v2)
    const v3 = v + h / 2 * a2, a3 = pull(t + h / 2, x + h / 2 * v2, v3), v4 = v + h * a3, a4 = pull(t + h, x + h * v3, v4)
    x += h / 6 * (v + 2 * v2 + 2 * v3 + v4)
    v += h / 6 * (a1 + 2 * a2 + 2 * a3 + a4)
  }
  return { value: x, velocity: v }
}

describe("the way to a target", () => {
  it("is the same for a target that jumps, whatever a step is", () => {
    const rates = [1, 30, 60, 144, 240]
    expect(spread(rates.map(hz => run(0, 1, hz, (x, _, dt) => Scalar.damp(x, 100, 0.2, dt))))).toBeLessThan(1e-12)
    expect(spread(rates.map(hz => run(rest, 1, hz, (s, _, dt) => Scalar.smoothDamp(s, 100, 0.2, dt)).value))).toBeLessThan(1e-12)
    // A button that goes on and off every half second.
    const to = (i: number, dt: number) => Math.floor((i * dt + 1e-9) * 2) % 2 ? 0 : 100
    expect(spread([30, 60, 120, 240].map(hz => run(rest, 1.1, hz, (s, i, dt) => Scalar.spring(s, to(i, dt), hit, dt)).value))).toBeLessThan(1e-12)
  })

  it("is the same for a target that moves, when it hears where that was", () => {
    const rates = [30, 60, 144, 240], to = (i: number, dt: number) => 100 * i * dt
    const damped = rates.map(hz => run(0, 4, hz, (x, i, dt) => Scalar.damp(x, to(i + 1, dt), 0.2, dt, to(i, dt))))
    const smooth = rates.map(hz => run(rest, 4, hz, (s, i, dt) => Scalar.smoothDamp(s, to(i + 1, dt), 0.2, dt, to(i, dt))).value)
    // At 100 per second it stays 20 behind, which is what a time of 0.2 seconds says.
    for (const at of [...damped, ...smooth]) expect(400 - at).toBeCloseTo(20, 6)
    expect(spread(rates.map(hz => run(rest, 1, hz, (s, i, dt) => Scalar.spring(s, to(i + 1, dt), hit, dt, to(i, dt))).value))).toBeLessThan(1e-11)
    // A slow target is not taken for one that stands still.
    const slow = run(rest, 5, 60, (s, i, dt) => Scalar.smoothDamp(s, 1e-13 * to(i + 1, dt), 0.2, dt, 1e-13 * to(i, dt)))
    expect((5e-11 - slow.value) / 2e-12).toBeCloseTo(1, 3)
  })

  it("is that of the equation of a spring, for a target that stands still and one that moves", () => {
    for (let i = 0; i < 400; i++) {
      const start = { value: random(-50, 50), velocity: random(-200, 200) }, was = random(-50, 50), to = i % 2 ? was + random(-10, 10) : was
      const spring = { frequency: random(0.2, 4), damping: i % 5 === 0 ? 1 + random(-1e-4, 1e-4) : random(0, 3) }, dt = random(0.002, 0.3)
      const got = Scalar.spring(start, to, spring, dt, i % 2 ? was : undefined), want = solved(start, was, to, spring, dt)
      expect(Math.abs(got.value - want.value)).toBeLessThan(1e-9)
      expect(Math.abs(got.velocity - want.velocity)).toBeLessThan(1e-8)
    }
  })

  it("is the same in one step as in two, for every kind of value", () => {
    let worst = 0
    for (let i = 0; i < 5000; i++) {
      const dt = random(0, 0.2), a = dt * random(0, 1), b = dt - a, spring = { frequency: random(0.2, 4), damping: random(0, 3) }
      const s = { value: random(-90, 90), velocity: random(-90, 90) }, to = random(-90, 90), angle = { value: random(-90, 90), velocity: 0 }
      const v = { value: anywhere(), velocity: anywhere() }, far = anywhere(), q = { value: turned(), velocity: Vec3.zero }, turn = turned()
      const flat = (v: Vec3.Vec3) => Vec2.make(v.x, v.y), p = { value: flat(v.value), velocity: flat(v.velocity) }
      const [oneQ, twoQ] = [Quat.smoothDamp(q, turn, 0.2, dt), Quat.smoothDamp(Quat.smoothDamp(q, turn, 0.2, a), turn, 0.2, b)]
      worst = Math.max(worst,
        Math.abs(Scalar.spring(s, to, spring, dt).value - Scalar.spring(Scalar.spring(s, to, spring, a), to, spring, b).value),
        Math.abs(Scalar.smoothDampAngle(angle, to, 0.2, dt).value - Scalar.smoothDampAngle(Scalar.smoothDampAngle(angle, to, 0.2, a), to, 0.2, b).value),
        Vec2.distance(Vec2.spring(p, flat(far), spring, dt).value, Vec2.spring(Vec2.spring(p, flat(far), spring, a), flat(far), spring, b).value),
        Vec3.distance(Vec3.spring(v, far, spring, dt).value, Vec3.spring(Vec3.spring(v, far, spring, a), far, spring, b).value),
        ...Quat.toTuple(oneQ.value).map((n, i) => Math.abs(n - Quat.toTuple(twoQ.value)[i]!)))
    }
    expect(worst).toBeLessThan(1e-11)
  })

  it("does not pass a target that stands still, without a swing", () => {
    for (let i = 0; i < 5000; i++) {
      const to = random(-90, 90), time = random(0, 1), dt = random(0, 1)
      for (const at of [Scalar.damp(0, to, time, dt), Scalar.smoothDamp(rest, to, time, dt).value]) expect((to - at) * to).toBeGreaterThanOrEqual(0)
    }
  })

  it("has the same bits in every engine", () => expect(found()).toEqual(expected))
})

describe("an angle and a rotation", () => {
  it("go the short way, and an angle is not wrapped", () => {
    const start = Scalar.radians(1070), end = run({ value: start, velocity: 0 }, 5, 60, (s, _, dt) => Scalar.smoothDampAngle(s, Scalar.radians(10), 0.2, dt))
    expect(Scalar.degrees(end.value)).toBeCloseTo(1090, 9)
    expect(Scalar.degrees(run(Scalar.radians(350), 5, 60, (x, _, dt) => Scalar.dampAngle(x, Scalar.radians(10), 0.2, dt)))).toBeCloseTo(370, 9)
    expect(Scalar.degrees(run({ value: start, velocity: 0 }, 9, 60, (s, _, dt) => Scalar.springAngle(s, Scalar.radians(10), hit, dt)).value)).toBeCloseTo(1090, 9)
  })

  it("take a target that came past the far side for one that was put there", () => {
    // It went from 170 to 190 degrees and the value is at 0, so its short way changed sides.
    const was = Scalar.radians(170), to = Scalar.radians(190), turned = (angle: number) => Quat.fromAxisAngle(Vec3.unitY, angle)
    expect(Scalar.dampAngle(0, to, 0.2, frame, was)).toBe(Scalar.dampAngle(0, to, 0.2, frame))
    expect(Quat.damp(Quat.identity, turned(to), 0.2, frame, turned(was))).toEqual(Quat.damp(Quat.identity, turned(to), 0.2, frame))
  })

  it("keep the sign of a rotation, and make a target as long as 1", () => {
    const to = Quat.fromAxisAngle(Vec3.make(1, 2, 3), 1.2), other = { x: -to.x, y: -to.y, z: -to.z, w: -to.w }
    for (const time of [0, 0.2]) {
      expect(Quat.damp(Quat.identity, other, time, 0.1)).toEqual(Quat.damp(Quat.identity, to, time, 0.1))
      expect(Quat.smoothDamp(still, other, time, 0.1)).toEqual(Quat.smoothDamp(still, to, time, 0.1))
    }
    expect(Quat.damp(Quat.identity, { x: 0, y: 0, z: 0, w: 5 }, 0, 0.1)).toEqual(Quat.identity)
  })
})

describe("a follower", () => {
  it("comes to rest as the same object, at any size", () => {
    for (const from of [0, 100, -7]) for (const to of [0, 1e-3, 1, 100, 12345.678, -1e6, 3e9, 1e15]) for (const damping of [0.25, 1, 3]) {
      let state: Scalar.Motion = { value: from, velocity: 0 }, count = 0, last: Scalar.Motion | undefined
      while (state !== last && count++ < 5000) state = Scalar.spring(last = state, to, { frequency: 2, damping }, frame)
      expect(state, `${from} to ${to} with ${damping}`).toBe(last)
      // Beside a large number it may stop a few of its last digits short.
      if (Math.abs(to) <= 100) expect(state).toEqual({ value: to, velocity: 0 })
      else expect(Math.abs(state.value / to - 1)).toBeLessThan(1e-14)
    }
    const far = Vec2.make(30, -4), turn = Quat.fromEuler({ yaw: 1, pitch: 2, roll: -1 }), high = Vec3.make(1, 2, 3)
    const v = run<Vec2.Motion>({ value: Vec2.zero, velocity: Vec2.zero }, 30, 60, (s, _, dt) => Vec2.spring(s, far, hit, dt))
    const u = run<Vec3.Motion>({ value: Vec3.zero, velocity: Vec3.zero }, 30, 60, (s, _, dt) => Vec3.spring(s, high, hit, dt))
    const q = run(still, 30, 60, (s, _, dt) => Quat.spring(s, turn, hit, dt)), x = run(100, 30, 60, (x, _, dt) => Scalar.damp(x, 0, 0.15, dt))
    expect([v.value, u.value, x]).toEqual([far, high, 0])
    expect(Vec2.spring(v, far, hit, frame)).toBe(v)
    expect(Vec3.spring(u, high, hit, frame)).toBe(u)
    expect(Quat.spring(q, turn, hit, frame)).toBe(q)
  })

  it("does not take a small gap for none, and swings on without damping", () => {
    expect(Scalar.damp(0, 1e-9, 0.2, frame) / (1e-9 * (1 - Math.exp(-frame / 0.2)))).toBeCloseTo(1, 9)
    expect(Scalar.smoothDamp(rest, 1e-9, 0.2, frame).value).toBeLessThan(1e-10)
    const end = run<Scalar.Motion>({ value: 10, velocity: 0 }, 60, 60, (s, _, dt) => Scalar.spring(s, 0, { frequency: 2, damping: 0 }, dt))
    expect(end.value ** 2 + (end.velocity / (4 * Math.PI)) ** 2).toBeCloseTo(100, 9)
  })

  it("is there at once with a time of 0, and stays where it is with a step of 0", () => {
    expect(Scalar.damp(3, 100, 0, frame)).toBe(100)
    expect(Scalar.smoothDamp(rest, 100, 0, frame)).toEqual({ value: 100, velocity: 0 })
    expect(Scalar.smoothDamp(rest, 100, 0, 0.5, 90)).toEqual({ value: 100, velocity: 20 })
    const state = { value: 3, velocity: 4 }
    expect(Scalar.damp(3, 100, 0.2, 0)).toBe(3)
    expect(Scalar.spring(state, 100, hit, 0)).toBe(state)
  })

  it("ends at its target for extreme times, and never at NaN", () => {
    for (const end of [
      Scalar.smoothDamp(rest, 100, 1e-200, 1), Scalar.smoothDamp(rest, 100, 1e-320, 1), Scalar.smoothDamp(rest, 100, 0.2, 1e300),
      Scalar.spring(rest, 100, { frequency: 5, damping: 2 }, 1000), Scalar.spring(rest, 100, { frequency: 1e200, damping: 0.5 }, 1)
    ]) expect(end).toEqual({ value: 100, velocity: 0 })
    expect([Scalar.damp(0, 100, 1e-300, 1e300), Scalar.damp(0, 100, 1e300, 1e-300)]).toEqual([100, 0])
    const stuck = Scalar.spring(rest, 100, { frequency: 2, damping: 1e200 }, 1)
    expect(Math.abs(stuck.value)).toBeLessThan(1e-9)
    expect(Number.isFinite(stuck.velocity)).toBe(true)
  })

  it("is frozen, and has no negative zero", () => {
    expect(Object.isFrozen(Scalar.spring(rest, 1, hit, frame))).toBe(true)
    expect(Object.isFrozen(Quat.smoothDamp(still, Quat.fromAxisAngle(Vec3.unitY, 1), 0.1, frame).value)).toBe(true)
    expect(Object.is(Scalar.damp(-1, 0, 0, frame), 0)).toBe(true)
  })

  it("refuses what is no number, also when no time goes by", () => {
    for (const [time, dt] of [[0.2, 0], [0, 0.1], [0.2, 0.1]] as const) {
      for (const bad of [NaN, Infinity]) {
        expect(() => Scalar.damp(bad, 1, time, dt)).toThrow(RangeError)
        expect(() => Scalar.damp(0, bad, time, dt)).toThrow(RangeError)
        expect(() => Scalar.damp(0, 1, time, dt, bad)).toThrow(RangeError)
        expect(() => Scalar.smoothDamp({ value: 0, velocity: bad }, 1, time, dt)).toThrow(RangeError)
        expect(() => Vec3.damp(Vec3.zero, { x: 0, y: bad, z: 0 }, time, dt)).toThrow(RangeError)
        expect(() => Vec3.smoothDamp({ value: Vec3.zero, velocity: { x: 1, y: bad, z: 0 } }, Vec3.zero, time, dt)).toThrow(RangeError)
        expect(() => Quat.smoothDamp({ value: Quat.identity, velocity: { x: 1, y: bad, z: 0 } }, Quat.identity, time, dt)).toThrow(RangeError)
      }
      expect(() => Quat.damp({ x: 0, y: 0, z: 0, w: 0 }, Quat.identity, time, dt)).toThrow(RangeError)
    }
    for (const [time, dt] of [[-1, 0.1], [NaN, 0.1], [Infinity, 0.1], [0.1, -1], [0.1, NaN], [0.1, Infinity]] as const) {
      expect(() => Scalar.damp(0, 1, time, dt)).toThrow(RangeError)
    }
    for (const spring of [{ frequency: 0, damping: 1 }, { frequency: 1, damping: -1 }, { frequency: NaN, damping: 1 }]) {
      expect(() => Scalar.spring(rest, 1, spring, 0.1)).toThrow(RangeError)
    }
  })
})

it("exp is that of the platform but for its last bits, and has the same ends", () => {
  for (let i = 0; i < 20_000; i++) {
    const x = random(-700, 700)
    expect(Math.abs(Scalar.exp(x) / Math.exp(x) - 1)).toBeLessThan(5e-16)
  }
  expect([Scalar.exp(0), Scalar.exp(-0), Scalar.exp(1e-300), Scalar.exp(-746), Scalar.exp(-745)]).toEqual([1, 1, 1, 0, 5e-324])
  for (const bad of [710, NaN, Infinity, -Infinity]) expect(() => Scalar.exp(bad)).toThrow(RangeError)
})

describe("in a game", () => {
  const Pad = Input.actions("Pad", { Gas: Input.button(), Steer: Input.axis() })
  const car = (scale: number) => class Car extends Node.Service<Car>()("Car", {
    make: Effect.gen(function*() {
      yield* Node.timeScale(scale)
      const x = yield* Node.state(0), lean = yield* Node.state(rest), aim = yield* Node.state(still), tail = yield* Node.state(0)
      yield* Node.process(Effect.gen(function*() {
        const { Gas, Steer } = yield* Input.read(Pad), dt = yield* Node.delta, was = yield* x.get, now = was + (Gas ? 300 : 0) * dt
        yield* x.set(now)
        yield* tail.update(at => Scalar.damp(at, now, 0.2, dt, was))
        yield* lean.update(lean => Scalar.spring(lean, Steer, hit, dt))
        yield* aim.update(aim => Quat.smoothDamp(aim, Quat.fromAxisAngle(Vec3.unitY, Steer), 0.2, dt))
      }))
      return { all: Effect.all([lean.get, aim.get, tail.get]) }
    })
  }) {}
  const drives = (steer: number, gas: boolean) =>
    ({ ...does(), frames: { 0: { ...Input.neutral, actions: { [Pad.Steer.id]: steer, [Pad.Gas.id]: { held: gas, pressed: false } } } } })

  it("goes on the same from every checkpoint and after every rollback", () => {
    const Car = car(0.5), inputs = Array.from({ length: 60 }, (_, i) => drives(i % 30 < 12 ? 1 : 0, i % 20 < 9))
    everywhere(Node.simulation(Car, { input: [Pad], players: 1 }), inputs)
  })

  it("is as far after the same time, at any rate and in slow motion", () => {
    const ends = ([[60, 1], [30, 1], [120, 1], [60, 0.5], [60, 0.25]] as const).map(([rate, scale]) => {
      const Car = car(scale)
      return through(Node.simulation(Car, { input: [Pad], players: 1, rate }), Car, Array.from({ length: rate / scale }, () => drives(1, true)), car => car.all).at(-1)!
    })
    for (const [lean, aim, tail] of ends) {
      expect(lean.value).toBeCloseTo(ends[0]![0].value, 10)
      expect(aim.value.y).toBeCloseTo(ends[0]![1].value.y, 10)
      expect(tail).toBeCloseTo(ends[0]![2], 9)
    }
  })
})

it("a camera in space stays behind an even turn by its smoothing", () => {
  const pose = (angle: number) => ({ x: 10 * angle, y: 0, z: 0, rotation: Quat.fromAxisAngle(Vec3.unitY, angle) })
  const turned = [30, 60, 144].map(hz => run(optics3D.begin(pose(0), {}, {} as never), 3, hz, (state, i, dt) =>
    optics3D.step(state, pose(2 * (i + 1) * dt), { smoothing: "200 millis" }, {} as never, dt)).at)
  for (const { x, rotation } of turned) {
    // It turns by 2 radians per second, so 200 milliseconds are 0.4 radians.
    expect(60 - x).toBeCloseTo(4, 4)
    const { y, w } = Quat.multiply(pose(6).rotation, Quat.inverse(rotation))
    expect(2 * Math.atan2(Math.abs(y), Math.abs(w))).toBeCloseTo(0.4, 5)
  }
})
