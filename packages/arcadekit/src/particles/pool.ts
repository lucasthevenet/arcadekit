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
const apart = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y, (a.z ?? 0) - (b.z ?? 0))
function range(input: Range, nonnegative = true) {
  const [a, b] = pair(input, nonnegative)
  if (a > b) throw new RangeError("Inverted particle range")
  return [a, b] as const
}

/** Where something is, in the plane or in space. */
export interface Point {
  readonly x: number
  readonly y: number
  readonly z?: number
}

/**
 * Dense view state with a fixed capacity. `gravity` has one number per axis, and `from` gives as many for a place. What
 * `aim` gives picks the direction of one particle that is born there: it writes a unit vector, and returns how the
 * particle is turned. It takes `draws` random numbers for that.
 */
export function pool<At extends Point>(
  config: Config, gravity: readonly number[], from: (at: At) => readonly number[],
  aim: (at: At) => (random: () => number, way: number[]) => number, draws: number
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
  let count = 0, dropped = 0, credit = 0, births = 0, state = seed >>> 0, went = 1, slept = 0
  /** What is born during a rest: when, where and with which random numbers. */
  let owed: { readonly when: number; readonly spot: At; readonly amount: number; readonly state: number; readonly id: number }[] = []
  /** Circles around those places, each for as long as one can live. The last two have them all, so that far away one look is enough. */
  let rounds: { readonly at: Point; readonly since: number; radius: number }[] = []
  const column = () => new Float64Array(capacity)
  const place = gravity.map(column), velocity = gravity.map(column)
  const age = column(), life = column(), rotation = column(), spin = column(), tint = column(), ids = column()
  const fields = [...place, ...velocity, age, life, rotation, spin, tint, ids]
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296
  const way = gravity.map(() => 0)
  function inside(index: number) {
    if (!Number.isInteger(index) || index < 0 || index >= count) throw new RangeError("Inactive particle")
  }

  /** Let one be born behind all others. */
  function bear(source: readonly number[], pick: ReturnType<typeof aim>) {
    const i = count++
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
  function burst(at: At, amount: number) {
    const source = from(at), pick = aim(at)
    if (!Number.isSafeInteger(amount) || amount < 0 || !source.every(Number.isFinite)) throw new RangeError("Invalid burst")
    const n = Math.min(capacity - count, amount)
    dropped += amount - n
    for (let i = 0; i < n; i++) bear(source, pick)
    return n
  }
  const ended = (index: number) => age[index]! >= life[index]!
  /** Take one out. The last one gets its place. */
  function drop(index: number) {
    count--
    if (index !== count) for (const f of fields) f[index] = f[count]!
  }
  /** `by` is how many ticks this step stands for, of which there can be a part. */
  function step(at?: At, rate = usual, by = 1) {
    mean(rate)
    if (!(by >= 0 && by < Infinity)) throw new RangeError("Invalid particle step")
    went = by
    if (at && !from(at).every(Number.isFinite)) throw new RangeError("Invalid emitter position")
    for (let i = count - 1; i >= 0; i--) {
      age[i] = age[i]! + by
      if (ended(i)) drop(i)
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
  }
  /** Move some to where they are after `ticks` steps, which has the same result as that many of them. */
  function coast(first: number, end: number, ticks: number) {
    const keeps = 1 - drag, kept = drag === 0 ? 1 : keeps ** ticks
    // How often the speed that it has now is added to its place, and how often each pull is.
    const own = drag === 0 ? ticks : keeps * (1 - kept) / drag, pulled = drag === 0 ? ticks : (1 - kept) / drag
    const fell = drag === 0 ? ticks * (ticks + 1) / 2 : (ticks - own) / drag
    for (let axis = 0; axis < gravity.length; axis++) {
      const p = place[axis]!, v = velocity[axis]!, pull = gravity[axis]!
      for (let i = first; i < end; i++) {
        p[i] = p[i]! + v[i]! * own + pull * fell
        v[i] = v[i]! * kept + pull * pulled
      }
    }
    for (let i = first; i < end; i++) {
      age[i] = age[i]! + ticks
      rotation[i] = rotation[i]! + spin[i]! * ticks
    }
  }
  /**
   * Let time go by without a look at any particle, and only note what is born. `at` is asked for the place when some are.
   * What is born before the longest life ends before now, so that is forgotten.
   */
  function rest(at?: () => At | undefined, rate = usual, by = 1) {
    mean(rate)
    if (!(by >= 0 && by < Infinity)) throw new RangeError("Invalid particle step")
    slept += by
    while (owed.length > 0 && slept - owed[0]!.when >= long) owed.shift()
    if (!at || rate === 0) return
    const due = credit + rate * by, amount = Math.floor(due), spot = amount > 0 ? at() : undefined
    if (amount > 0 && !spot) return
    credit = due - amount
    if (!spot) return
    if (!from(spot).every(Number.isFinite)) throw new RangeError("Invalid emitter position")
    owed.push({ when: slept, spot, amount, state, id: births })
    births += amount
    const round = rounds.at(-1)
    if (round && slept - round.since < long) round.radius = Math.max(round.radius, apart(round.at, spot))
    else rounds = [...round ? [round] : [], { at: spot, since: slept, radius: 0 }]
    for (let i = amount * (draws + 4); i > 0; i--) random()
  }
  /**
   * Go on to now after a rest. It has the same particles as when it had taken a step each time, in an order of its own.
   * `by` is how many ticks the last of those stood for.
   */
  function wake(by = 1) {
    if (slept === 0) return
    const all = owed, until = slept, after = state, born = births
    owed = []
    rounds = []
    slept = 0
    went = by
    if (until >= long) count = 0
    const pass = (ticks: number) => {
      coast(0, count, ticks)
      for (let i = count - 1; i >= 0; i--) if (ended(i)) drop(i)
    }
    // Where some have to be dropped, that depends on when others end.
    if (all.length > 0 && count + all.reduce((sum, { amount }) => sum + amount, 0) > capacity) {
      ({ state, id: births } = all[0]!)
      let now = 0
      for (const { when, spot, amount } of all) {
        pass(when - now)
        burst(spot, amount)
        now = when
      }
      return pass(until - now)
    }
    pass(until)
    for (const { when, spot, amount, ...then } of all) {
      const source = from(spot), pick = aim(spot), first = count
      state = then.state
      births = then.id
      for (let i = 0; i < amount; i++) {
        bear(source, pick)
        if (life[count - 1]! <= until - when) count--
      }
      if (count > first) coast(first, count, until - when)
    }
    state = after
    births = born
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
    step, rest, wake,
    /** How many ticks it has rested. */
    get slept() { return slept },
    /** Whether this is so for the space of a radius around a place where some were born during the rest. */
    owes: (what: (at: Point, radius: number) => boolean, radius: number) =>
      rounds.some(it => what(it.at, it.radius + radius)) && owed.some(({ spot }) => what(spot, radius)),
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
    /** How far one can get from where it is born, with its corners. */
    far: fast * (drag > 0 ? (1 - (1 - drag) ** long) / drag : long) + Math.hypot(...gravity) * long * (long + 1) / 2 + Math.max(small, large) * Math.SQRT1_2,
    /** The middle of all there are now, with their way in the last tick, and how far they are from it. Nothing, while there are none. */
    extent() {
      if (count === 0) return undefined
      let far = 0
      const [x, y, z = 0] = place.map((p, axis) => {
        let min = Infinity, max = -Infinity
        for (let i = 0; i < count; i++) {
          const to = p[i]!, from = to - velocity[axis]![i]! * went
          min = Math.min(min, to, from)
          max = Math.max(max, to, from)
        }
        far = Math.hypot(far, (max - min) / 2)
        return (min + max) / 2
      }) as [number, number, number?]
      // A square reaches furthest with its corners.
      return { x, y, z, radius: far + Math.max(small, large) * Math.SQRT1_2 }
    },
    reset() { count = dropped = credit = slept = 0; went = 1; state = seed >>> 0; owed = []; rounds = [] }
  }
}
