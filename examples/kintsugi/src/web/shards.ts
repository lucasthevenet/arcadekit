import { maxHealth, maxSeams } from "../fight/model.ts"

/** The strip of porcelain that is a fighter's health, in the units of its drawing. */
export const strip = { width: 640, height: 44 } as const
/** The outer end leans by this much. */
export const slant = 5

/** Numbers that look random and are the same on every visit. */
function dice(seed: number) {
  let state = seed
  return (low: number, high: number) => {
    state = Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0
    return low + (((state ^ (state >>> 13)) >>> 0) / 2 ** 32) * (high - low)
  }
}
type Point = readonly [number, number]
const line = (points: readonly Point[]) => points.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join("L")

export interface Shard {
  readonly d: string
  /** The shard is lost when the health falls below this. */
  readonly holds: number
  /** Where it tumbles when it breaks off. */
  readonly fall: string
}

/**
 * Cut a strip from its outer end, where health is lost first, to its inner end. The breaks are jagged, and some pieces
 * break once more across.
 */
function cut(seed: number, columns: number): readonly Shard[] {
  const roll = dice(seed)
  const { width, height } = strip
  const breaks = Array.from({ length: columns + 1 }, (_, i): readonly Point[] => {
    const at = i / columns * width
    if (i === 0) return [[-slant, 0], [slant, height]]
    if (i === columns) return [[at, 0], [at, height]]
    const lean = roll(-7, 7)
    return [
      [at - lean, 0], [at + roll(-4, 4), height * roll(0.25, 0.4)], [at + roll(-4, 4), height * roll(0.55, 0.75)],
      [at + lean, height]
    ]
  })
  return breaks.slice(1).flatMap((right, i) => {
    const left = breaks[i]!
    const holds = (columns - i - 0.65) / columns * maxHealth
    const fall = () =>
      `--x:${roll(-26, 10).toFixed(0)}px;--r:${roll(-50, 50).toFixed(0)}deg;--t:${roll(0, 70).toFixed(0)}ms`
    const whole = { d: `M${line([...left, ...right.toReversed()])}Z`, holds, fall: fall() }
    if (left.length < 4 || right.length < 4 || roll(0, 1) > 0.45) return [whole]
    const [a, b, c, d] = left as readonly [Point, Point, Point, Point]
    const [p, q, r, s] = right as readonly [Point, Point, Point, Point]
    return [
      { d: `M${line([a, b, r, q, p])}Z`, holds: holds + 5, fall: fall() },
      { d: `M${line([b, c, d, s, r])}Z`, holds: holds - 5, fall: fall() }
    ]
  })
}
export const shards = [cut(7, 38), cut(23, 38)] as const

/** Veins of gold across the strip, one for every seam that was won. The first sits where health is lost last. */
function vein(seed: number, at: number) {
  const roll = dice(seed)
  const { height } = strip
  const lean = roll(9, 15) * (seed % 2 ? 1 : -1)
  const down = (t: number): Point => [at + lean * (1 - 2 * t) + roll(-3, 3), height * t]
  const trunk = [down(-0.03), down(0.2), down(0.42), down(0.68), down(1.03)]
  const [x, y] = trunk[2]!
  const twig: readonly Point[] = [
    [x, y], [x + lean * 0.9, y + 5], [x + lean * 1.5, height * 0.86], [x + lean * 2.3, height + 1]
  ]
  return `M${line(trunk)}M${line(twig)}`
}
export const veins = Array.from({ length: maxSeams }, (_, i) => vein(40 + i, strip.width * (0.91 - i * 0.15)))
