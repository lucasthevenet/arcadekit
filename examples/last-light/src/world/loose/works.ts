import type { Course } from "../../road/courses.ts"
import { place } from "../../road/road.ts"
import { lay, spin, type Builder, type Flat } from "../car/block.ts"
import { add, builder, cross, Kind, scale, unit, type Mesh, type Surface, type Vec } from "../mesh.ts"
import { upright, type Copy } from "../solid.ts"

const orange: Surface = { color: [0.62, 0.11, 0.012], rough: 0.55 }
const pale: Surface = { color: [0.74, 0.72, 0.67], rough: 0.38 }
const black: Surface = { color: [0.02, 0.02, 0.022], rough: 0.6 }
const tin: Surface = { color: [0.3, 0.3, 0.29], rough: 0.45, kind: Kind.metal }

const coneHeight = 0.72

/**
 * Where the boards stand, in metres from the first cone and to the right of the middle of the road, half of their width,
 * and the radians by which they are turned.
 */
export const boards = {
  sign: { s: -16, u: 4.75, half: 0.64, turn: -0.12 },
  barrier: { s: 2.2, u: 4.4, half: 0.78, turn: 0.1 }
} as const
/** One of the boards of roadworks that begin `works` metres along the road. */
export function boardAt({ road, profile }: Course, works: number, board: keyof typeof boards): Copy {
  const { u, turn } = boards[board]
  const s = works + boards[board].s
  return upright(place(road, s, u, profile(s, u)), road.at(s).heading + turn)
}

/** A road cone around its own middle, a little bleached by its summers outside. */
export function cone(): Mesh {
  const mesh = builder()
  const low = -coneHeight / 2
  lay(mesh, { low: [-0.18, low, -0.18], high: [0.18, low + 0.035, 0.18], radius: 0.014, grain: 0.2 }, black)
  const radius = (h: number) => 0.128 - 0.143 * h
  const ring = (h: number, lift = 0): Flat => [radius(h) + lift, low + h]
  const round = 28
  const up: Vec = [0, 1, 0]
  // The tip is open, and one sees a little way into it.
  const tip = low + 0.712
  const profile: readonly Flat[] = [
    [0.15, low + 0.03], [0.146, low + 0.05], ring(0.075), ring(0.3), ring(0.5), ring(0.69),
    [0.026, tip], [0.018, tip + 0.008], [0.012, tip], [0.012, tip - 0.112]
  ]
  spin(mesh, [0, 0, 0], up, profile, round, orange)
  // Two sleeves that throw light back.
  for (const [a, b] of [[0.27, 0.41], [0.47, 0.545]] as const) {
    spin(mesh, [0, 0, 0], up, [ring(a, 0), ring(a, 0.0025), ring(b, 0.0025), ring(b, 0)], round, pale)
  }
  return mesh.build()
}

/** A flat shape a hair above a board. `at` maps the board's own metres to the world. */
function decal(mesh: Builder, at: (p: Flat) => Vec, n: Vec, points: readonly Flat[], surface: Surface) {
  const ids = points.map(p => mesh.vertex(at(p), n, surface))
  for (let i = 1; i < ids.length - 1; i++) mesh.triangle(ids[0]!, ids[i]!, ids[i + 1]!)
}
const disc = ([x, y]: Flat, r: number): readonly Flat[] =>
  Array.from({ length: 18 }, (_, i): Flat => [x + Math.cos((i / 9) * Math.PI) * r, y + Math.sin((i / 9) * Math.PI) * r])
/** A thick line with square ends. */
const stroke = ([ax, ay]: Flat, [bx, by]: Flat, width: number): readonly Flat[] => {
  const size = Math.hypot(bx - ax, by - ay)
  const [nx, ny] = [(-(by - ay) / size) * width * 0.5, ((bx - ax) / size) * width * 0.5]
  return [[ax - nx, ay - ny], [bx - nx, by - ny], [bx + nx, by + ny], [ax + nx, ay + ny]]
}

/** An orange diamond on a folding stand. Its picture looks towards +Z, where the riders come from. */
export function sign(): Mesh {
  const mesh = builder()
  const center: Vec = [0, 1.18, 0]
  const lean = 0.1
  const n: Vec = [0, Math.sin(lean), Math.cos(lean)]
  const up = cross(n, [1, 0, 0])
  const on = (lift: number) => ([x, y]: Flat): Vec => add(center, add([x, 0, 0], add(scale(up, y), scale(n, lift))))
  const diamond = (r: number): readonly Flat[] => {
    // Cut the four corners round.
    const c = 0.06
    const [far, near] = [r - c * 0.35, r - c]
    return [
      [near, -c], [far, 0], [near, c], [c, near], [0, far], [-c, near],
      [-near, c], [-far, 0], [-near, -c], [-c, -near], [0, -far], [c, -near]
    ]
  }
  decal(mesh, on(0), n, diamond(0.64), orange)
  decal(mesh, on(-0.004), scale(n, -1), diamond(0.64).slice().reverse(), tin)
  decal(mesh, on(0.0015), n, diamond(0.605), black)
  decal(mesh, on(0.003), n, diamond(0.58), orange)
  // Somebody bends over a shovel beside a heap of gravel.
  const ink = (points: readonly Flat[]) => decal(mesh, on(0.0045), n, points, black)
  ink(disc([-0.02, 0.235], 0.052))
  ink(stroke([-0.03, 0.17], [-0.13, -0.02], 0.085))
  ink(stroke([-0.12, 0], [-0.045, -0.13], 0.055))
  ink(stroke([-0.05, -0.115], [-0.075, -0.27], 0.046))
  ink(stroke([-0.13, 0], [-0.185, -0.14], 0.055))
  ink(stroke([-0.18, -0.125], [-0.24, -0.27], 0.046))
  ink(stroke([-0.03, 0.15], [0.055, 0.03], 0.036))
  ink(stroke([0.0, 0.1], [0.125, -0.13], 0.02))
  ink([[0.1, -0.12], [0.145, -0.1], [0.185, -0.19], [0.135, -0.2]])
  ink([[0.08, -0.27], [0.34, -0.27], [0.27, -0.17], [0.215, -0.135], [0.15, -0.19]])

  const foot = add(center, scale(up, -0.62))
  mesh.tube([add(foot, scale(n, -0.03)), add(center, add(scale(up, 0.6), scale(n, -0.03)))], () => 0.016, 6, tin)
  for (const [x, z] of [[-0.55, -0.32], [0.55, -0.32], [-0.55, 0.34], [0.55, 0.34]] as const) {
    mesh.tube([add(foot, [0, 0.02, -0.03]), [x, 0.012, z]], () => 0.014, 6, tin)
  }
  // Flags on wires above it.
  const flag: Surface = { color: [0.72, 0.13, 0.015], rough: 0.9, sway: 0.25 }
  for (const side of [-1, 1]) {
    const root = add(center, scale(up, 0.58))
    const tip = add(root, [side * 0.27, 0.42, 0])
    mesh.tube([root, tip], () => 0.006, 5, pale)
    const rows = Array.from({ length: 6 }, (_, i) =>
      Array.from({ length: 6 }, (_, k): Vec => {
        const out = (k / 5) * 0.3
        return add(tip, [side * (out - i * 0.028), -i * 0.05 - out * 0.35, 0.03 * Math.sin(k * 1.6 + i * 0.7) * (k / 5)])
      })
    )
    mesh.sheet(rows, flag)
  }
  return mesh.build()
}

/** Two striped planks on trestles, with a lamp that nobody has switched on yet. */
export function barrier(): Mesh {
  const mesh = builder()
  const [half, thick] = [0.78, 0.02]
  for (const [y, height] of [[0.88, 0.2], [0.5, 0.2]] as const) {
    lay(mesh, { low: [-half, y - height / 2, -thick], high: [half, y + height / 2, thick], radius: 0.004, grain: 1 }, pale)
    for (const side of [1, -1]) {
      const at = ([x, h]: Flat): Vec => [x * side, y + h, (thick + 0.0015) * side]
      const cut = (x: number) => Math.min(half - 0.004, Math.max(-half + 0.004, x))
      const h = height / 2 - 0.004
      for (let x = -half - height; x < half; x += 0.3) {
        const [a, b, c, d] = [x, x + 0.15, x + 0.15 + height, x + height]
        if (cut(b) === cut(a) && cut(c) === cut(d)) continue
        // Where a stripe runs off the end of a plank its corner is cut straight.
        const points: Flat[] = [[a, -h], [b, -h], [c, h], [d, h]]
        decal(mesh, at, [0, 0, side], trimmed(points, half - 0.004), orange)
      }
    }
  }
  for (const x of [-0.6, 0.6]) {
    for (const z of [-1, 1]) mesh.tube([[x, 1.02, z * 0.03], [x, 0, z * 0.33]], () => 0.02, 4, pale)
    mesh.tube([[x, 0.22, -0.27], [x, 0.22, 0.27]], () => 0.012, 5, tin)
  }
  spin(mesh, [-0.6, 1.02, 0], unit([0, 1, 0]), [[0.05, 0], [0.05, 0.07], [0.02, 0.09]], 12, black)
  const amber: Surface = { color: [0.7, 0.24, 0.02], rough: 0.2, kind: Kind.paint }
  spin(mesh, [-0.6, 1.17, -0.035], [0, 0, 1], [[0.02, 0], [0.078, 0.008], [0.085, 0.03], [0.078, 0.055], [0.0005, 0.07]], 20, amber)
  return mesh.build()
}

/** Cut a convex shape at both ends of a plank. */
function trimmed(points: readonly Flat[], half: number) {
  let kept = points
  for (const side of [1, -1]) {
    kept = kept.flatMap((p, i): readonly Flat[] => {
      const q = kept[(i + 1) % kept.length]!
      const [inside, next] = [p[0] * side <= half, q[0] * side <= half]
      const t = (half * side - p[0]) / (q[0] - p[0])
      const edge: Flat = [half * side, p[1] + (q[1] - p[1]) * t]
      return [...(inside ? [p] : []), ...(inside !== next ? [edge] : [])]
    })
  }
  return kept
}
