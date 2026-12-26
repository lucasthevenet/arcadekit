import { mix } from "../../../road/road.ts"
import { around, crooked, type Frame, type Limb, type Pad } from "../../growth.ts"
import { add, scale, sub, type Vec } from "../../mesh.ts"
import { random } from "../../noise.ts"

/**
 * A cypress that has stood in the wind from the sea all its life: a leaning trunk and flat layers of green. The wind
 * blows along +X.
 */
export function cypress(seed: number): Frame {
  const r = random(seed)
  const height = 5.6 + 2.2 * r()
  const trunk = crooked(r, [0, -0.3, 0], [0.12, 1, 0], [0.75, 1, around(r, 0.15)], height * 0.95, 0.16)
  const limbs: Limb[] = [{ path: trunk, thick: 0.24 + 0.05 * r() }]
  const pads: Pad[] = []
  const pad = (at: Vec, size: number, thick = 0.42) =>
    pads.push({ at, size: [size * (1.15 + 0.35 * r()), size * (thick + 0.12 * r()), size * (0.85 + 0.3 * r())] })
  const count = 11
  for (let i = 0; i < count; i++) {
    const t = 0.32 + (0.66 * i) / (count - 1)
    const at = Math.min(trunk.length - 2, Math.floor(t * (trunk.length - 1)))
    const start = add(trunk[at]!, scale(sub(trunk[at + 1]!, trunk[at]!), t * (trunk.length - 1) - at))
    const angle = i * 2.4 + around(r, 0.4)
    const out: Vec = [Math.cos(angle) + 0.5, 0.5, Math.sin(angle)]
    const length = mix(2.3, 0.9, i / count) * (0.75 + 0.5 * r())
    const path = crooked(r, start, out, [out[0] + 0.5, 0.2, out[2] * 0.8], length, 0.2)
    limbs.push({ path, thick: mix(0.1, 0.05, i / count) })
    pad(add(path.at(-1)!, [0, 0.15, 0]), mix(1.2, 0.95, i / count))
    pad(add(path[3]!, [0, 0.25, around(r, 0.4)]), 0.85, 0.55)
  }
  pad(add(trunk.at(-1)!, [0.2, 0.15, 0]), 1.35)
  pad(add(trunk.at(-1)!, [1.1, -0.1, around(r, 0.5)]), 1.05)
  pad(add(trunk[4]!, [0.1, 0.2, 0]), 1.2, 0.7)
  return { limbs, pads, heart: { at: [trunk[4]![0] + 0.3, height * 0.62, 0], size: [3, height * 0.45, 2.6] } }
}
