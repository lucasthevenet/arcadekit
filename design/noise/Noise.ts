/*
 * The prototype of DESIGN.md. In the kit it is `packages/arcadekit/src/math/Noise.ts`, and `finite` comes from `./internal.js`.
 *
 * The same bits in every engine: only + - * /, `Math.sqrt`, `Math.floor`, `Math.imul` and bit operations. No `Math.sin`, no
 * `**`. Every number below is a promise. A save holds a seed and not the hills, so another bit here moves the ground
 * under an old save. A better noise gets a name of its own.
 */
function finite(value: number) {
  if (!Number.isFinite(value)) throw new RangeError("Expected a finite number")
  return value === 0 ? 0 : value
}

/** How a noise looks. It is plain data and holds no seed, so one constant serves every match. */
export interface Pattern {
  /**
   * How far one hilltop is from the next, on average, in the units of the coordinates: metres, tiles or ticks. It means the
   * same for `simplex` and `value`, and in 1D, 2D and 3D. More octaves put smaller hills on these.
   */
  readonly size: number
  /**
   * Layers of detail, from 1 to 16. Each one is half as wide and half as strong as the one before. Without it, 1: smooth
   * hills with nothing on them. Each layer costs as much as the first.
   */
  readonly octaves?: number
}

/** What `simplex` and `value` both are, so one can stand in for the other. */
export interface Sample {
  /** On a line, such as a time or the ground of a game from the side. */
  (seed: number, pattern: Pattern, x: number): number
  /** On a plane. */
  (seed: number, pattern: Pattern, x: number, y: number): number
  /** In space, or on a plane that changes with time. */
  (seed: number, pattern: Pattern, x: number, y: number, z: number): number
}

/** Every bit of the result depends on every bit of `h`, and no two `h` give the same. */
function mix(h: number) {
  h = Math.imul(h ^ (h >>> 16), 0x21f0aaad)
  h = Math.imul(h ^ (h >>> 15), 0x735a2d97)
  return h ^ (h >>> 15)
}
const golden = 0x9e3779b9 | 0, row = 0x9e3779b1 | 0, layer = 0x85ebca6b | 0

// Each layer lies somewhere else in its cells, by up to 30 of its bits. Otherwise a corner of all of them is at 0, where
// games begin, and simplex noise is 0 at a corner. For simplex noise this happens after the skew, where every place of a
// cell is as likely as any other.
const shiftX = (s: number) => (s >>> 22) / 1024
const shiftY = (s: number) => (s >>> 12 & 1023) / 1024
const shiftZ = (s: number) => (s >>> 2 & 1023) / 1024

/** A hash is a whole number from -2^31 up to 2^31. Times this it is from -1 up to 1. */
const unit = 1 / 2147483648
/** No slope and no bend at both ends, so there is no crease where two cells meet. */
const ease = (t: number) => t * t * t * (t * (t * 6 - 15) + 10)

// Value noise: a random height at each corner of a square grid, and a smooth way between them.

function valueLine(s: number, x: number) {
  x += shiftX(s)
  const i = Math.floor(x), a = mix(s ^ i), b = mix(s ^ i + 1)
  return (a + ease(x - i) * (b - a)) * unit
}
function valuePlane(s: number, x: number, y: number) {
  x += shiftX(s)
  y += shiftY(s)
  const i = Math.floor(x), j = Math.floor(y), a = Math.imul(s ^ i, row), b = Math.imul(s ^ i + 1, row), u = ease(x - i)
  const aa = mix(a ^ j), ab = mix(a ^ j + 1), near = aa + u * (mix(b ^ j) - aa), far = ab + u * (mix(b ^ j + 1) - ab)
  return (near + ease(y - j) * (far - near)) * unit
}
function valueSpace(s: number, x: number, y: number, z: number) {
  x += shiftX(s)
  y += shiftY(s)
  z += shiftZ(s)
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), u = ease(x - i), v = ease(y - j)
  const a = Math.imul(s ^ i, row), b = Math.imul(s ^ i + 1, row)
  const aa = Math.imul(a ^ j, layer), ab = Math.imul(a ^ j + 1, layer), ba = Math.imul(b ^ j, layer), bb = Math.imul(b ^ j + 1, layer)
  const p = mix(aa ^ k), q = mix(ab ^ k), below = p + u * (mix(ba ^ k) - p), behind = q + u * (mix(bb ^ k) - q)
  const r = mix(aa ^ k + 1), t = mix(ab ^ k + 1), above = r + u * (mix(ba ^ k + 1) - r), over = t + u * (mix(bb ^ k + 1) - t)
  const low = below + v * (behind - below), high = above + v * (over - above)
  return (low + ease(z - k) * (high - low)) * unit
}

// Simplex noise: a random slope at each corner of a grid of triangles or tetrahedra. Each fades out before it reaches the
// far side, with a radius² of 0.5. The 0.6 that many copies have in 3D reaches further, and the noise then has steps.
//
// The place in the cell comes from what `Math.floor` left, so the two sides of a border meet however far out they are.
// `!(t < 0)` and not `t >= 0`: what is not a number goes on to the result, where `finite` refuses it.

/** Sixteen directions, none along an axis: the cosines and sines of 11.25 and 33.75 degrees, and their mirrors. */
const around = Float64Array.from([[0.9807852804032304, 0.19509032201612825], [0.8314696123025452, 0.5555702330196022]]
  .flatMap(([a, b]) => [[a!, b!], [b!, a!]]).flatMap(([x, y]) => [x!, y!, -x!, y!, x!, -y!, -x!, -y!]))
/** (√3 - 1) / 2 and (3 - √3) / 6 */
const skew = 0.3660254037844386, back = 0.21132486540518713

function simplexPlane(s: number, x: number, y: number) {
  const m = (x + y) * skew, u = x + m + shiftX(s), v = y + m + shiftY(s), i = Math.floor(u), j = Math.floor(v)
  const du = u - i, dv = v - j, n = (du + dv) * back, x0 = du - n, y0 = dv - n
  const a = Math.imul(s ^ i, row), b = Math.imul(s ^ i + 1, row)
  let sum = 0, t = 0.5 - x0 * x0 - y0 * y0
  if (!(t < 0)) {
    const g = mix(a ^ j) >>> 27 & 30
    sum = (t *= t) * t * (around[g]! * x0 + around[g + 1]! * y0)
  }
  // The second corner is one step along the longer of the two.
  const right = du > dv, x1 = x0 + back - (right ? 1 : 0), y1 = y0 + back - (right ? 0 : 1)
  t = 0.5 - x1 * x1 - y1 * y1
  if (!(t < 0)) {
    const g = mix(right ? b ^ j : a ^ j + 1) >>> 27 & 30
    sum += (t *= t) * t * (around[g]! * x1 + around[g + 1]! * y1)
  }
  const x2 = x0 - 1 + 2 * back, y2 = y0 - 1 + 2 * back
  t = 0.5 - x2 * x2 - y2 * y2
  if (!(t < 0)) {
    const g = mix(b ^ j + 1) >>> 27 & 30
    sum += (t *= t) * t * (around[g]! * x2 + around[g + 1]! * y2)
  }
  return sum
}
/**
 * A line across the plane. Simplex noise made for a line is 0 at every corner, so it goes up and down on a beat. The way
 * is that of the triangle with the sides 5, 12 and 13, which follows no row of corners.
 */
const simplexLine = (s: number, x: number) => simplexPlane(s, 5 * x, 12 * x)

/** The middles of the twelve edges of a cube, at a distance of 1. */
const edges = Float64Array.from([[1, 1], [-1, 1], [1, -1], [-1, -1]].map(way => way.map(n => n * 0.7071067811865476))
  .flatMap(([p, q]) => [p!, q!, 0, p!, 0, q!, 0, p!, q!]))
/** One of the twelve, from the upper 16 bits. */
const edge = (h: number) => ((h >>> 16) * 12 >>> 16) * 3

function simplexSpace(s: number, x: number, y: number, z: number) {
  const m = (x + y + z) / 3, u = x + m + shiftX(s), v = y + m + shiftY(s), w = z + m + shiftZ(s)
  const i = Math.floor(u), j = Math.floor(v), k = Math.floor(w), du = u - i, dv = v - j, dw = w - k
  const n = (du + dv + dw) / 6, x0 = du - n, y0 = dv - n, z0 = dw - n
  // The way to the far corner takes the longest side of the cube first and the shortest last.
  const xy = du >= dv, yz = dv >= dw, xz = du >= dw
  const i1 = xy && xz ? 1 : 0, j1 = !xy && yz ? 1 : 0, k1 = 1 - i1 - j1
  const i2 = xy || xz ? 1 : 0, j2 = !xy || yz ? 1 : 0, k2 = 2 - i2 - j2
  const a = Math.imul(s ^ i, row), b = Math.imul(s ^ i + 1, row)
  let sum = 0, t = 0.5 - x0 * x0 - y0 * y0 - z0 * z0
  if (!(t < 0)) {
    const g = edge(mix(Math.imul(a ^ j, layer) ^ k))
    sum = (t *= t) * t * (edges[g]! * x0 + edges[g + 1]! * y0 + edges[g + 2]! * z0)
  }
  const x1 = x0 - i1 + 1 / 6, y1 = y0 - j1 + 1 / 6, z1 = z0 - k1 + 1 / 6
  t = 0.5 - x1 * x1 - y1 * y1 - z1 * z1
  if (!(t < 0)) {
    const g = edge(mix(Math.imul((i1 ? b : a) ^ j + j1, layer) ^ k + k1))
    sum += (t *= t) * t * (edges[g]! * x1 + edges[g + 1]! * y1 + edges[g + 2]! * z1)
  }
  const x2 = x0 - i2 + 1 / 3, y2 = y0 - j2 + 1 / 3, z2 = z0 - k2 + 1 / 3
  t = 0.5 - x2 * x2 - y2 * y2 - z2 * z2
  if (!(t < 0)) {
    const g = edge(mix(Math.imul((i2 ? b : a) ^ j + j2, layer) ^ k + k2))
    sum += (t *= t) * t * (edges[g]! * x2 + edges[g + 1]! * y2 + edges[g + 2]! * z2)
  }
  const x3 = x0 - 0.5, y3 = y0 - 0.5, z3 = z0 - 0.5
  t = 0.5 - x3 * x3 - y3 * y3 - z3 * z3
  if (!(t < 0)) {
    const g = edge(mix(Math.imul(b ^ j + 1, layer) ^ k + 1))
    sum += (t *= t) * t * (edges[g]! * x3 + edges[g + 1]! * y3 + edges[g + 2]! * z3)
  }
  return sum
}

/** One kind of noise in one number of dimensions, and the two numbers that make it mean the same as the others. */
interface Layer {
  /** Goes into the hash, so that the kinds and dimensions of one seed have nothing in common. */
  readonly salt: number
  /** How many cells lie between two hilltops. */
  readonly cells: number
  /** The root of the mean of its squares. */
  readonly spread: number
  readonly at: (s: number, x: number, y: number, z: number) => number
}
type Layers = readonly [line: Layer, plane: Layer, space: Layer]
// In n dimensions a corner of value noise is a hilltop when it is above its 2n neighbours, so one in 2n + 1 is, and a hill
// takes the nth root of that. The spread is √((181 / 231)ⁿ / 3). Those of simplex noise are measured, by `check.ts measure`.
const values: Layers = [
  { salt: 1, cells: 3, spread: 0.5110654, at: valueLine },
  { salt: 2, cells: 2.23606797749979, spread: 0.4523862, at: valuePlane },
  { salt: 3, cells: 1.912931182772389, spread: 0.4004446, at: valueSpace }
]
const simplexes: Layers = [
  { salt: 4, cells: 0.91 / 13, spread: 0.005434, at: simplexLine },
  { salt: 5, cells: 0.77, spread: 0.005434, at: simplexPlane },
  { salt: 6, cells: 0.795, spread: 0.003610, at: simplexSpace }
]

function noise(layers: Layers): Sample {
  // The coordinates are counted and not looked at. One that is `undefined` by mistake is refused, and never makes a plane
  // out of a space.
  return function(seed: number, { size, octaves = 1 }: Pattern, x: number, y?: number, z?: number) {
    const n = arguments.length - 3, kind = layers[n]
    if (!kind) throw new RangeError("Expected one, two or three coordinates")
    if (!Number.isSafeInteger(seed)) throw new RangeError("Expected a whole number as the seed")
    if (!(size > 0 && size < Infinity)) throw new RangeError("Expected a size above 0")
    if (!(Number.isInteger(octaves) && octaves >= 1 && octaves <= 16)) throw new RangeError("Expected 1 to 16 octaves")
    const { salt, cells, spread, at } = kind
    // All of the seed counts. The lower 22 bits of what `Random.nextInt` draws in a match are always the same.
    let s = mix(mix(seed | 0) ^ Math.floor(seed / 4294967296)) + salt | 0
    let scale = cells / size, strength = 1, sum = 0, squares = 0
    const b = n > 0 ? y! : 0, c = n > 1 ? z! : 0
    for (let left = octaves; left > 0; left--) {
      s = mix(s + golden | 0)
      sum += strength * at(s, x * scale, b * scale, c * scale)
      squares += strength * strength
      strength /= 2
      scale *= 2
    }
    // Layers add up as dice do, by their squares. Divided by that, the usual height is a half with any number of them.
    const h = sum / (2 * spread * Math.sqrt(squares)), h2 = h * h
    // Nearly a straight line up to a half. Above that it bends, and it does not go past 1.
    return finite(h / Math.sqrt(Math.sqrt(1 + h2 * h2)))
  }
}

/**
 * Smooth random numbers from -1 to 1. Near places have near numbers, and far ones have nothing to do with each other. Use
 * it for ground, clouds and caves, and for what shakes or flutters. The same arguments give the same bits on every machine,
 * now and in later versions. It keeps nothing, so a save needs only the seed.
 *
 * Give one coordinate, two or three. Time is a coordinate too: the seconds times how many units go by in one.
 *
 * `seed` is any whole number, such as one of `Random.nextInt`. Every seed is a noise of its own, also `seed + 1`. Two
 * things that must not look alike need two seeds, such as the height and the rain of one world, or the x and y of a shake.
 *
 * About one place in four is above 0.4, and the ends are rare. That is so for every size and any number of octaves, so a
 * limit such as `> 0.4` keeps its meaning when the pattern changes.
 *
 * @example
 * ```ts
 * import { Noise } from "arcadekit/math"
 *
 * const hills: Noise.Pattern = { size: 200, octaves: 5 }, clouds: Noise.Pattern = { size: 900, octaves: 3 }
 * // From 0 to 40 metres, for a place in metres.
 * export const height = (seed: number, x: number, z: number) => 20 + 20 * Noise.simplex(seed, hills, x, z)
 * export const rains = (seed: number, x: number, z: number) => Noise.simplex(seed + 1, clouds, x, z) > 0.4
 * ```
 *
 * @category Sampling
 * @since 1.0.0-alpha.3
 */
export const simplex: Sample = noise(simplexes)
/**
 * `simplex` with a squarer look: its hills lie along the axes, as blocks with soft edges do. The arguments, the range and
 * the size of the hills are the same, so one can stand in for the other.
 *
 * @category Sampling
 * @since 1.0.0-alpha.3
 */
export const value: Sample = noise(values)
