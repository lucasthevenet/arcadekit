import { mix } from "../road/road.ts"

/** A small, fast generator with a seed. Scenery must look the same on every visit. */
export function random(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function lattice(x: number, y: number, z: number) {
  let h = Math.imul(x, 0x1b873593) ^ Math.imul(y, 0x27d4eb2f) ^ Math.imul(z, 0x165667b1)
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return ((h ^ (h >>> 16)) >>> 0) / 2147483648 - 1
}
const ease = (t: number) => t * t * t * (t * (6 * t - 15) + 10)

/** Smooth noise in -1..1. */
export function noise(x: number, y: number, z = 0) {
  const [i, j, k] = [Math.floor(x), Math.floor(y), Math.floor(z)]
  const [a, b, c] = [ease(x - i), ease(y - j), ease(z - k)]
  const row = (dy: number, dz: number) => mix(lattice(i, j + dy, k + dz), lattice(i + 1, j + dy, k + dz), a)
  const near = mix(row(0, 0), row(1, 0), b)
  return c === 0 ? near : mix(near, mix(row(0, 1), row(1, 1), b), c)
}

export function fbm(x: number, y: number, octaves = 5, z = 0) {
  let sum = 0,
    weight = 0.5
  for (let i = 0; i < octaves; i++) {
    sum += weight * noise(x, y, z)
    x = x * 2.03 + 17.1
    y = y * 2.03 - 9.7
    z = z * 2.03 + 4.3
    weight *= 0.5
  }
  return sum
}

/** Sharp crests: what wind and water leave of rock. */
export function ridged(x: number, y: number, octaves = 5) {
  let sum = 0,
    weight = 0.5,
    last = 1
  for (let i = 0; i < octaves; i++) {
    const n = (1 - Math.abs(noise(x, y))) ** 2 * last
    sum += weight * n
    last = n
    x = x * 2.07 + 5.2
    y = y * 2.07 + 1.3
    weight *= 0.5
  }
  return sum
}
