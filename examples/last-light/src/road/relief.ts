import { random } from "../world/noise.ts"

// A square of random directions that repeats. The land asks for noise some millions of times while it is built, and
// reading a table is many times faster than hashing every corner.
const side = 256
const mask = side - 1
const next = random(8431)
const directions = new Float32Array(side * side * 2)
for (let i = 0; i < side * side; i++) {
  const angle = next() * 2 * Math.PI
  directions[i * 2] = Math.cos(angle)
  directions[i * 2 + 1] = Math.sin(angle)
}

/** Smooth noise in about -1..1 with one bump per unit. */
export function wave(x: number, y: number) {
  const i = Math.floor(x)
  const j = Math.floor(y)
  const u = x - i
  const v = y - j
  const a = (((j & mask) << 8) | (i & mask)) << 1
  const b = (((j & mask) << 8) | ((i + 1) & mask)) << 1
  const c = ((((j + 1) & mask) << 8) | (i & mask)) << 1
  const d = ((((j + 1) & mask) << 8) | ((i + 1) & mask)) << 1
  const near = directions[a]! * u + directions[a + 1]! * v
  const right = directions[b]! * (u - 1) + directions[b + 1]! * v
  const above = directions[c]! * u + directions[c + 1]! * (v - 1)
  const across = directions[d]! * (u - 1) + directions[d + 1]! * (v - 1)
  const s = u * u * u * (u * (u * 6 - 15) + 10)
  const t = v * v * v * (v * (v * 6 - 15) + 10)
  const low = near + (right - near) * s
  const high = above + (across - above) * s
  return (low + (high - low) * t) * 1.5
}

/** Bumps on bumps. Each octave is half as large as the last and turned, so that no grid shows. */
export function waves(x: number, y: number, octaves: number) {
  let sum = 0
  let weight = 0.55
  for (let i = 0; i < octaves; i++) {
    sum += weight * wave(x, y)
    const turned = x * 1.62 - y * 1.21 + 11.3
    y = x * 1.21 + y * 1.62 - 4.7
    x = turned
    weight *= 0.5
  }
  return sum
}

/** Sharp crests between round hollows, from 0 to 1: what running water leaves of a slope. */
export function crests(x: number, y: number, octaves: number) {
  let sum = 0
  let weight = 0.6
  let last = 1
  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.min(1, Math.abs(wave(x, y)) * 1.3)
    sum += weight * n * n * last
    last = 0.35 + 0.65 * n
    const turned = x * 1.67 - y * 1.24 + 5.2
    y = x * 1.24 + y * 1.67 + 1.3
    x = turned
    weight *= 0.45
  }
  return sum
}
