import { clamp, dot, mix, place, sub, type Frame, type V3 } from "./math.ts"
import { partIndex, parts, type Boxes } from "./parts.ts"
import { bed } from "./skeleton.ts"
import { between, rotate, type Quat } from "./spin.ts"

/** Seconds per tick, and the small steps the solver takes in one. */
const tick = 1 / 60
const steps = 5
const h = tick / steps
/** The pieces are at rest long before this tick. */
export const settled = 300

/** Which piece holds which, and the ticks after which the joint lets go. The legs give way first, the mask last. */
const joints: readonly (readonly [child: string, parent: string, lasts: number])[] = [
  ["belly", "pelvis", 20], ["chest", "belly", 15], ["neck", "chest", 27], ["head", "neck", 31], ["crest", "head", 36],
  ["shoulderL", "chest", 13], ["shoulderR", "chest", 10], ["upperArmL", "chest", 17], ["upperArmR", "chest", 14],
  ["forearmL", "upperArmL", 22], ["forearmR", "upperArmR", 19], ["fistL", "forearmL", 25], ["fistR", "forearmR", 28],
  ["thighL", "pelvis", 12], ["thighR", "pelvis", 9], ["shinL", "thighL", 5], ["shinR", "thighR", 3],
  ["footL", "shinL", 9], ["footR", "shinR", 7],
  ["skirtF", "pelvis", 11], ["skirtB", "pelvis", 17], ["skirtSideL", "pelvis", 14], ["skirtSideR", "pelvis", 8]
]

interface Blow {
  /** Along x, away from whoever struck. */
  readonly toward: 1 | -1
  /** Metres per second the body already had. */
  readonly speed: V3
  readonly seed: number
}

/** A repeatable random number in 0..1. */
export function chance(seed: number, n: number): number {
  let x = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(n + 1, 0xc2b2ae35)
  x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d)
  x = Math.imul(x ^ (x >>> 12), 0x297a2d39)
  return ((x ^ (x >>> 15)) >>> 0) / 4294967296
}

const count = parts.length
const ballsPerPiece = 3

/**
 * A body falling apart. Every piece is a rigid box that keeps the momentum it had. Light joints hold the pieces for a
 * moment and let go one after another, so the body crumbles before it scatters. It advances tick by tick and remembers
 * each one, so any moment can be shown again.
 *
 * The state lives in flat arrays, because the solver runs inside a frame.
 */
export function createShatter(frames: readonly Frame[], boxes: Boxes, { toward, speed, seed }: Blow) {
  const array = (size: number) => new Float64Array(count * size)
  /** Middle, rotation since the break, and the axes of the box in the world: three vectors in a row. */
  const at = array(3), spin = array(4), axis = array(9), home = array(9)
  const wasAt = array(3), wasSpin = array(4), wasAxis = array(9)
  const push = array(3), whirl = array(3)
  const half = array(3), light = array(1), ease = array(3)
  /** Spheres along the longest side keep pieces out of each other. */
  const ball = array(1), balls = array(1), long = array(1), reach = array(1), bound = array(1)
  const falling = array(1)
  /** 1 from the moment a piece has been in the water, which it then drags along. */
  const soaked = array(1)

  parts.forEach(({ kind }, i) => {
    const { centre, half: full } = boxes[kind]
    const frame = frames[i]!
    // Fired clay is rounded, so its corners lie inside the box around it.
    const size: V3 = [full[0] * 0.78, full[1] * 0.92, full[2] * 0.78]
    const [a, b, c] = [size[0] ** 2, size[1] ** 2, size[2] ** 2]
    const mass = 900 * size[0] * size[1] * size[2] + 0.35
    const along = size[1] >= size[0] && size[1] >= size[2] ? 1 : size[0] > size[2] ? 0 : 2
    at.set(place(frame, centre), i * 3)
    spin.set([0, 0, 0, 1], i * 4)
    home.set([...frame.x, ...frame.y, ...frame.z], i * 9)
    half.set(size, i * 3)
    light[i] = 1 / mass
    ease.set([3 / (mass * (b + c)), 3 / (mass * (a + c)), 3 / (mass * (a + b))], i * 3)
    ball[i] = Math.max(0.025, Math.min(...size.filter((_, k) => k !== along)))
    reach[i] = Math.max(0, size[along]! - ball[i]!)
    balls[i] = reach[i]! > ball[i]! * 0.5 ? ballsPerPiece : 1
    long[i] = along
    bound[i] = Math.hypot(...size)
  })
  axis.set(home)

  const middle = (i: number): V3 => [at[i * 3]!, at[i * 3 + 1]!, at[i * 3 + 2]!]
  const feet = Math.min(at[partIndex.footL! * 3 + 1]!, at[partIndex.footR! * 3 + 1]!)
  const tall = Math.max(0.5, at[partIndex.head! * 3 + 1]! - feet)
  for (let i = 0; i < count; i++) {
    const high = clamp((at[i * 3 + 1]! - feet) / tall)
    const r = (n: number) => chance(seed, i * 7 + n) * 2 - 1
    push.set([
      speed[0] + toward * (0.2 + 1.6 * high * high) + 0.4 * r(0),
      speed[1] * 0.6 + 0.7 * high + 0.3 * r(1),
      0.6 * r(2) + 0.15 * high
    ], i * 3)
    whirl.set([1.8 * r(3), 1.8 * r(4), -toward * (0.5 + 1.7 * high) + 1.5 * r(5)], i * 3)
  }

  const ties = joints.map(([child, parent, lasts], n) => {
    const [a, b] = [partIndex[parent]!, partIndex[child]!]
    const joint = frames[b]!.at
    const inside = (i: number): V3 => {
      const { x, y, z } = frames[i]!
      const from = sub(joint, middle(i))
      return [dot(from, x), dot(from, y), dot(from, z)]
    }
    return { a, b, onA: inside(a), onB: inside(b), until: lasts + 5 * chance(seed, 900 + n) }
  })

  /** Offset from the middle of a piece to a point given along its axes. The result is in `arm`. */
  const arm = new Float64Array(3)
  const armB = new Float64Array(3)
  function toWorld(axes: Float64Array, i: number, x: number, y: number, z: number, out: Float64Array) {
    const o = i * 9
    out[0] = axes[o]! * x + axes[o + 3]! * y + axes[o + 6]! * z
    out[1] = axes[o + 1]! * x + axes[o + 4]! * y + axes[o + 7]! * z
    out[2] = axes[o + 2]! * x + axes[o + 5]! * y + axes[o + 8]! * z
  }
  const alongBall = (i: number, k: number, out: Float64Array) => {
    const far = balls[i]! === 1 ? 0 : (k - 1) * reach[i]!
    toWorld(axis, i, long[i] === 0 ? far : 0, long[i] === 1 ? far : 0, long[i] === 2 ? far : 0, out)
  }
  function turnAxes(i: number) {
    const s = i * 4
    const x = spin[s]!
    const y = spin[s + 1]!
    const z = spin[s + 2]!
    const w = spin[s + 3]!
    for (let o = i * 9; o < i * 9 + 9; o += 3) {
      const u = home[o]!
      const v = home[o + 1]!
      const t = home[o + 2]!
      const a = 2 * (y * t - z * v)
      const b = 2 * (z * u - x * t)
      const c = 2 * (x * v - y * u)
      axis[o] = u + w * a + y * c - z * b
      axis[o + 1] = v + w * b + z * a - x * c
      axis[o + 2] = t + w * c + x * b - y * a
    }
  }
  /** Turn a piece by a small vector. */
  function twist(i: number, x: number, y: number, z: number) {
    const s = i * 4
    const a = spin[s]!
    const b = spin[s + 1]!
    const c = spin[s + 2]!
    const d = spin[s + 3]!
    const p = x / 2
    const q = y / 2
    const r = z / 2
    const e = a + p * d + q * c - r * b
    const f = b - p * c + q * d + r * a
    const g = c + p * b - q * a + r * d
    const k = d - p * a - q * b - r * c
    const l = 1 / Math.sqrt(e * e + f * f + g * g + k * k)
    spin[s] = e * l
    spin[s + 1] = f * l
    spin[s + 2] = g * l
    spin[s + 3] = k * l
    turnAxes(i)
  }
  /** How easily a push at `r` along `n` moves a piece. */
  function yields(i: number, r: Float64Array, x: number, y: number, z: number): number {
    const a = r[1]! * z - r[2]! * y
    const b = r[2]! * x - r[0]! * z
    const c = r[0]! * y - r[1]! * x
    let sum = light[i]!
    for (let k = 0; k < 3; k++) {
      const o = i * 9 + k * 3
      const lever = axis[o]! * a + axis[o + 1]! * b + axis[o + 2]! * c
      sum += ease[i * 3 + k]! * lever * lever
    }
    return sum
  }
  function nudge(i: number, r: Float64Array, x: number, y: number, z: number) {
    const o3 = i * 3
    at[o3] = at[o3]! + x * light[i]!
    at[o3 + 1] = at[o3 + 1]! + y * light[i]!
    at[o3 + 2] = at[o3 + 2]! + z * light[i]!
    const a = r[1]! * z - r[2]! * y
    const b = r[2]! * x - r[0]! * z
    const c = r[0]! * y - r[1]! * x
    let tx = 0
    let ty = 0
    let tz = 0
    for (let k = 0; k < 3; k++) {
      const o = i * 9 + k * 3
      const lever = ease[o3 + k]! * (axis[o]! * a + axis[o + 1]! * b + axis[o + 2]! * c)
      tx += axis[o]! * lever
      ty += axis[o + 1]! * lever
      tz += axis[o + 2]! * lever
    }
    twist(i, tx, ty, tz)
  }

  // Pieces that sit inside each other at first must not burst apart: they may stay as close as they were for a while.
  const pairs: { a: number; b: number; room: number; full: number; far: number }[] = []
  for (let a = 0; a < count; a++) {
    for (let b = a + 1; b < count; b++) {
      let near = Infinity
      for (let k = 0; k < balls[a]!; k++) {
        alongBall(a, k, arm)
        for (let m = 0; m < balls[b]!; m++) {
          alongBall(b, m, armB)
          const [p, q] = [middle(a), middle(b)]
          const gap = [0, 1, 2].map(axis => p[axis]! + arm[axis]! - q[axis]! - armB[axis]!)
          near = Math.min(near, Math.hypot(...gap))
        }
      }
      const full = ball[a]! + ball[b]!
      pairs.push({ a, b, room: Math.min(full, near), full, far: (bound[a]! + bound[b]!) ** 2 })
    }
  }

  function move() {
    wasAt.set(at)
    wasSpin.set(spin)
    wasAxis.set(axis)
    for (let i = 0; i < count; i++) {
      const o = i * 3
      const wet = clamp((ball[i]! - at[o + 1]!) / (2 * ball[i]!))
      const drag = Math.exp(-(0.05 + 10 * wet + 3 * soaked[i]!) * h)
      push[o] = push[o]! * drag
      push[o + 1] = (push[o + 1]! - (9.8 - 4.2 * wet) * h) * Math.exp(-5 * wet * h)
      push[o + 2] = push[o + 2]! * drag
      falling[i] = push[o + 1]!
      const slow = Math.exp(-(0.1 + 12 * wet + 3 * soaked[i]!) * h) * h
      for (let a = 0; a < 3; a++) at[o + a] = at[o + a]! + push[o + a]! * h
      twist(i, whirl[o]! * slow, whirl[o + 1]! * slow, whirl[o + 2]! * slow)
    }
  }
  function hold(time: number) {
    for (const { a, b, onA, onB, until } of ties) {
      if (time > until) continue
      toWorld(axis, a, onA[0], onA[1], onA[2], arm)
      toWorld(axis, b, onB[0], onB[1], onB[2], armB)
      const x = at[a * 3]! + arm[0]! - at[b * 3]! - armB[0]!
      const y = at[a * 3 + 1]! + arm[1]! - at[b * 3 + 1]! - armB[1]!
      const z = at[a * 3 + 2]! + arm[2]! - at[b * 3 + 2]! - armB[2]!
      const d = Math.sqrt(x * x + y * y + z * z)
      if (d < 1e-5) continue
      const [nx, ny, nz] = [x / d, y / d, z / d]
      // A joint that has been torn open would pull its pieces together like a spring, so it follows only so fast.
      const f = Math.min(0.8 * d, 0.012) / (yields(a, arm, nx, ny, nz) + yields(b, armB, nx, ny, nz))
      nudge(a, arm, -nx * f, -ny * f, -nz * f)
      nudge(b, armB, nx * f, ny * f, nz * f)
    }
  }
  function part(time: number) {
    for (const { a, b, room: first, full, far } of pairs) {
      const dx = at[a * 3]! - at[b * 3]!
      const dy = at[a * 3 + 1]! - at[b * 3 + 1]!
      const dz = at[a * 3 + 2]! - at[b * 3 + 2]!
      if (dx * dx + dy * dy + dz * dz > far) continue
      const room = Math.min(full, first + time * 0.004)
      for (let k = 0; k < balls[a]!; k++) {
        for (let m = 0; m < balls[b]!; m++) {
          alongBall(a, k, arm)
          alongBall(b, m, armB)
          const x = at[a * 3]! + arm[0]! - at[b * 3]! - armB[0]!
          const y = at[a * 3 + 1]! + arm[1]! - at[b * 3 + 1]! - armB[1]!
          const z = at[a * 3 + 2]! + arm[2]! - at[b * 3 + 2]! - armB[2]!
          const d = Math.sqrt(x * x + y * y + z * z)
          if (d >= room || d < 1e-6) continue
          const [nx, ny, nz] = [x / d, y / d, z / d]
          // Gently, or a piece that is squeezed out of the heap flies away.
          const f = Math.min(0.4 * (room - d), 0.0022) / (yields(a, arm, nx, ny, nz) + yields(b, armB, nx, ny, nz))
          nudge(a, arm, nx * f, ny * f, nz * f)
          nudge(b, armB, -nx * f, -ny * f, -nz * f)
        }
      }
    }
  }
  /** Keep every corner above the bed, and let it grip there. */
  function land(i: number): boolean {
    const o = i * 3
    if (at[o + 1]! - bound[i]! > bed) return false
    let touched = false
    for (let c = 0; c < 8; c++) {
      const x = c & 1 ? half[o]! : -half[o]!
      const y = c & 2 ? half[o + 1]! : -half[o + 1]!
      const z = c & 4 ? half[o + 2]! : -half[o + 2]!
      toWorld(axis, i, x, y, z, arm)
      const deep = bed - at[o + 1]! - arm[1]!
      if (deep <= 0) continue
      touched = true
      const up = deep / yields(i, arm, 0, 1, 0)
      nudge(i, arm, 0, up, 0)
      toWorld(axis, i, x, y, z, arm)
      toWorld(wasAxis, i, x, y, z, armB)
      const sx = at[o]! + arm[0]! - wasAt[o]! - armB[0]!
      const sz = at[o + 2]! + arm[2]! - wasAt[o + 2]! - armB[2]!
      const slid = Math.sqrt(sx * sx + sz * sz)
      if (slid < 1e-7) continue
      const [nx, nz] = [-sx / slid, -sz / slid]
      const f = Math.min(slid / yields(i, arm, nx, 0, nz), 0.55 * up)
      nudge(i, arm, nx * f, 0, nz * f)
    }
    return touched
  }
  /** Read the speeds back from how far everything really went. */
  function remember(i: number, touched: boolean) {
    const [o, s] = [i * 3, i * 4]
    for (let a = 0; a < 3; a++) push[o + a] = (at[o + a]! - wasAt[o + a]!) / h
    const [x, y, z, w] = [spin[s]!, spin[s + 1]!, spin[s + 2]!, spin[s + 3]!]
    const [a, b, c, d] = [-wasSpin[s]!, -wasSpin[s + 1]!, -wasSpin[s + 2]!, wasSpin[s + 3]!]
    const sign = (w * d - x * a - y * b - z * c < 0 ? -2 : 2) / h
    whirl[o] = (w * a + x * d + y * c - z * b) * sign
    whirl[o + 1] = (w * b - x * c + y * d + z * a) * sign
    whirl[o + 2] = (w * c + x * b - y * a + z * d) * sign
    const fast = Math.hypot(whirl[o]!, whirl[o + 1]!, whirl[o + 2]!)
    const pace = Math.hypot(push[o]!, push[o + 1]!, push[o + 2]!)
    let calm = Math.min(1, 22 / (fast + 1e-9))
    if (touched) {
      soaked[i] = 1
      // Clay clatters: a hard landing comes back up a little.
      if (falling[i]! < -1.1) push[o + 1] = Math.max(push[o + 1]!, -0.16 * falling[i]!)
      else if (pace < 0.06 && fast < 0.3) {
        calm = 0.8
        for (let a = 0; a < 3; a++) push[o + a] = push[o + a]! * 0.8
      }
    }
    for (let a = 0; a < 3; a++) whirl[o + a] = whirl[o + a]! * calm
  }
  function advance(now: number) {
    for (let s = 0; s < steps; s++) {
      move()
      hold(now + s / steps)
      part(now + s / steps)
      for (let i = 0; i < count; i++) remember(i, land(i))
    }
  }

  const start = Float64Array.from(at)
  const snapshot = () => ({ at: Float32Array.from(at), spin: Float32Array.from(spin) })
  const film = [snapshot()]
  return {
    /** The pieces, `ticks` after the body broke. */
    at(ticks: number): Frame[] {
      const t = clamp(ticks, 0, settled)
      const last = Math.ceil(t)
      while (film.length <= last) {
        advance(film.length - 1)
        film.push(snapshot())
      }
      const [a, b] = [film[Math.floor(t)]!, film[last]!]
      const u = t - Math.floor(t)
      const spinAt = (from: Float32Array, o: number): Quat => [from[o]!, from[o + 1]!, from[o + 2]!, from[o + 3]!]
      return frames.map((frame, i): Frame => {
        const q = between(spinAt(a.spin, i * 4), spinAt(b.spin, i * 4), u)
        const o = i * 3
        const root = rotate(q, sub(frame.at, [start[o]!, start[o + 1]!, start[o + 2]!]))
        return {
          x: rotate(q, frame.x), y: rotate(q, frame.y), z: rotate(q, frame.z),
          at: [
            mix(a.at[o]!, b.at[o]!, u) + root[0], mix(a.at[o + 1]!, b.at[o + 1]!, u) + root[1],
            mix(a.at[o + 2]!, b.at[o + 2]!, u) + root[2]
          ]
        }
      })
    }
  }
}
export type Shatter = ReturnType<typeof createShatter>
