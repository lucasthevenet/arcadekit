/** Fingerprints of the noise, for any JavaScript engine. In the kit they go into `test/follow.browser.ts` or a file beside it. */
import * as Noise from "./Noise.ts"

/** FNV-1a over the bytes of 50,000 samples, with seeds of every size, places near and far, and 1 to 7 octaves. */
function print(noise: Noise.Sample, dimensions: number) {
  const bits = new DataView(new ArrayBuffer(8))
  let hash = 0x811c9dc5, r = 1
  const random = () => (r = Math.imul(r, 1664525) + 1013904223 >>> 0) / 4294967296
  for (let i = 0; i < 50_000; i++) {
    const seed = i % 3 === 0 ? i : Math.floor((random() - 0.5) * 2 ** 53), far = [10, 1e4, 1e7, 1e12][i % 4]!
    const pattern = { size: 0.5 + random() * 300, octaves: 1 + i % 7 }
    const x = (random() - 0.5) * far, y = (random() - 0.5) * far, z = (random() - 0.5) * far
    bits.setFloat64(0, dimensions === 1 ? noise(seed, pattern, x) : dimensions === 2 ? noise(seed, pattern, x, y) : noise(seed, pattern, x, y, z))
    for (let b = 0; b < 8; b++) hash = Math.imul(hash ^ bits.getUint8(b), 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, "0")
}
export const found = () => ({
  simplex: [1, 2, 3].map(n => print(Noise.simplex, n)), value: [1, 2, 3].map(n => print(Noise.value, n))
})
/** Every engine has to find these. Another one moves the ground under every old save. */
export const expected = { simplex: ["981bc710", "5e7f2e5e", "89866b6c"], value: ["437ff940", "6f29b84d", "36dddee5"] }
