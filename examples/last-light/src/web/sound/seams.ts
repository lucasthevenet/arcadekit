import { mix } from "../../road/road.ts"

// The same numbers as in road.wgsl, which seals these cracks with tar. A tick is heard where the eye sees one pass.
const spacing = 8.7
const fract = (x: number) => x - Math.floor(x)

function throws(joint: number): readonly [number, number] {
  const q = [fract(joint * 0.1031), fract(5 * 0.103), fract(joint * 0.0973)] as const
  const sum = q[0] * (q[1] + 33.33) + q[1] * (q[2] + 33.33) + q[2] * (q[0] + 33.33)
  const [x, y, z] = [q[0] + sum, q[1] + sum, q[2] + sum]
  return [fract((x + y) * z), fract((x + z) * y)]
}

/** The metres between `from` and `to` where wheels at `u` roll over a seam. Not every seam reaches across the road. */
export function seams(from: number, to: number, u: number): readonly number[] {
  const found: number[] = []
  for (let joint = Math.floor(from / spacing) - 1; joint * spacing < to; joint++) {
    const [x, y] = throws(joint)
    if (y < 0.42 || Math.abs(u - (x - 0.5) * 4) > 1.4 + 3 * y) continue
    const bow = Math.sin(u * 1.3 + x * 6) * 0.17 + Math.sin(u * 4.1 + y * 6) * 0.05
    const s = (joint + mix(0.3, 0.7, x)) * spacing + bow
    if (s > from && s <= to) found.push(s)
  }
  return found
}
