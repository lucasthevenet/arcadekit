import { mix } from "../../../road/road.ts"
import { around, crooked, type Frame, type Limb, type Pad } from "../../growth.ts"
import { add, sub, type Vec } from "../../mesh.ts"
import { random } from "../../noise.ts"

/** A path from one place to another that sags, or bows up where `bow` is above 0, and wanders on its way. */
function bough(r: () => number, start: Vec, end: Vec, bow: number): Vec[] {
  const long = Math.hypot(...sub(end, start))
  return Array.from({ length: 6 }, (_, i): Vec => {
    const t = i / 5
    const off = Math.sin(Math.PI * t) * long
    return [
      mix(start[0], end[0], t) + around(r, 0.1) * off,
      mix(start[1], end[1], t) + (bow + around(r, 0.08)) * off,
      mix(start[2], end[2], t) + around(r, 0.1) * off
    ]
  })
}

/**
 * A live oak: a short trunk that leans away from the sea along +X and forks low, and a broad, dark crown that nearly
 * closes, with a few windows in it.
 */
export function oak(seed: number): Frame {
  const r = random(seed)
  const height = 5.8 + 1.8 * r()
  const wide = 2.9 + 0.8 * r()
  const way: Vec = [0.45, 1, around(r, 0.3)]
  const trunk = crooked(r, [0, -0.3, 0], way, [0.3, 1, around(r, 0.4)], 1.5 + 0.7 * r(), 0.2)
  const limbs: Limb[] = [{ path: trunk, thick: 0.29 + 0.07 * r() }]
  const top = trunk.at(-1)!
  const middle: Vec = [top[0] + 0.5, height * 0.62, top[2]]
  const mains = Array.from({ length: 6 }, (_, i) => {
    const angle = (i / 6) * 2 * Math.PI + around(r, 0.35)
    const reach = wide * (0.5 + 0.25 * r())
    const end: Vec = [
      middle[0] + Math.cos(angle) * reach, middle[1] + height * (0.02 + 0.2 * r()), middle[2] + Math.sin(angle) * reach
    ]
    const path = bough(r, trunk[4 + (i % 2)]!, end, -0.1)
    limbs.push({ path, thick: 0.15 })
    return path
  })
  const pads: Pad[] = []
  const count = 34
  for (let i = 0; i < count; i++) {
    // Cushions wind down over the dome. The last few fill its middle.
    const inner = i >= 28
    const y = inner ? around(r, 0.3) : 1 - (1.5 * (i + 0.5)) / 28
    const angle = i * 2.39996 + around(r, 0.35)
    const out = (inner ? 0.4 : 0.86 + 0.2 * r()) * Math.sqrt(1 - y * y)
    if (!inner && r() < 0.09) continue
    const at: Vec = [
      middle[0] + Math.cos(angle) * out * wide, middle[1] + y * height * 0.34, middle[2] + Math.sin(angle) * out * wide
    ]
    const size = (inner ? 1.15 : 0.72) + 0.36 * r()
    pads.push({ at, size: [size * (1 + 0.25 * r()), size * (0.62 + 0.2 * r()), size * (1 + 0.25 * r())] })
    const main = mains[Math.floor((((angle / (2 * Math.PI)) % 1) + 1) * 6 + 0.5) % 6]!
    if (!inner) limbs.push({ path: bough(r, main[3]!, add(at, [0, -0.1, 0]), 0.08), thick: 0.05 })
  }
  return { limbs, pads, heart: { at: middle, size: [wide, height * 0.36, wide] } }
}
