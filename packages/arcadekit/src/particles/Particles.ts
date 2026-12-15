import { sinCos } from "../math/angles.js"
import type { Vec2 } from "../math/Vec2.js"

type Range = readonly [min: number, max: number]
export interface Config {
  readonly capacity: number
  readonly seed?: number
  /** Mean births per tick while an emitter position is provided. */
  readonly rate?: number
  readonly lifetime: Range
  readonly speed: Range
  readonly direction?: number
  readonly spread?: number
  readonly drag?: number
  readonly gravity?: Vec2
  readonly spin?: Range
  readonly size: readonly [start: number, end: number]
  readonly opacity?: readonly [start: number, end: number]
  readonly colors?: readonly number[]
}
export interface Quad {
  x: number; y: number; width: number; height: number; rotation: number; tint: number; alpha: number
}
interface Sprite {
  x: number; y: number; scaleX: number; scaleY: number; anchorX: number; anchorY: number
  rotation: number; tint: number; alpha: number
}
function pair([a, b]: Range, nonnegative = true): Range {
  if (!Number.isFinite(a) || !Number.isFinite(b) || nonnegative && (a < 0 || b < 0)) throw new RangeError("Invalid particle endpoints")
  return [a, b]
}
function range(input: Range, nonnegative = true) {
  const [a, b] = pair(input, nonnegative)
  if (a > b) throw new RangeError("Inverted particle range")
  return [a, b] as const
}

/** Dense fixed-capacity view state. Dropped emissions never replace live particles. */
export function make(config: Config) {
  const { capacity, seed = 1, rate = 0, direction = 0, spread = 2 * Math.PI, drag = 0 } = config
  const [short, long] = range(config.lifetime)
  const [slow, fast] = range(config.speed)
  const [minSpin, maxSpin] = range(config.spin ?? [0, 0], false)
  const [start, end] = pair(config.size)
  const [from, to] = pair(config.opacity ?? [1, 0])
  const gx = config.gravity?.x ?? 0, gy = config.gravity?.y ?? 0
  const colors = [...config.colors ?? [0xffffff]]
  if (![capacity, seed, short, long].every(Number.isSafeInteger) || capacity < 1 || short < 1 ||
    ![rate, direction, spread, drag, gx, gy].every(Number.isFinite) || rate < 0 || rate > Number.MAX_SAFE_INTEGER ||
    spread < 0 || drag < 0 || drag > 1 || from > 1 || to > 1 || !colors.length ||
    colors.some(c => !Number.isInteger(c) || c < 0 || c > 0xffffff)) throw new RangeError("Invalid particle configuration")
  let count = 0, dropped = 0, credit = 0, state = seed >>> 0
  const column = () => new Float64Array(capacity)
  const x = column(), y = column(), vx = column(), vy = column(), age = column(), life = column()
  const rotation = column(), spin = column(), tint = column()
  const fields = [x, y, vx, vy, age, life, rotation, spin, tint]
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296
  function burst(at: Vec2, amount: number) {
    if (!Number.isSafeInteger(amount) || amount < 0 || !Number.isFinite(at.x) || !Number.isFinite(at.y)) {
      throw new RangeError("Invalid burst")
    }
    const n = Math.min(capacity - count, amount)
    dropped += amount - n
    for (let i = count; i < count + n; i++) {
      const angle = direction + spread * (random() - .5)
      const [s, c] = sinCos(angle)
      const speed = slow + (fast - slow) * random()
      x[i] = at.x
      y[i] = at.y
      vx[i] = c * speed
      vy[i] = s * speed
      rotation[i] = angle
      spin[i] = minSpin + (maxSpin - minSpin) * random()
      age[i] = 0
      life[i] = short + Math.floor(random() * (long - short + 1))
      tint[i] = colors[Math.floor(random() * colors.length)]!
    }
    count += n
    return n
  }
  function step(at?: Vec2) {
    if (at && (!Number.isFinite(at.x) || !Number.isFinite(at.y))) throw new RangeError("Invalid emitter position")
    for (let i = count - 1; i >= 0; i--) {
      age[i] = age[i]! + 1
      if (age[i]! >= life[i]!) {
        count--
        if (i !== count) for (const f of fields) f[i] = f[count]!
        continue
      }
      vx[i] = vx[i]! * (1 - drag) + gx
      vy[i] = vy[i]! * (1 - drag) + gy
      x[i] = x[i]! + vx[i]!
      y[i] = y[i]! + vy[i]!
      rotation[i] = rotation[i]! + spin[i]!
    }
    if (at) {
      credit += rate
      const amount = Math.floor(credit)
      credit -= amount
      if (amount) burst(at, amount)
    }
  }
  function write(out: Quad, index: number) {
    if (!Number.isInteger(index) || index < 0 || index >= count) throw new RangeError("Inactive particle")
    const t = age[index]! / life[index]!
    const size = start + (end - start) * t
    out.width = out.height = size
    out.x = x[index]! - size * .5
    out.y = y[index]! - size * .5
    out.rotation = rotation[index]!
    out.alpha = from + (to - from) * t
    out.tint = tint[index]!
  }
  const row: Quad = { x: 0, y: 0, width: 0, height: 0, rotation: 0, alpha: 0, tint: 0 }
  function sprite(width: number, height: number) {
    if (![width, height].every(n => Number.isFinite(n) && n > 0)) throw new RangeError("Invalid texture size")
    return (out: Sprite, i: number) => {
      write(row, i)
      out.x = row.x + row.width * .5
      out.y = row.y + row.height * .5
      out.anchorX = out.anchorY = .5
      out.scaleX = row.width / width
      out.scaleY = row.height / height
      out.rotation = row.rotation
      out.tint = row.tint
      out.alpha = row.alpha
    }
  }
  return {
    get count() { return count },
    get dropped() { return dropped },
    burst, step, write, sprite,
    reset() { count = dropped = credit = 0; state = seed >>> 0 }
  }
}
export type Emitter = ReturnType<typeof make>
