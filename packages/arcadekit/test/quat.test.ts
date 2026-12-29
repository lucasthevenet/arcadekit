/** How a rotation is aimed, turned at an even rate and read: the rest of `Quat` in `arcadekit/math`. */
import { Effect, Option } from "effect"
import { describe, expect, it } from "@effect/vitest"
import * as Three from "three"
import { Input, Node, Node3D } from "arcadekit"
import { Quat, Scalar, Vec3 } from "arcadekit/math"
import { does, everywhere, through } from "./everywhere.ts"

const { PI } = Math, { unitX, unitY, unitZ } = Vec3
let seed = 20261229
const random = (from: number, to: number) => from + (to - from) * ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 2 ** 32)
const way = () => Vec3.normalize(Vec3.make(random(-1, 1), random(-1, 1), random(-1, 1)))
const turned = () => Quat.make(random(-1, 1), random(-1, 1), random(-1, 1), random(-1, 1))
const ahead = Vec3.make(0, 0, -1), back = (v: Vec3.Vec3) => Vec3.scale(v, -1)
const looks = (q: Quat.Quat) => Quat.rotate(q, ahead), top = (q: Quat.Quat) => Quat.rotate(q, unitY)
const aim = (...given: Parameters<typeof Quat.lookRotation>) => Option.getOrThrow(Quat.lookRotation(...given))
const near = (a: number, b: number, by = 1e-12) => expect(Math.abs(a - b), `${a} is not ${b}`).toBeLessThan(by)
const same = (a: Vec3.Vec3, b: Vec3.Vec3, by = 1e-12) => near(Vec3.distance(a, b), 0, by)
const alike = (a: Quat.Quat, b: Quat.Quat, by = 1e-12) => near(Quat.angleBetween(a, b), 0, by)
/** From far away to so near that only the last bits differ. */
const gaps = [1, 0.1, 1e-3, 1e-5, 1e-7, 1e-9, 1e-12, 1e-14, 1e-15, 1e-16, 0]

describe("lookRotation", () => {
  it("looks along the direction with its top up, as Three.js does", () => {
    for (let i = 0; i < 5000; i++) {
      const to = way(), up = i % 2 ? unitY : way(), q = aim(Vec3.scale(to, random(0.1, 900)), up)
      same(looks(q), to)
      const [x, y, z] = Vec3.toTuple(back(to))
      const other = new Three.Matrix4().lookAt(new Three.Vector3(x, y, z), new Three.Vector3(), new Three.Vector3(...Vec3.toTuple(up)))
      const { x: a, y: b, z: c, w: d } = new Three.Quaternion().setFromRotationMatrix(other)
      // Next to its up, the matrix loses digits.
      if (Vec3.length(Vec3.cross(to, up)) > 1e-3) alike(q, Quat.make(-0 + a, b, c, d), 1e-9)
      expect(q.w).toBeGreaterThanOrEqual(0)
    }
  })

  it("keeps the direction however near it is to straight up, down, ahead or back", () => {
    for (const up of [unitY, unitX, unitZ, back(unitZ), way()]) for (const main of [up, back(up), ahead, unitZ]) for (const gap of gaps) {
      const to = Vec3.normalize(Vec3.add(main, Vec3.scale(way(), gap))), q = aim(to, up)
      same(looks(q), to, 1e-13)
      const side = Quat.rotate(q, unitX)
      if (Vec3.length(Vec3.cross(to, up)) > 1e-5) near(Vec3.dot(side, up), 0, 1e-9)
    }
  })

  it("has x at its right when it looks straight up or down, and is upright when it looks back", () => {
    for (const to of [unitY, back(unitY)]) same(Quat.rotate(aim(to), unitX), unitX)
    same(looks(aim(unitY)), unitY)
    same(top(aim(unitZ)), unitY)
    same(top(aim(ahead, back(unitY))), back(unitY))
    expect(aim(ahead)).toEqual(Quat.identity)
  })

  it("is level to the world when it looks along its own up", () => {
    for (const up of [unitX, unitZ, Vec3.make(1, 1, 0), Vec3.make(-2, 1, 5), Vec3.zero]) for (const to of [up, back(up)]) {
      if (up === Vec3.zero) expect(aim(unitX, up)).toEqual(aim(unitX))
      else expect(aim(to, up)).toEqual(aim(to))
    }
  })

  it("has none for a direction of 0, and takes a direction of any length", () => {
    expect(Quat.lookRotation(Vec3.zero)).toEqual(Option.none())
    for (const n of [5e-324, 1e-200, 1e200, Number.MAX_VALUE]) same(looks(aim(Vec3.make(n, 0, 0), Vec3.make(0, n, 0))), unitX)
  })
})

describe("fromTo", () => {
  it("takes one direction to the other by the shortest turn, however near or opposite they are", () => {
    for (let i = 0; i < 3000; i++) for (const gap of [gaps[i % gaps.length]!]) {
      const a = way(), b = i % 3 === 0 ? way() : Vec3.normalize(Vec3.add(Vec3.scale(a, i % 3 === 1 ? 1 : -1), Vec3.scale(way(), gap)))
      const q = Quat.fromTo(Vec3.scale(a, random(0.1, 9)), b)
      same(Quat.rotate(q, a), b, 1e-13)
      near(Quat.angleBetween(Quat.identity, q), 2 * Scalar.atan2(Vec3.distance(a, b), Vec3.length(Vec3.add(a, b))), 1e-13)
    }
  })

  it("turns half a circle around what is nearest to up", () => {
    same(Quat.rotate(Quat.fromTo(unitX, back(unitX)), unitY), unitY)
    same(Quat.rotate(Quat.fromTo(unitY, back(unitY)), unitX), unitX)
    for (let i = 0; i < 2000; i++) {
      const a = i % 2 ? way() : Vec3.normalize(Vec3.make(random(-1, 1) * 10 ** -(i % 17), 1, 0)), q = Quat.fromTo(a, back(a))
      same(Quat.rotate(q, a), back(a), 1e-13)
      near(Quat.angleBetween(Quat.identity, q), PI)
      const highestTop = 1 - 2 * a.y * a.y
      near(top(q).y, highestTop)
    }
  })

  it("does not turn from or to a direction of 0", () => {
    expect([Quat.fromTo(Vec3.zero, unitX), Quat.fromTo(unitX, Vec3.zero), Quat.fromTo(unitX, unitX)]).toEqual([Quat.identity, Quat.identity, Quat.identity])
    alike(Quat.fromTo(unitY)(unitX), Quat.fromTo(unitX, unitY))
  })
})

describe("angleBetween", () => {
  it("is the angle of the shortest turn, down to the smallest", () => {
    for (let i = 0; i < 5000; i++) {
      const q = turned(), axis = way(), angle = i % 2 ? random(0, PI) : 10 ** -random(0, 15)
      near(Quat.angleBetween(q, Quat.multiply(Quat.fromAxisAngle(axis, angle), q)), angle, 1e-14)
    }
    near(Quat.angleBetween(Quat.identity, Quat.fromAxisAngle(unitX, 1.5 * PI)), PI / 2)
  })

  it("is exactly 0 for the same rotation, with either sign and at any length, and never more than π", () => {
    for (let i = 0; i < 5000; i++) {
      const { x, y, z, w } = turned(), q = { x, y, z, w }
      expect([Quat.angleBetween(q, q), Quat.angleBetween(q, { x: -x, y: -y, z: -z, w: -w }), Quat.angleBetween(q, { x: 2 * x, y: 2 * y, z: 2 * z, w: 2 * w })]).toEqual([0, 0, 0])
      expect(Quat.angleBetween(q, Quat.multiply(Quat.fromAxisAngle(way(), PI), q))).toBeLessThanOrEqual(PI)
    }
  })
})

describe("rotateTowards", () => {
  it("turns just as far as asked around one axis, and stops on the target", () => {
    for (let i = 0; i < 5000; i++) {
      const a = turned(), b = turned(), by = random(0, 3), far = Quat.angleBetween(a, b), next = Quat.rotateTowards(a, b, by)
      near(Quat.angleBetween(a, next), Math.min(by, far))
      near(Quat.angleBetween(next, b), Math.max(0, far - by))
    }
  })

  it("takes as many ticks as the angle says, not one more or less", () => {
    const wrong: number[] = []
    for (let n = 1; n < 2400; n += 1 + Math.floor(n / 10)) for (const angle of [0.02, 0.3, 2, 3.1]) {
      const from = turned(), to = Quat.multiply(Quat.fromAxisAngle(way(), angle), from)
      let q = from
      for (let i = 1; i < n; i++) q = Quat.rotateTowards(q, to, angle / n)
      if (Quat.angleBetween(q, to) < angle / n / 2 || Quat.angleBetween(Quat.rotateTowards(q, to, angle / n), to) > 1e-15) wrong.push(angle)
    }
    expect(wrong).toEqual([])
  })

  it("is not a tick late in the smallest steps", () => {
    const wrong: string[] = []
    for (const hz of [30, 60, 144, 240]) for (const angle of [1e-6, 1e-4, 1e-2, 3.1]) for (const n of [1, 7, 60, 600, 2400]) {
      const from = Quat.fromAxisAngle(Vec3.make(1, 2, hz), 0.7), to = Quat.multiply(Quat.fromAxisAngle(Vec3.make(3, hz, 1), angle), from)
      let q = from, ticks = 0
      for (let next = q; ticks < n + 3 && (next = Quat.rotateTowards(q, to, angle / n)) !== q; ticks++) q = next
      if (ticks !== n) wrong.push(`${ticks} for ${n} ticks of ${angle / n}`)
    }
    expect(wrong).toEqual([])
  })

  it("goes the short way, keeps its sign and leaves half a turn", () => {
    const to = Quat.fromAxisAngle(unitY, Scalar.radians(350)), q = Quat.rotateTowards(Quat.identity, to, Scalar.radians(4))
    near(Scalar.degrees(Quat.toEuler(q).yaw), -4)
    expect(Quat.rotateTowards(Quat.identity, to, Infinity).w).toBeGreaterThan(0)
    for (let i = 0; i < 1000; i++) {
      const from = turned(), half = Quat.multiply(Quat.fromAxisAngle(way(), PI), from)
      let q = from
      for (let i = 0; i < 40; i++) q = Quat.rotateTowards(q, half, PI / 40)
      near(Quat.angleBetween(q, half), 0, 1e-13)
    }
  })

  it("gives back the same object when it is there, or takes no step", () => {
    for (let i = 0; i < 2000; i++) {
      const q = turned(), { x, y, z, w } = turned(), to = i % 2 ? { x, y, z, w } : { x: -3 * x, y: -3 * y, z: -3 * z, w: -3 * w }
      const there = Quat.rotateTowards(q, to, Infinity)
      expect(Quat.rotateTowards(q, to, 0)).toBe(q)
      expect(Quat.rotateTowards(there, to, 0.1)).toBe(there)
    }
  })
})

describe("toEuler", () => {
  it("reads what fromEuler was told, all the way around", () => {
    for (let i = 0; i < 5000; i++) {
      const told = { yaw: random(-PI, PI), pitch: random(-PI / 2, PI / 2), roll: random(-PI, PI) }, read = Quat.toEuler(Quat.fromEuler(told))
      for (const angle of ["yaw", "pitch", "roll"] as const) near(Scalar.angleDelta(read[angle], told[angle]), 0, 1e-9)
      const q = turned(), { yaw, pitch, roll } = Quat.toEuler(q)
      const other = new Three.Euler().setFromQuaternion(new Three.Quaternion(q.x, q.y, q.z, q.w), "YXZ")
      near(Scalar.angleDelta(yaw, other.y), 0, 1e-6)
      near(pitch, other.x, 1e-6)
      near(Scalar.angleDelta(roll, other.z), 0, 1e-6)
    }
  })

  it("loses no digits however near to straight up or down it looks", () => {
    for (const pole of [PI / 2, -PI / 2]) for (const gap of gaps) for (let i = 0; i < 200; i++) {
      const q = Quat.fromEuler({ yaw: random(-PI, PI), pitch: pole - Math.sign(pole) * gap, roll: random(-PI, PI) }), read = Quat.toEuler(q)
      alike(Quat.fromEuler(read), q, 5e-12)
      near(read.pitch, pole - Math.sign(pole) * gap, 1e-14)
    }
  })

  it("gives the whole turn to yaw when it looks straight up or down", () => {
    for (const pitch of [PI / 2, -PI / 2]) {
      const { yaw, pitch: read, roll } = Quat.toEuler(Quat.fromEuler({ yaw: 0.7, pitch, roll: 0.2 }))
      near(yaw, 0.7 - Math.sign(pitch) * 0.2)
      expect([read, roll]).toEqual([pitch, 0])
    }
  })

  it("turns to the left, up and to the left side for more yaw, pitch and roll", () => {
    expect(looks(Quat.fromEuler({ yaw: 0.1 })).x).toBeLessThan(0)
    expect(looks(Quat.fromEuler({ pitch: 0.1 })).y).toBeGreaterThan(0)
    expect(top(Quat.fromEuler({ roll: 0.1 })).x).toBeLessThan(0)
    expect(Quat.fromEuler({})).toEqual(Quat.identity)
  })

  it("keeps the horizon level without roll", () => {
    near(Quat.rotate(Quat.fromEuler({ yaw: 2, pitch: 1 }), unitX).y, 0)
  })

  it("is in range, frozen and without a negative zero, and does not hear the sign of a rotation", () => {
    const all = [Quat.identity, ...[unitX, unitY, unitZ].flatMap(axis => [PI, PI / 2, -PI / 2].map(angle => Quat.fromAxisAngle(axis, angle))), ...Array.from({ length: 2000 }, turned)]
    for (const q of all) {
      const read = Quat.toEuler(q), { x, y, z, w } = q
      for (const n of [read.yaw, read.roll]) expect(n >= -PI && n < PI).toBe(true)
      expect(Math.abs(read.pitch)).toBeLessThanOrEqual(PI / 2)
      expect(JSON.parse(JSON.stringify(read))).toEqual(read)
      const other = Quat.toEuler({ x: -x, y: -y, z: -z, w: -w })
      for (const angle of ["yaw", "pitch", "roll"] as const) near(Scalar.angleDelta(read[angle], other[angle]), 0)
    }
    expect(Object.isFrozen(Quat.toEuler(Quat.identity))).toBe(true)
  })
})

it("they refuse what is no number, a rotation of 0 and a negative step", () => {
  const bad = (call: () => unknown) => expect(call).toThrow(RangeError), none = { x: 0, y: 0, z: 0, w: 0 }
  for (const n of [NaN, Infinity, -Infinity]) {
    const v = { x: n, y: 0, z: 0 }, q = { x: n, y: 0, z: 0, w: 1 }
    bad(() => Quat.lookRotation(v))
    bad(() => Quat.lookRotation(unitX, v))
    bad(() => Quat.lookRotation(Vec3.zero, v))
    bad(() => Quat.fromTo(v, unitX))
    bad(() => Quat.fromTo(Vec3.zero, v))
    bad(() => Quat.angleBetween(q, Quat.identity))
    bad(() => Quat.rotateTowards(Quat.identity, q, 0))
    bad(() => Quat.toEuler(q))
    bad(() => Quat.fromEuler({ yaw: n }))
  }
  for (const n of [NaN, -1]) bad(() => Quat.rotateTowards(Quat.identity, Quat.identity, n))
  bad(() => Quat.rotateTowards(none, Quat.identity, 0))
  bad(() => Quat.angleBetween(Quat.identity, none))
  bad(() => Quat.toEuler(none))
})

describe("in a game", () => {
  const Pad = Input.actions("Pad", { Go: Input.button() })
  /** A missile that turns to where its target is, flies on, and gets there. */
  class Missile extends Node.Service<Missile>()("Missile", {
    make: Effect.gen(function*() {
      const place = yield* Node3D.place({ x: 0, y: 0, z: 0 }), target = yield* Node.state(Vec3.make(3, 1, 3))
      yield* Node.connect(Input.pressed(Pad.Go), () => target.update(({ x, y, z }) => Vec3.make(-x, y + 1, z)))
      yield* Node.process(Effect.gen(function*() {
        const dt = yield* Node.delta, to = yield* target.get
        yield* place.update(({ x, y, z, rotation }) => {
          const at = Vec3.make(x, y, z), far = Vec3.distance(at, to)
          const turn = Quat.rotateTowards(rotation, Option.getOrElse(Quat.lookRotation(Vec3.subtract(to, at)), () => rotation), Scalar.radians(270) * dt)
          const on = far < 0.5 ? Vec3.moveTowards(at, to, 4 * dt) : Vec3.add(at, Vec3.scale(looks(turn), 4 * dt))
          return { ...on, rotation: turn }
        })
      }))
      return { all: Effect.all([place.get, target.get]) }
    })
  }) {}
  const inputs = Array.from({ length: 240 }, (_, i) => i === 120 ? does(Pad.Go) : does())

  it("goes on the same from every checkpoint and after every rollback", () => {
    everywhere(Node.simulation(Missile, { input: [Pad], players: 1 }), inputs.slice(90, 150))
  })

  it("arrives, and stays as it is turned where there is no direction left", () => {
    const seen = through(Node.simulation(Missile, { input: [Pad], players: 1 }), Missile, inputs, missile => missile.all)
    const [at, target] = seen[119]!
    expect({ x: at.x, y: at.y, z: at.z }).toEqual(target)
    expect(at.rotation).toEqual(seen[110]![0].rotation)
    expect(at.rotation).not.toEqual(Quat.identity)
  })
})
