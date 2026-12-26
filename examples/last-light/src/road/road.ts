/** Length in metres, curvature at the end in 1/m (positive bends right), grade at the end (positive falls). */
export type Segment = readonly [length: number, curvature: number, grade: number]

/** A place on the road. Y points up, a heading of 0 looks along -Z and turns right as it grows. */
export interface Point {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly heading: number
  readonly curvature: number
  readonly grade: number
}

export interface Road {
  readonly length: number
  /** Everything the rules may ask. Neither needs trigonometry, so every browser agrees on them. */
  readonly curvature: (s: number) => number
  readonly grade: (s: number) => number
  readonly at: (s: number) => Point
}

/** Half the width of the asphalt, and the line that keeps the lanes apart is at 0. */
export const halfWidth = 3.7
const step = 0.5

export const clamp = (x: number, low: number, high: number) => Math.min(high, Math.max(low, x))
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
export const smooth = (from: number, to: number, x: number) => {
  const t = clamp((x - from) / (to - from), 0, 1)
  return t * t * (3 - 2 * t)
}

/** Nobody leans further than this, in radians. */
export const steepest = 0.7
/** How far a turn of `carve` m/s² leans a rider whose board is `slide` across the road, 0 to 1. */
export const leanOf = (carve: number, slide: number) =>
  clamp(Math.atan(carve / 7.6), -steepest, steepest) * (1 - 0.8 * slide)

/** A bend eases in, holds its radius and eases out again. Positive radii turn right. */
export const bend = (ease: number, radius: number, hold: number, enter: number, leave: number): readonly Segment[] => [
  [ease, 1 / radius, enter],
  [hold, 1 / radius, leave]
]
export const straight = (ease: number, length: number, grade: number): readonly Segment[] => [
  [ease, 0, grade],
  [length, 0, grade]
]

/** Read a table of [metre, value] with an eased step between its rows. */
export function table(rows: readonly (readonly [number, number])[], s: number) {
  let i = 0
  while (i < rows.length - 2 && s > rows[i + 1]![0]) i++
  const [a, from] = rows[i]!
  const [b, to] = rows[i + 1]!
  return mix(from, to, smooth(a, b, s))
}

/** A straight rise that starts softly, within `soft` metres on both sides of 0. */
export const rise = (x: number, soft: number) => (x <= -soft ? 0 : x >= soft ? x : ((x + soft) * (x + soft)) / (4 * soft))

/** The lower of two heights, rounded where they are less than `soft` metres apart. */
export function lower(a: number, b: number, soft: number) {
  const t = Math.max(0, soft - Math.abs(a - b)) / soft
  return Math.min(a, b) - t * t * soft * 0.25
}

/** Ease curvature and grade from segment to segment, then integrate them into a table with a row every half metre. */
export function build(segments: readonly Segment[], top: number): Road {
  const count = segments.reduce((sum, [length]) => sum + Math.round(length / step), 0)
  const [x, y, z, heading, curvature, grade] = Array.from({ length: 6 }, () => new Float64Array(count))
  let px = 0,
    py = top,
    pz = 0,
    angle = 0,
    row = 0
  let from: readonly [number, number] = [0, segments[0]![2]]
  for (const [length, bend, fall] of segments) {
    const rows = Math.round(length / step)
    for (let i = 0; i < rows; i++, row++) {
      const t = smooth(0, 1, (i + 0.5) / rows)
      const k = mix(from[0], bend, t)
      const g = mix(from[1], fall, t)
      x![row] = px
      y![row] = py
      z![row] = pz
      heading![row] = angle
      curvature![row] = k
      grade![row] = g
      angle += k * step
      px += Math.sin(angle) * step
      pz -= Math.cos(angle) * step
      py -= g * step
    }
    from = [bend, fall]
  }

  const read = (table: Float64Array, s: number) => {
    const f = clamp(s / step, 0, count - 1.001)
    const i = Math.floor(f)
    return mix(table[i]!, table[i + 1]!, f - i)
  }
  return {
    length: (count - 1) * step,
    curvature: s => read(curvature!, s),
    grade: s => read(grade!, s),
    at: s => ({
      x: read(x!, s),
      y: read(y!, s),
      z: read(z!, s),
      heading: read(heading!, s),
      curvature: read(curvature!, s),
      grade: read(grade!, s)
    })
  }
}

/** The crown sheds water: the middle of the asphalt is 3.5 cm above its edges. */
export const crown = (u: number) => 0.035 * (1 - (u / halfWidth) ** 2)

/** A world position `u` metres to the right of the centre line and `lift` metres above the asphalt's edge. */
export function place(road: Road, s: number, u: number, lift = 0): [number, number, number] {
  const p = road.at(s)
  return [p.x + Math.cos(p.heading) * u, p.y + lift, p.z + Math.sin(p.heading) * u]
}
