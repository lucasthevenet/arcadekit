/** What emitters in the plane and in space share: how particles are born, move, age and end. */

export type Range = readonly [min: number, max: number]
export interface Config {
  /** The most particles there are at once. What is born beyond that is dropped. */
  readonly capacity: number
  readonly seed?: number
  /** Mean births per tick while an emitter position is provided. */
  readonly rate?: number
  /** In ticks. */
  readonly lifetime: Range
  /** What particles are born with, in units per tick. */
  readonly speed: Range
  /** The part of its speed a particle loses each tick, from 0 to 1. */
  readonly drag?: number
  /** Radians per tick. */
  readonly spin?: Range
  readonly size: readonly [start: number, end: number]
  /** From opaque to clear, unless this says otherwise. */
  readonly opacity?: readonly [start: number, end: number]
  /** Each particle gets one of them, as a number such as `0xff8800`. */
  readonly colors?: readonly number[]
}
/** What a particle looks like at one moment, apart from where it is. */
export interface Look {
  size: number
  rotation: number
  tint: number
  alpha: number
}

export function pair([a, b]: Range, nonnegative = true): Range {
  if (!Number.isFinite(a) || !Number.isFinite(b) || nonnegative && (a < 0 || b < 0)) throw new RangeError("Invalid particle endpoints")
  return [a, b]
}
function range(input: Range, nonnegative = true) {
  const [a, b] = pair(input, nonnegative)
  if (a > b) throw new RangeError("Inverted particle range")
  return [a, b] as const
}

/**
 * Dense view state with a fixed capacity. `gravity` has one number per axis, and `from` gives as many for a place. What
 * `aim` gives picks the direction of one particle that is born there: it writes a unit vector, and returns how the
 * particle is turned.
 */
export function pool<At>(
  config: Config, gravity: readonly number[], from: (at: At) => readonly number[],
  aim: (at: At) => (random: () => number, way: number[]) => number
) {
  const { capacity, seed = 1, rate: usual = 0, drag = 0 } = config
  const [short, long] = range(config.lifetime)
  const [slow, fast] = range(config.speed)
  const [minSpin, maxSpin] = range(config.spin ?? [0, 0], false)
  const [small, large] = pair(config.size)
  const [first, last] = pair(config.opacity ?? [1, 0])
  const colors = [...config.colors ?? [0xffffff]]
  if (![capacity, seed, short, long].every(Number.isSafeInteger) || capacity < 1 || short < 1 ||
    ![drag, ...gravity].every(Number.isFinite) || drag < 0 || drag > 1 || first > 1 || last > 1 || !colors.length ||
    colors.some(c => !Number.isInteger(c) || c < 0 || c > 0xffffff)) throw new RangeError("Invalid particle configuration")
  const mean = (rate: number) => {
    if (!(rate >= 0 && rate <= Number.MAX_SAFE_INTEGER)) throw new RangeError("Invalid particle rate")
    return rate
  }
  mean(usual)
  let count = 0, dropped = 0, credit = 0, births = 0, state = seed >>> 0, went = 1
  const column = () => new Float64Array(capacity)
  const place = gravity.map(column), velocity = gravity.map(column)
  const age = column(), life = column(), rotation = column(), spin = column(), tint = column(), ids = column()
  const fields = [...place, ...velocity, age, life, rotation, spin, tint, ids]
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296
  const way = gravity.map(() => 0)
  function inside(index: number) {
    if (!Number.isInteger(index) || index < 0 || index >= count) throw new RangeError("Inactive particle")
  }

  function burst(at: At, amount: number) {
    const source = from(at), pick = aim(at)
    if (!Number.isSafeInteger(amount) || amount < 0 || !source.every(Number.isFinite)) throw new RangeError("Invalid burst")
    const n = Math.min(capacity - count, amount)
    dropped += amount - n
    for (let i = count; i < count + n; i++) {
      rotation[i] = pick(random, way)
      const speed = slow + (fast - slow) * random()
      for (let axis = 0; axis < way.length; axis++) {
        place[axis]![i] = source[axis]!
        velocity[axis]![i] = way[axis]! * speed
      }
      spin[i] = minSpin + (maxSpin - minSpin) * random()
      ids[i] = births++
      age[i] = 0
      life[i] = short + Math.floor(random() * (long - short + 1))
      tint[i] = colors[Math.floor(random() * colors.length)]!
    }
    count += n
    return n
  }
  return {
    get count() { return count },
    get dropped() { return dropped },
    burst,
    /** A number that a particle keeps for as long as it lives, and that no other one ever has. Its index can change. */
    id(index: number) {
      inside(index)
      return ids[index]!
    },
    /** `by` is how many ticks this step stands for, of which there can be a part. */
    step(at?: At, rate = usual, by = 1) {
      mean(rate)
      if (!(by >= 0 && by < Infinity)) throw new RangeError("Invalid particle step")
      went = by
      if (at && !from(at).every(Number.isFinite)) throw new RangeError("Invalid emitter position")
      for (let i = count - 1; i >= 0; i--) {
        age[i] = age[i]! + by
        if (age[i]! < life[i]!) continue
        count--
        if (i !== count) for (const f of fields) f[i] = f[count]!
      }
      for (let axis = 0; axis < gravity.length; axis++) {
        const p = place[axis]!, v = velocity[axis]!, pull = gravity[axis]!
        for (let i = 0; i < count; i++) {
          v[i] = v[i]! * (1 - drag) ** by + pull * by
          p[i] = p[i]! + v[i]! * by
        }
      }
      for (let i = 0; i < count; i++) rotation[i] = rotation[i]! + spin[i]! * by
      if (at) {
        credit += rate * by
        const amount = Math.floor(credit)
        credit -= amount
        if (amount) burst(at, amount)
      }
    },
    /** Per axis, where each particle is, and the way it came there in the last tick. */
    place, velocity,
    /**
     * Write how one looks, and give the part of its last way that it still has to go. That way is its velocity, so where
     * it is between two ticks is exact.
     */
    look(out: Look, index: number, alpha: number) {
      inside(index)
      const left = (1 - alpha) * went, then = age[index]! - left, born = then >= 0, t = then / life[index]!
      // One that is born at this tick is not there before it.
      out.size = born ? small + (large - small) * t : 0
      out.alpha = born ? first + (last - first) * t : 0
      out.rotation = rotation[index]! - (born ? spin[index]! * left : 0)
      out.tint = tint[index]!
      return born ? left : 0
    },
    reset() { count = dropped = credit = 0; went = 1; state = seed >>> 0 }
  }
}
