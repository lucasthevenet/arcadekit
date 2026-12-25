import { around, crooked } from "../../growth.ts"
import { add, builder, Kind, type Mesh, type Surface, type Vec } from "../../mesh.ts"
import { random } from "../../noise.ts"

/** A branch that fell years ago: grey, bare, and half in the grass. */
export function deadwood(seed: number): Mesh {
  const r = random(seed)
  const mesh = builder()
  const wood: Surface = { color: [0.52, 0.45, 0.37], rough: 0.95, kind: Kind.bark }
  const spine = crooked(r, [-1.3, 0.06, 0], [1, 0.12, around(r, 0.2)], [1, 0.02, around(r, 0.5)], 2.7, 0.14)
  mesh.tube(spine, i => 0.095 * (1 - 0.14 * i), 7, wood)
  for (let i = 1; i < 6; i++) {
    const side = i % 2 ? 1 : -1
    const out: Vec = [0.7, 0.35 + 0.5 * r(), side * (0.7 + 0.4 * r())]
    const twig = crooked(r, spine[i]!, out, [0.9, 0.1, side * 0.3], 0.5 + 0.8 * r(), 0.25)
    mesh.tube(twig, k => 0.036 * (1 - 0.15 * k), 5, wood)
    if (r() < 0.6) {
      const tip = crooked(r, twig[3]!, add(out, [-0.5, 0.3, 0]), [0.5, 0.4, side * 0.5], 0.35, 0.3)
      mesh.tube(tip, k => 0.014 * (1 - 0.15 * k), 3, wood)
    }
  }
  return mesh.build()
}
