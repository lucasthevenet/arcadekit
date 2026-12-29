/** Fingerprints of the arithmetic of what moves a value. Node and the browser both have to find the same ones. */
import { Quat, Scalar, Vec2, Vec3 } from "arcadekit/math"
import { Tween } from "arcadekit/timeline"

/** FNV-1a over the bytes of every number. */
export function print() {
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
/** 50,000 ticks of `accelerate`, `moveTowards` and `clampLength`, with ice, dashes and a stick at every tilt. */
function accelerate() {
  const all = print()
  const crisp: Scalar.Handling = { speed: 6, accelerate: 0.2, brake: 0.13, turn: 0.07 }
  const skid: Scalar.Handling = { speed: 9, accelerate: 0.1, brake: 0.3, turn: 0.5 }
  let n = 0, m = 0, a = 0, v = Vec2.zero, w = Vec3.zero, at = Vec3.zero
  for (let i = 0; i < 50_000; i++) {
    const dt = 1 / 60 * (0.2 + i % 240 / 300), grip = i % 700 < 350 ? 1 : 0.13, k = Math.floor(i / 7), angle = k * 2.4
    const steer = Vec2.scale(Vec2.fromAngle(angle), k % 5 / 3), how = i % 2000 < 1000 ? crisp : skid
    // A dash now and then, so that it is also too fast.
    if (i % 90 === 0) v = Vec2.scale(Vec2.fromAngle(angle / 3), 20), w = Vec3.make(v.x, v.y, -7)
    n = Scalar.accelerate(n, steer.x, how, dt, grip)
    m = Scalar.moveTowards(m, k % 11, 0.037)
    a = Scalar.moveTowardsAngle(a, angle, 0.21)
    v = Vec2.accelerate(v, steer, how, dt, grip)
    w = Vec3.accelerate(w, Vec3.make(steer.x, Scalar.sin(angle / 2), steer.y), skid, dt, grip)
    at = Vec3.moveTowards(at, w, 0.4)
    const cut = Vec2.clampLength(v, 3.3), cut3 = Vec3.clampLength(w, 2.1)
    all.add(n, m, a, v.x, v.y, w.x, w.y, w.z, at.x, at.y, at.z, cut.x, cut.y, cut3.x, cut3.y, cut3.z)
  }
  return all.text
}
/** Every tick of every length from 1 to 120 ticks. */
function eased(ease: Tween.Ease) {
  const all = print(), at = Tween.curve(ease)
  for (let ticks = 1; ticks <= 120; ticks++) for (let i = 0; i <= ticks; i++) all.add(at(i / ticks))
  return all.text
}
const curves = () => ({
  ...Object.fromEntries(Object.keys(Tween.curves).map(name => [name, eased(name as keyof typeof Tween.curves)])),
  bezier: eased([0.25, 0.1, 0.25, 1])
})
/** Every engine has to find these. Another number means other bits, which would part an old replay from a new one. */
export const expected = {
  exp: "0655d80d", follow: "1457080b", accelerate: "e066f2d9",
  curves: {
    linear: "b3242099", inQuad: "7b40d7fb", outQuad: "cec2ef13", inOutQuad: "6a5997d9", inCubic: "16d1563a", outCubic: "21a0d20e",
    inOutCubic: "8852f267", smooth: "e603d639", hold: "2ae19645", bezier: "a7a25e68",
    inSine: "76fcf246", outSine: "88a94e8b", inOutSine: "41a55127", inExpo: "b2308c5f", outExpo: "62542666", inOutExpo: "f67c8e31",
    inBack: "84c81bd2", outBack: "ad69a60f", inOutBack: "f23861b6", inElastic: "966ba08b", outElastic: "92209d1f", inOutElastic: "e2f9775d",
    inBounce: "2f144b26", outBounce: "57c2a96c", inOutBounce: "7ca07adc"
  }
}
export const found = () => ({ exp: over(Scalar.exp), follow: follow(), accelerate: accelerate(), curves: curves() })
