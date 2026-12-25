import { plate, ribbon, write, type Builder } from "./lettering.ts"
import { builder, Kind, type Mesh, type Surface, type Vec } from "./mesh.ts"

// What stands beside a road, each around its own foot. The rider comes from +Z and looks along -Z.

const wood: Surface = { color: [0.62, 0.55, 0.47], rough: 0.9, kind: Kind.bark }
const tarred: Surface = { color: [0.19, 0.155, 0.125], rough: 0.9, kind: Kind.bark }
const zinc: Surface = { color: [0.42, 0.43, 0.44], rough: 0.5, kind: Kind.metal }
const iron: Surface = { color: [0.09, 0.085, 0.08], rough: 0.6, kind: Kind.metal }
const yellow: Surface = { color: [0.86, 0.46, 0.02], rough: 0.4, kind: Kind.paint }
const white: Surface = { color: [0.74, 0.73, 0.7], rough: 0.45, kind: Kind.paint }
const black: Surface = { color: [0.018, 0.018, 0.02], rough: 0.5, kind: Kind.paint }
const china: Surface = { color: [0.3, 0.27, 0.24], rough: 0.2, kind: Kind.paint }

/** Where wires hang on a pole: metres to the side, height above the foot, and their radius. */
export const hooks = [
  [-1.12, 9.72, 0.011],
  [-0.42, 9.72, 0.011],
  [0.42, 9.72, 0.011],
  [1.12, 9.72, 0.011],
  [0.17, 7.35, 0.02],
  [-0.17, 6.95, 0.014]
] as const

const bell = [[0.012, 0], [0.012, 0.05], [0.045, 0.06], [0.055, 0.09], [0.03, 0.11], [0.05, 0.13], [0.03, 0.17], [0, 0.18]] as const
const can = [[0, 0], [0.24, 0.01], [0.24, 0.85], [0.2, 0.9], [0, 0.93]] as const

/** A wooden power pole. Some carry the drum that feeds a house. */
export function pole(drum: boolean): Mesh {
  const mesh = builder()
  const levels = [-0.6, 0, 1.5, 4, 7, 10.2]
  mesh.tube(levels.map((y): Vec => [0, y, 0]), i => 0.165 - 0.0055 * Math.max(0, levels[i]!), 10, tarred)
  mesh.lathe([0, 10.2, 0], [[0.11, 0], [0.09, 0.04], [0, 0.06]], 10, tarred)
  mesh.box([0, 9.5, 0.14], [2.5, 0.115, 0.095], tarred)
  for (const side of [-1, 1]) mesh.tube([[side * 0.72, 9.46, 0.1], [side * 0.05, 8.85, 0.13]], () => 0.014, 4, zinc)
  for (const [x, y] of hooks.slice(0, 4)) {
    mesh.lathe([x, y - 0.17, 0.14], bell, 8, china)
  }
  for (const [x, y] of hooks.slice(4)) mesh.box([x * 0.75, y, 0], [0.1, 0.07, 0.07], iron)
  mesh.tube([[0.155, 0, 0.03], [0.14, 4, 0.03], [0.12, 6.9, 0.03]], () => 0.012, 4, iron)
  if (drum) {
    mesh.lathe([0.05, 7.75, 0.42], can, 14, { ...zinc, color: [0.3, 0.31, 0.31] })
    for (const x of [-0.05, 0.15]) {
      mesh.lathe([x, 8.66, 0.42], [[0.03, 0], [0.045, 0.06], [0.02, 0.2], [0, 0.21]], 6, china)
    }
    mesh.tube([[0.15, 8.87, 0.42], [0.35, 9.2, 0.3], [0.42, 9.6, 0.14]], () => 0.009, 3, iron)
    mesh.box([0, 8.1, 0.22], [0.12, 0.5, 0.14], iron)
  }
  return mesh.build()
}

const diamond = (r: number) => [[0, -r], [r, 0], [0, r], [-r, 0]] as const
const board = (w: number, h: number, y = 0) => [[-w, y - h], [w, y - h], [w, y + h], [-w, y + h]] as const

/** A sign on its post: `draw` paints the front, which lies 2 mm before the plate at z = 0. */
function sign(
  shape: readonly (readonly [number, number])[],
  round: number,
  height: number,
  face: Surface,
  draw: (mesh: Builder) => void
): Mesh {
  const mesh = builder()
  plate(mesh, shape, round, 0, face)
  plate(mesh, shape, round, -0.004, zinc, true)
  draw(mesh)
  const whole = builder()
  whole.place(mesh.build(), [0, height, 0.055])
  whole.box([0, (height + 0.3 - 0.5) / 2, 0], [0.09, height + 0.3 + 0.5, 0.09], wood)
  return whole.build()
}

/** How a road goes on after a warning: one bend, or a bend that is followed by its opposite. */
export type Warning = "bend" | "winding"

/** A yellow diamond with an arrow that shows the bend ahead. `side` is 1 when it goes right. */
export function warning(kind: Warning, side: number, advice: "25" | "30" | null): Mesh {
  const path = kind === "bend"
    ? ([[-0.13, -0.3], [-0.13, -0.08], [-0.1, 0.04], [-0.02, 0.12], [0.1, 0.15]] as const)
    : ([[-0.09, -0.34], [-0.09, -0.24], [-0.05, -0.15], [0.05, -0.06], [0.09, 0.02], [0.08, 0.1], [0.03, 0.17]] as const)
  const tip = path.at(-1)!
  const last = path.at(-2)!
  const long = Math.hypot(tip[0] - last[0], tip[1] - last[1])
  const [wx, wy] = [(tip[0] - last[0]) / long, (tip[1] - last[1]) / long]
  const at = (ahead: number, aside: number) =>
    [(tip[0] + wx * ahead - wy * aside) * side, tip[1] + wy * ahead + wx * aside] as const
  return sign(diamond(0.6), 0.07, 2.35, yellow, mesh => {
    const rim = [...diamond(0.535), [0, -0.535], [0.535, 0]] as const
    for (let i = 0; i < 4; i++) ribbon(mesh, [rim[i]!, rim[i + 1]!], 0.022, 0.002, black)
    ribbon(mesh, path.map(([x, y]) => [x * side, y] as const), 0.085, 0.002, black)
    const head = [at(-0.02, 0.12), at(-0.02, -0.12), at(0.19, 0)]
    const [a, b, c] = head.map(([x, y]) => mesh.vertex([x, y, 0.002], [0, 0, 1], black))
    if (side > 0) mesh.triangle(b!, c!, a!)
    else mesh.triangle(a!, c!, b!)
    if (!advice) return
    plate(mesh, board(0.25, 0.2, -0.86), 0.03, 0, yellow)
    plate(mesh, board(0.25, 0.2, -0.86), 0.03, -0.004, zinc, true)
    write(mesh, advice, [0, -0.86, 0.002], 0.24, black, 0.18)
  })
}

export function speedLimit(): Mesh {
  return sign(board(0.38, 0.48), 0.05, 2.2, white, mesh => {
    const [w, h] = [0.345, 0.445]
    const corners = [[-w, -h], [w, -h], [w, h], [-w, h]] as const
    corners.forEach((corner, i) => ribbon(mesh, [corner, corners[(i + 1) % 4]!], 0.016, 0.002, black))
    write(mesh, "SPEED", [0, 0.32, 0.002], 0.11, black)
    write(mesh, "LIMIT", [0, 0.15, 0.002], 0.11, black)
    write(mesh, "40", [0, -0.17, 0.002], 0.38, black, 0.18)
  })
}

/** A board on the outside of a tight bend that points the way it goes. */
export function chevron(side: number): Mesh {
  return sign(board(0.3, 0.38), 0.03, 1.35, yellow, mesh => {
    ribbon(mesh, [[-0.13 * side, 0.27], [0.13 * side, 0], [-0.13 * side, -0.27]], 0.15, 0.002, black)
  })
}

/** A white post with a black band and a reflector, so that the edge of the road shows at dusk. */
export function marker(): Mesh {
  const mesh = builder()
  mesh.box([0, 0.34, 0], [0.11, 1.08, 0.035], { ...white, rough: 0.6 })
  mesh.box([0, 0.72, 0], [0.114, 0.2, 0.039], black)
  const amber: Surface = { color: [0.9, 0.38, 0.08], rough: 0.12, kind: Kind.paint }
  for (const z of [-0.021, 0.021]) mesh.box([0, 0.72, z], [0.045, 0.14, 0.006], amber)
  return mesh.build()
}

export function railPost(): Mesh {
  const mesh = builder()
  mesh.box([-0.17, 0.12, 0], [0.16, 1.24, 0.2], wood)
  mesh.box([-0.045, 0.58, 0], [0.1, 0.34, 0.15], wood)
  return mesh.build()
}

export const fenceWires = [0.42, 0.78, 1.14] as const
export function fencePost(stout: boolean): Mesh {
  const mesh = builder()
  const r = stout ? 0.075 : 0.045
  mesh.tube([[0, -0.3, 0], [0.01, 0.6, 0], [0, 1.26, 0.01]], i => r * (1 - 0.06 * i), 6, wood)
  mesh.lathe([0, 1.26, 0.01], [[r * 0.88, 0], [r * 0.6, 0.012], [0, 0.014]], 6, { color: [0.3, 0.255, 0.2], rough: 0.95 })
  return mesh.build()
}

/** Two masts with a banner between them, `half` metres from the middle to each mast. */
export function gate(half: number): Mesh {
  const mesh = builder()
  const top = 5.7
  for (const x of [-half, half]) {
    for (const [dx, dz] of [[-0.17, -0.17], [0.17, -0.17], [0.17, 0.17], [-0.17, 0.17]] as const) {
      mesh.tube([[x + dx, -1.4, dz], [x + dx, top, dz]], () => 0.026, 6, zinc)
    }
    for (let y = 0; y < top - 0.3; y += 0.45) {
      const flip = Math.round(y / 0.45) % 2 ? -1 : 1
      for (const side of [-0.17, 0.17]) {
        const lean = 0.17 * flip
        mesh.tube([[x - lean, y, side], [x + lean, y + 0.45, side]], () => 0.012, 3, zinc)
        mesh.tube([[x + side, y, -lean], [x + side, y + 0.45, lean]], () => 0.012, 3, zinc)
      }
    }
  }
  for (const [y, z] of [[top - 0.1, -0.12], [top - 0.1, 0.12], [top - 1.35, 0]] as const) {
    mesh.tube([[-half, y, z], [half, y, z]], () => 0.03, 6, zinc)
  }
  const [low, high] = [top - 1.32, top - 0.12]
  const cloth: Surface = { color: [0.78, 0.75, 0.7], rough: 0.85 }
  const ember: Surface = { color: [0.72, 0.13, 0.025], rough: 0.85 }
  const ink: Surface = { ...black, rough: 0.85, kind: Kind.plain }
  const wide = half - 0.24
  for (const back of [false, true]) {
    const z = back ? 0.125 : 0.14
    plate(mesh, [[-wide, low], [wide, low], [wide, high], [-wide, high]], 0.01, z, cloth, back)
    if (back) continue
    plate(mesh, [[-wide, low], [wide, low], [wide, low + 0.13], [-wide, low + 0.13]], 0.005, z + 0.004, ember)
    const cell = (high - low - 0.13) / 5
    for (const side of [-1, 1]) {
      for (let row = 0; row < 5; row++) {
        for (let column = 0; column < 7; column++) {
          if ((row + column) % 2) continue
          const [x, y] = [side * (wide - (column + 0.5) * cell), low + 0.13 + (row + 0.5) * cell]
          const r = cell / 2
          plate(mesh, [[x - r, y - r], [x + r, y - r], [x + r, y + r], [x - r, y + r]], 0.001, z + 0.004, ink)
        }
      }
    }
    write(mesh, "FINISH", [0, (low + high) / 2 + 0.07, z + 0.004], 0.66, ink, 0.19)
  }
  return mesh.build()
}

/** A slim mast with a pennant that streams in the wind along +X. */
export function pennant(): Mesh {
  const mesh = builder()
  mesh.tube([[0, -0.4, 0], [0, 3.6, 0]], i => 0.028 - 0.01 * i, 6, white)
  const rows = Array.from({ length: 9 }, (_, i) => {
    const t = i / 8
    const wave = Math.sin(t * 7) * 0.09 * t
    return [[0.03 + t * 1.5, 3.55 - 0.32 * t, wave], [0.03 + t * 1.5, 2.95 + 0.2 * t, wave * 0.8]] as const
  })
  mesh.sheet(rows, { color: [0.74, 0.15, 0.03], rough: 0.8, sway: 0.03 })
  return mesh.build()
}
