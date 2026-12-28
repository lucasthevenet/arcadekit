/** Fingerprints of the arithmetic of followers. Node and the browser both have to find the same ones. */
import { Quat, Scalar, Vec2, Vec3 } from "arcadekit/math"

/** FNV-1a over the bytes of every number. */
function print() {
  const bits = new DataView(new ArrayBuffer(8))
  let hash = 0x811c9dc5
  return {
    add(...all: number[]) {
      for (const n of all) {
        bits.setFloat64(0, n)
        for (let i = 0; i < 8; i++) hash = Math.imul(hash ^ bits.getUint8(i), 0x01000193)
      }
    },
    get text() { return (hash >>> 0).toString(16).padStart(8, "0") }
  }
}
const over = (fn: (x: number) => number) => {
  const all = print()
  for (let i = 1; i <= 500_000; i++) all.add(fn(-i * 0.00008))
  return all.text
}
/** 50,000 ticks of every function and kind of value, with jumps, `was`, and a time scale that changes `dt`. */
function follow() {
  const all = print(), spring = { frequency: 2.5, damping: 0.3 }, slow = { frequency: 1, damping: 2.5 }
  let n = 0, a = 0, s: Scalar.Motion = { value: 0, velocity: 0 }, sa = s, creep = s, at = { x: 0, y: 0 }, v: Vec3.Motion = { value: Vec3.zero, velocity: Vec3.zero }
  let q: Quat.Motion = { value: Quat.identity, velocity: Vec3.zero }, dq = Quat.identity, to = Quat.identity
  for (let i = 1; i <= 50_000; i++) {
    const dt = (1 / 60) * (0.2 + 0.8 * (i % 240) / 240), angle = Math.floor(i / 50) * 2.4, jump = i % 300 < 150 ? 40 : -7
    if (i % 50 === 0) to = Quat.fromEuler(Vec3.make(angle, angle / 3, -angle / 7))
    n = Scalar.damp(n, i % 200, 0.2, dt, i % 200 ? i % 200 - 1 : undefined)
    a = Scalar.dampAngle(a, angle, 0.2, dt)
    s = Scalar.spring(s, jump, spring, dt)
    sa = Scalar.springAngle(sa, angle, spring, dt)
    creep = Scalar.spring(creep, jump, slow, dt)
    at = Vec2.damp(at, { x: i, y: jump }, 0.3, dt, { x: i - 1, y: jump })
    v = Vec3.smoothDamp(v, { x: i % 100, y: angle, z: -i % 70 }, 0.3, dt)
    q = Quat.spring(q, to, spring, dt)
    dq = Quat.damp(dq, to, 0.2, dt)
    all.add(n, a, s.value, s.velocity, sa.value, creep.value, at.x, at.y, v.value.x, v.velocity.y, v.value.z, q.value.x, q.value.w, q.velocity.y, dq.z)
  }
  return all.text
}
/** Every engine has to find these. Another number means other bits, which would part an old replay from a new one. */
export const expected = { exp: "0655d80d", follow: "1457080b" }
export const found = () => ({ exp: over(Scalar.exp), follow: follow() })
