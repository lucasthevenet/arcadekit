/** A square of noise that repeats without a seam. The clouds, the sky and the road read it. */
import { DataTexture, DataUtils, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat } from "three"

const size = 256

/** A number from 0 to 1 for a cell, the same for every cell `period` further on. */
function cell(x: number, y: number, period: number, salt: number) {
  const wrap = (n: number) => ((n % period) + period) % period
  let h = Math.imul(wrap(x) + 1, 374761393) ^ Math.imul(wrap(y) + 1, 668265263) ^ Math.imul(salt + 1, 1274126177)
  h = Math.imul(h ^ (h >>> 13), 1103515245)
  return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32
}

/** Smooth hills between the corners of a grid. */
function hills(x: number, y: number, period: number, salt: number) {
  const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j
  const s = u * u * u * (u * (u * 6 - 15) + 10), t = v * v * v * (v * (v * 6 - 15) + 10)
  const at = (dx: number, dy: number) => cell(i + dx, j + dy, period, salt)
  return (at(0, 0) * (1 - s) + at(1, 0) * s) * (1 - t) + (at(0, 1) * (1 - s) + at(1, 1) * s) * t
}

/** Round heads packed side by side, which is what a cloud looks like from above. */
function heads(x: number, y: number, period: number, salt: number) {
  const i = Math.floor(x), j = Math.floor(y)
  let nearest = 2
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      const px = i + dx + cell(i + dx, j + dy, period, salt), py = j + dy + cell(i + dx, j + dy, period, salt + 7)
      nearest = Math.min(nearest, (px - x) ** 2 + (py - y) ** 2)
    }
  }
  return Math.max(0, 1 - nearest)
}

/** Add ever finer and fainter copies of a pattern. */
function octaves(pattern: typeof hills, x: number, y: number, period: number, count: number) {
  let sum = 0, weight = 0
  for (let octave = 0; octave < count; octave++) {
    const scale = 2 ** octave
    sum += pattern(x * period * scale, y * period * scale, period * scale, octave) / scale
    weight += 1 / scale
  }
  return sum / weight
}

/** Red holds hills, green cloud heads and blue fine grain. */
export function noise(): DataTexture {
  const data = new Uint16Array(size * size * 4)
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = i / size, y = j / size
      const texel = [octaves(hills, x, y, 4, 5), octaves(heads, x, y, 5, 4), octaves(hills, x, y, 32, 3)]
      texel.forEach((value, channel) => { data[(j * size + i) * 4 + channel] = DataUtils.toHalfFloat(value) })
    }
  }
  const texture = new DataTexture(data, size, size, RGBAFormat, HalfFloatType)
  texture.wrapS = texture.wrapT = RepeatWrapping
  texture.magFilter = LinearFilter
  texture.minFilter = LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.needsUpdate = true
  return texture
}
