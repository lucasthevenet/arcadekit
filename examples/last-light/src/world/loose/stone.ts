import { add, builder, cross, dot, Kind, scale, sub, unit, type Mesh, type Vec } from "../mesh.ts"
import { noise, random } from "../noise.ts"

const points = 160

/** A stone, enough points of its outline to know on which corner it stands, and the ways its flat sides look. */
export interface Stone {
  readonly mesh: Mesh
  readonly corners: readonly Vec[]
  readonly flats: readonly Vec[]
}

/** A block that broke out of a slope and lost its corners on the way: a ball of radius 1 with flats split off. */
export function stone(seed: number): Stone {
  const mesh = builder()
  const dice = random(seed * 977 + 5)
  const flats = Array.from({ length: 11 }, () => {
    const n = unit([dice() * 2 - 1, dice() * 2 - 1, dice() * 2 - 1])
    return { n, at: 0.72 + 0.2 * dice() }
  })
  const stretch: Vec = [1.08, 0.84 + 0.12 * dice(), 0.92 + 0.12 * dice()]
  const surface = (way: Vec): Vec => {
    let r = 1.05
    for (const { n, at } of flats) {
      const facing = dot(way, n)
      if (facing > 0.05) r = Math.min(r, at / facing)
    }
    const grain = 0.05 * noise(way[0] * 3 + seed, way[1] * 3, way[2] * 3) + 0.022 * noise(way[0] * 9, way[1] * 9 + seed, way[2] * 9)
    return way.map((c, i) => c * (r + grain) * stretch[i]!) as unknown as Vec
  }
  // Six sides of a cube, blown up to a ball.
  const steps = 14
  for (const axis of [0, 1, 2] as const) {
    for (const side of [1, -1]) {
      const rows = Array.from({ length: steps + 1 }, (_, r) =>
        Array.from({ length: steps + 1 }, (_, c): Vec => {
          const way: [number, number, number] = [0, 0, 0]
          way[axis] = side
          way[(axis + 1) % 3] = Math.tan(((c / steps) * 2 - 1) * (Math.PI / 4)) * side
          way[(axis + 2) % 3] = Math.tan(((r / steps) * 2 - 1) * (Math.PI / 4))
          return unit(way)
        })
      )
      const normal = (r: number, c: number): Vec => {
        const way = rows[r]![c]!
        const e = 0.02
        const t = unit(cross(way, Math.abs(way[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]))
        const u = cross(way, t)
        const slope = (d: Vec) => sub(surface(unit(add(way, scale(d, e)))), surface(unit(add(way, scale(d, -e)))))
        return unit(cross(slope(t), slope(u)))
      }
      mesh.sheet(rows.map(row => row.map(surface)), { color: [0.37, 0.31, 0.245], rough: 0.9, kind: Kind.rock }, { normal })
    }
  }
  const corners = Array.from({ length: points }, (_, i) => {
    const y = 1 - (2 * i + 1) / points
    const [out, angle] = [Math.sqrt(1 - y * y), i * 2.39996]
    return surface([Math.cos(angle) * out, y, Math.sin(angle) * out])
  })
  const sides = flats.map(({ n }) => unit([n[0] / stretch[0], n[1] / stretch[1], n[2] / stretch[2]]))
  return { mesh: mesh.build(), corners, flats: sides }
}
