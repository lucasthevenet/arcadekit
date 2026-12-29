/** Fingerprints of the noise. Node and the browser both have to find the same ones. */
import { Noise } from "arcadekit/math"
import { print } from "./follow.browser.ts"

/** 50,000 samples, with seeds of every size, places near and far, and 1 to 7 octaves. */
function sampled(noise: Noise.Sample, dimensions: number) {
  const all = print()
  let r = 1
  const random = () => (r = Math.imul(r, 1664525) + 1013904223 >>> 0) / 2 ** 32
  for (let i = 0; i < 50_000; i++) {
    const seed = i % 3 === 0 ? i : Math.floor((random() - 0.5) * 2 ** 53), far = [10, 1e4, 1e7, 1e12][i % 4]!
    const pattern = { size: 0.5 + random() * 300, octaves: 1 + i % 7 }
    const x = (random() - 0.5) * far, y = (random() - 0.5) * far, z = (random() - 0.5) * far
    all.add(dimensions === 1 ? noise(seed, pattern, x) : dimensions === 2 ? noise(seed, pattern, x, y) : noise(seed, pattern, x, y, z))
  }
  return all.text
}
/** Every engine has to find these, in every version. Other bits move the ground under every old save. */
export const expected = { simplex: ["981bc710", "5e7f2e5e", "89866b6c"], value: ["437ff940", "6f29b84d", "36dddee5"] }
export const found = () => ({
  simplex: [1, 2, 3].map(n => sampled(Noise.simplex, n)), value: [1, 2, 3].map(n => sampled(Noise.value, n))
})
