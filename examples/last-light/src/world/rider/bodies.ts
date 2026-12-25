import type { Vec } from "../mesh.ts"
import type { Turn } from "./turn.ts"

/** Kilograms, kg m² about any axis, as the parts of a body are lumpy enough for one number, and radians a second. */
export interface Weight {
  readonly mass: number
  readonly inertia: number
  readonly fastest: number
}

/**
 * Stiff bodies whose places are put right many times a second, and whose speeds are what their places say. Everything
 * lies in flat arrays, because a fall asks for a hundred thousand of these corrections a second. A correction is a
 * vector in the world, and `r` is the way from the middle of a body to where it is pushed.
 */
export function bodies(weights: readonly Weight[]) {
  const count = weights.length
  const at = new Float64Array(count * 3)
  const turn = new Float64Array(count * 4)
  const speed = new Float64Array(count * 3)
  const spin = new Float64Array(count * 3)
  /** Where everything was when the present step began. */
  const pastAt = new Float64Array(count * 3)
  const pastTurn = new Float64Array(count * 4)
  /** How easily each of them moves and turns. */
  const light = Float64Array.from(weights, ({ mass }) => 1 / mass)
  const loose = Float64Array.from(weights, ({ inertia }) => 1 / inertia)

  function set(b: number, p: Vec, q: Turn) {
    at.set(p, b * 3)
    turn.set(q, b * 4)
  }

  /** Write a direction of a body as it points in the world to `out`. The turn comes from `turn` or `pastTurn`. */
  function carry(q: Float64Array, b: number, x: number, y: number, z: number, out: Float64Array, to: number) {
    const i = b * 4
    const a = q[i]!
    const c = q[i + 1]!
    const d = q[i + 2]!
    const w = q[i + 3]!
    const tx = 2 * (c * z - d * y)
    const ty = 2 * (d * x - a * z)
    const tz = 2 * (a * y - c * x)
    out[to] = x + w * tx + c * tz - d * ty
    out[to + 1] = y + w * ty + d * tx - a * tz
    out[to + 2] = z + w * tz + a * ty - c * tx
  }

  function rotate(b: number, x: number, y: number, z: number) {
    const i = b * 4
    const a = turn[i]!
    const c = turn[i + 1]!
    const d = turn[i + 2]!
    const w = turn[i + 3]!
    const na = a + 0.5 * (x * w + y * d - z * c)
    const nc = c + 0.5 * (y * w + z * a - x * d)
    const nd = d + 0.5 * (z * w + x * c - y * a)
    const nw = w - 0.5 * (x * a + y * c + z * d)
    const k = 1 / Math.sqrt(na * na + nc * nc + nd * nd + nw * nw)
    turn[i] = na * k
    turn[i + 1] = nc * k
    turn[i + 2] = nd * k
    turn[i + 3] = nw * k
  }

  /** Let everything fly for `h` seconds. */
  function begin(h: number) {
    pastAt.set(at)
    pastTurn.set(turn)
    for (let b = 0, i = 0; b < count; b++, i += 3) {
      speed[i + 1]! -= 9.81 * h
      at[i]! += speed[i]! * h
      at[i + 1]! += speed[i + 1]! * h
      at[i + 2]! += speed[i + 2]! * h
      rotate(b, spin[i]! * h, spin[i + 1]! * h, spin[i + 2]! * h)
    }
  }

  /** Speeds are what the places have done during this step. What has turned too fast is taken back a little. */
  function end(h: number) {
    for (let k = 0; k < at.length; k++) speed[k] = (at[k]! - pastAt[k]!) / h
    for (let b = 0, i = 0, j = 0; b < count; b++, i += 3, j += 4) {
      const x = turn[j]!
      const y = turn[j + 1]!
      const z = turn[j + 2]!
      const w = turn[j + 3]!
      const a = -pastTurn[j]!
      const c = -pastTurn[j + 1]!
      const d = -pastTurn[j + 2]!
      const e = pastTurn[j + 3]!
      const k = (w * e - x * a - y * c - z * d < 0 ? -2 : 2) / h
      spin[i] = (w * a + x * e + y * d - z * c) * k
      spin[i + 1] = (w * c - x * d + y * e + z * a) * k
      spin[i + 2] = (w * d + x * c - y * a + z * e) * k
      const size = Math.sqrt(spin[i]! ** 2 + spin[i + 1]! ** 2 + spin[i + 2]! ** 2)
      const over = 1 - weights[b]!.fastest / size
      if (over <= 0) continue
      rotate(b, -spin[i]! * over * h, -spin[i + 1]! * over * h, -spin[i + 2]! * over * h)
      for (let n = i; n < i + 3; n++) spin[n]! *= 1 - over
    }
  }

  /** How easily a body gives way along `n` to a push at `r`. */
  function yields(b: number, rx: number, ry: number, rz: number, nx: number, ny: number, nz: number) {
    const x = ry * nz - rz * ny
    const y = rz * nx - rx * nz
    const z = rx * ny - ry * nx
    return light[b]! + loose[b]! * (x * x + y * y + z * z)
  }

  /** Move and turn a body as a push `x y z` at `r` would. */
  function push(b: number, rx: number, ry: number, rz: number, x: number, y: number, z: number) {
    const i = b * 3
    const k = light[b]!
    at[i]! += x * k
    at[i + 1]! += y * k
    at[i + 2]! += z * k
    const t = loose[b]!
    rotate(b, (ry * z - rz * y) * t, (rz * x - rx * z) * t, (rx * y - ry * x) * t)
  }

  /** Turn `b` against `a` by `angle` about the unit axis `x y z`, or by less if that is `soft` or takes too much. */
  function bend(a: number, b: number, x: number, y: number, z: number, angle: number, soft = 0, most = Infinity) {
    const k = Math.min(most, angle / (loose[a]! + loose[b]! + soft))
    const ka = -k * loose[a]!
    const kb = k * loose[b]!
    rotate(a, x * ka, y * ka, z * ka)
    rotate(b, x * kb, y * kb, z * kb)
  }

  /** Bring two points together that belong together, `r` for body `a` and `q` for body `b`. */
  function hold(a: number, b: number, rx: number, ry: number, rz: number, qx: number, qy: number, qz: number) {
    const i = a * 3
    const j = b * 3
    const x = at[j]! + qx - at[i]! - rx
    const y = at[j + 1]! + qy - at[i + 1]! - ry
    const z = at[j + 2]! + qz - at[i + 2]! - rz
    const gap = Math.sqrt(x * x + y * y + z * z)
    if (gap < 1e-9) return
    const nx = x / gap
    const ny = y / gap
    const nz = z / gap
    const k = 1 / (yields(a, rx, ry, rz, nx, ny, nz) + yields(b, qx, qy, qz, nx, ny, nz))
    push(a, rx, ry, rz, x * k, y * k, z * k)
    push(b, qx, qy, qz, -x * k, -y * k, -z * k)
  }

  /** Let the turning of two bodies against each other die away, as it does in a joint full of flesh. */
  function damp(a: number, b: number, rate: number) {
    const w = loose[a]! + loose[b]!
    const k = Math.min(1, rate * w) / w
    for (let n = 0; n < 3; n++) {
      const off = (spin[b * 3 + n]! - spin[a * 3 + n]!) * k
      spin[a * 3 + n]! += off * loose[a]!
      spin[b * 3 + n]! -= off * loose[b]!
    }
  }

  return { count, at, turn, speed, spin, pastAt, pastTurn, set, carry, begin, end, yields, push, bend, hold, damp }
}
export type Bodies = ReturnType<typeof bodies>
