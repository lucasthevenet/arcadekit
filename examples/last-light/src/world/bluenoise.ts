import { random } from "./noise.ts"

/** 64 x 64 thresholds without clumps, made by filling the emptiest place again and again (void and cluster). */
export function blueNoise(size = 64): Uint8Array {
  const count = size * size
  const next = random(7)
  const reach = 6
  const weights: number[] = []
  for (let y = -reach; y <= reach; y++) for (let x = -reach; x <= reach; x++) weights.push(Math.exp(-(x * x + y * y) / 4.5))
  const crowd = new Float32Array(count).map(() => next() * 1e-4)
  const taken = new Uint8Array(count)
  const out = new Uint8Array(count)
  for (let rank = 0; rank < count; rank++) {
    let best = -1
    for (let i = 0; i < count; i++) if (!taken[i] && (best < 0 || crowd[i]! < crowd[best]!)) best = i
    taken[best] = 1
    out[best] = Math.floor((rank / count) * 256)
    const [bx, by] = [best % size, Math.floor(best / size)]
    let k = 0
    for (let y = -reach; y <= reach; y++) {
      for (let x = -reach; x <= reach; x++) crowd[((by + y) & (size - 1)) * size + ((bx + x) & (size - 1))]! += weights[k++]!
    }
  }
  return out
}
