import { expect, it } from "@effect/vitest"
import { trail } from "../src/world/grass.ts"
import type { Vec } from "../src/world/mesh.ts"

/** The bars of a body that lies across its way, with its hips at x. */
function lying(x: number) {
  const bars = new Float32Array(16 * 8)
  for (let i = 0; i < bars.length; i += 4) bars.set([x, 0.2, 0], i)
  // Its skull is the third of the bars, and its feet are the far ends of the seventh and the twelfth.
  bars.set([x, 0.25, -0.8], 2 * 8)
  bars.set([x - 0.2, 0.1, 0.9], 6 * 8 + 4)
  bars.set([x + 0.2, 0.3, 0.9], 11 * 8 + 4)
  return bars
}
const fallen = { way: [1, 0, 0] as Vec }
/** Where the hips were in every place that is kept. */
const hips = (data: Float32Array) =>
  Array.from({ length: data.length / 12 }, (_, i) => data.subarray(i * 12, i * 12 + 12)).flatMap(place =>
    place[11] ? [place[4]!] : []
  )

it("the grass stays down wherever a body has come along, and all of it stands up for a new ride", () => {
  const data = new Float32Array(48 * 12)
  const follow = trail(data)
  expect(follow(lying(0), null)).toBe(false)
  for (let x = 0; x <= 12; x += 0.13) {
    follow(lying(x), fallen)
    const kept = hips(data)
    expect(kept.at(-1)).toBeCloseTo(x)
    kept.slice(1).forEach((at, i) => expect(at - kept[i]!).toBeLessThan(0.5))
    expect(kept[0]).toBeLessThan(0.4)
  }
  expect(follow(lying(12), null)).toBe(true)
  expect(hips(data)).toEqual([])
  expect(follow(lying(12), null)).toBe(false)
})

it("a place holds the head, the hips and the middle of both feet, and the way he went", () => {
  const data = new Float32Array(48 * 12)
  trail(data)(lying(5), fallen)
  const place = [5, 0.25, -0.8, 1, 5, 0.2, 0, 0, 5, 0.2, 0.9, 1]
  place.forEach((n, i) => expect(data[i]).toBeCloseTo(n))
})

it("a long way down forgets its beginning and nothing else", () => {
  const data = new Float32Array(48 * 12)
  const follow = trail(data)
  for (let i = 0; i <= 300; i++) follow(lying(i / 5), fallen)
  const kept = hips(data).sort((a, b) => a - b)
  expect(kept).toHaveLength(48)
  expect(kept.at(-1)).toBeCloseTo(60)
  expect(60 - kept[0]!).toBeGreaterThan(14)
  kept.slice(1).forEach((at, i) => expect(at - kept[i]!).toBeLessThan(0.5))
})
