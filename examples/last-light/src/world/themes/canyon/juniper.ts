import { around, crooked, type Frame, type Limb, type Pad } from "../../growth.ts"
import { add, type Vec } from "../../mesh.ts"
import { random } from "../../noise.ts"

/**
 * A small tree that has fought for water on the rim of the rock: a few twisted stems, bare for a long way, and flat
 * tufts of green at the ends. Without leaves it is one that lost.
 */
export function juniper(seed: number, alive: boolean): Frame {
  const r = random(seed)
  const limbs: Limb[] = []
  const pads: Pad[] = []
  const tuft = (at: Vec, size: number) =>
    pads.push({ at, size: [size * (0.95 + 0.4 * r()), size * (0.5 + 0.2 * r()), size * (0.85 + 0.35 * r())] })
  const stems = 2 + Math.floor(2 * r())
  const start = r() * 6.28
  for (let i = 0; i < stems; i++) {
    const angle = start + (i / stems) * 2 * Math.PI + around(r, 0.7)
    const lean = 0.3 + 0.55 * r()
    const [x, z] = [Math.cos(angle), Math.sin(angle)]
    const length = 2.5 + 1.5 * r()
    const [from, end]: [Vec, Vec] = [[x * 0.1, -0.4, z * 0.1], [x * lean * 1.3, 0.8, z * lean * 1.3]]
    const stem = crooked(r, from, [x * lean, 1, z * lean], end, length, 0.42)
    limbs.push({ path: stem, thick: 0.12 + 0.07 * r() })
    for (let k = 0; k < 4; k++) {
      const turn = angle + around(r, 1.9)
      const [a, b] = [Math.cos(turn), Math.sin(turn)]
      const reach = (k < 3 ? 0.9 : 0.6) + 1.1 * r()
      const limb = crooked(r, stem[Math.min(6, 3 + k)]!, [a, 0.3 + 0.7 * r(), b], [a * 0.8, 0.45, b * 0.8], reach, 0.45)
      limbs.push({ path: limb, thick: 0.05 })
      if (!alive) {
        const twig = crooked(r, limb[3]!, [b, 0.6, -a], [b * 0.6, 0.9, -a * 0.6], 0.7, 0.5)
        limbs.push({ path: twig, thick: 0.02 })
        continue
      }
      tuft(add(limb.at(-1)!, [0, 0.08, 0]), 0.6 + 0.4 * r())
      if (r() < 0.6) tuft(add(limb[3]!, [around(r, 0.2), 0.2, around(r, 0.2)]), 0.4 + 0.25 * r())
    }
    if (alive) tuft(add(stem.at(-1)!, [0, 0.15, 0]), 0.75 + 0.3 * r())
  }
  return { limbs, pads, heart: { at: [0, 2.9, 0], size: [2.6, 1.9, 2.6] } }
}
