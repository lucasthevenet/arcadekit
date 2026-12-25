import { expect, it } from "@effect/vitest"
import { pixels } from "../src/world/pixels.ts"

const scales = [0.6, 0.7, 0.8, 0.9, 1]
const refresh = 1000 / 60

/** Play on a screen that shows a picture 60 times a second. `cost` is the work for a full picture in milliseconds. */
function play(quality: ReturnType<typeof pixels>, seconds: number, cost: number) {
  const shares: number[] = []
  for (let time = 0; time < seconds * 1000; ) {
    const interval = Math.max(1, Math.ceil((cost * quality.resolution() ** 2) / refresh)) * refresh
    quality.sample(interval)
    shares.push(quality.resolution())
    time += interval
  }
  return shares
}
const open = () => pixels({ scales, slow: 22, smooth: 18 })

it("draws fewer pixels while pictures come late, and all of them again once there is room", () => {
  const quality = open()
  expect(play(quality, 5, 40).at(-1)).toBe(0.6)
  expect(play(quality, 60, 10).at(-1)).toBe(1)
})

it("settles on what the graphics card can do and rarely tries for more", () => {
  const quality = open()
  play(quality, 10, 24)
  const shares = play(quality, 120, 24)
  const share = shares.filter(one => one === 0.8).length / shares.length
  expect(share).toBeGreaterThan(0.95)
  expect(shares.filter((one, i) => i > 0 && one > shares[i - 1]!).length).toBeLessThan(8)
})

it("does not mind a single stall", () => {
  const quality = open()
  play(quality, 1, 10)
  quality.sample(3000)
  expect(play(quality, 1, 10).at(-1)).toBe(1)
})
