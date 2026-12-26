import { smooth } from "../../../road/road.ts"
import { around } from "../../growth.ts"
import { add, builder, Kind, type Mesh, type Surface, type Vec } from "../../mesh.ts"
import { random } from "../../noise.ts"
import type { Detail } from "../../solid.ts"

/** The metres up to which each of three meshes is drawn. */
export type Distances = readonly [near: number, far: number, gone: number]

/** An old trunk in metres: its radius at the height of a head, and its height. */
export interface Trunk {
  readonly seed: number
  readonly thick: number
  readonly tall: number
  /** Whether a fire once ate a cave into its foot. */
  readonly burnt?: boolean
  /** Where it was sawn or broke off. The rest of it is gone. */
  readonly end?: number
}

interface Buttress {
  readonly angle: number
  readonly strong: number
  readonly twist: number
}
/** Radius of a trunk at a height and an angle, and how open that point is to the sky. */
type Skin = (y: number, angle: number) => { readonly radius: number; readonly open: number; readonly soot: number }

const turn = 2 * Math.PI
const decay = (y: number, metres: number) => Math.exp(-Math.max(y, 0) / metres)

/** Ridges that run up from the roots, no two of the same width, and creases between them. */
function buttresses(r: () => number, count: number): readonly Buttress[] {
  const phase = r() * turn
  return Array.from({ length: count }, (_, i) => ({
    angle: phase + ((i + around(r, 0.27)) / count) * turn,
    strong: 0.55 + 0.75 * r(),
    twist: around(r, 0.006)
  }))
}

/** 1 on a ridge and 0 in the crease beside it, and how strong the nearest ridge is. */
function ridge(all: readonly Buttress[], y: number, angle: number): readonly [height: number, strong: number] {
  let left = { away: turn, strong: 1 }
  let right = left
  for (const { angle: own, twist, strong } of all) {
    const away = (((angle - own - twist * y) % turn) + turn) % turn
    if (away < left.away) left = { away, strong }
    if (turn - away < right.away) right = { away: turn - away, strong }
  }
  const near = left.away < right.away ? left : right
  return [1 - ((2 * near.away) / (left.away + right.away)) ** 2.4, near.strong]
}

function skinOf({ seed, thick, tall, burnt }: Trunk): Skin {
  const r = random(seed)
  const roots = buttresses(r, Math.round(6 + thick * 2 + r()))
  const flutes = buttresses(r, 19 + Math.round(4 * r()))
  const scar = r() * turn
  return (y, angle) => {
    const up = Math.max(0, y) / tall
    const taper = (1 - up) ** 0.75 * (1 - 0.12 * smooth(0, 0.2, up)) + 0.02
    const [root, strong] = ridge(roots, y, angle)
    const [flute] = ridge(flutes, y, angle)
    const flare = 0.95 + 0.26 * decay(y, 1.5) + 0.12 * decay(y, 5)
    const folds = (0.13 * decay(y, 6) + 0.055) * (root - 0.6) * strong + 0.022 * (flute - 0.5)
    // Close to the ground the ridges reach out as roots.
    // Below that they go on downwards, since on a slope one sees more of them on one side.
    const spread = (0.5 * decay(y, 0.42) + 0.42 * Math.max(0, -y)) * root ** 2 * strong
    const off = Math.abs(((((angle - scar) % turn) + turn + Math.PI) % turn) - Math.PI)
    const cave = burnt ? smooth(0.62, 0.3, off + 0.14 * Math.max(0, y)) * smooth(4.2, 2.2, y) : 0
    return {
      radius: thick * (taper * (flare + folds) + spread) * (1 - 0.34 * cave),
      open: (0.34 + 0.66 * smooth(0, 0.55, root)) * (0.72 + 0.28 * flute) * (1 - 0.8 * cave),
      soot: cave
    }
  }
}

const rows = [-2.4, -1.1, -0.4, 0, 0.2, 0.45, 0.8, 1.3, 2, 3, 4.4, 6.5, 9.5, 14, 20, 28, 38]
const wood: Vec = [0.5, 0.5, 0.5]

/** The trunk around the Y axis of its mesh, with `sides` faces around and every `skip`th of the rows. */
function trunkMesh(trunk: Trunk, sides: number, skip: number): Mesh {
  const skin = skinOf(trunk)
  const top = trunk.end ?? trunk.tall
  // What lies on the ground has torn its roots off.
  const low = trunk.end === undefined ? -Infinity : -0.4
  const heights = [...rows.filter((y, i) => y >= low && y < top - 1 && i % skip === 0), top]
  const at = (row: number, column: number) => skin(heights[row]!, (column / sides) * turn)
  const surface = (row: number, column: number): Surface => {
    const { open, soot } = at(row, column)
    const shade = 1 - 0.9 * soot
    return { color: [wood[0] * shade, wood[1] * shade, wood[2] * shade], kind: Kind.bark, open }
  }
  const mesh = builder()
  mesh.sheet(
    heights.map((y, row) =>
      Array.from({ length: sides }, (_, column): Vec => {
        const angle = (column / sides) * turn
        const { radius } = at(row, column)
        return [Math.cos(angle) * radius, y, -Math.sin(angle) * radius]
      })
    ),
    surface,
    { closed: true }
  )
  if (trunk.end !== undefined) {
    // One end shows pale wood that has gone grey, the other the earth that came up with the roots.
    const close = (row: number, bulge: number, color: Vec) => {
      const way = Math.sign(bulge)
      const plain: Surface = { color, rough: 0.95, open: 0.7 }
      const middle = mesh.vertex([0, heights[row]! + bulge, 0], [0, way, 0], plain)
      const ring = Array.from({ length: sides }, (_, column) => {
        const angle = (column / sides) * turn
        const { radius } = at(row, column)
        const p: Vec = [Math.cos(angle) * radius, heights[row]!, -Math.sin(angle) * radius]
        return mesh.vertex(p, [Math.cos(angle) * 0.5, way, -Math.sin(angle) * 0.5], plain)
      })
      ring.forEach((id, i) => {
        const next = ring[(i + 1) % sides]!
        if (way > 0) mesh.triangle(middle, id, next)
        else mesh.triangle(middle, next, id)
      })
    }
    close(heights.length - 1, 0.04, [0.3, 0.21, 0.13])
    close(0, -0.35, [0.075, 0.048, 0.032])
  }
  if (skip > 1) return mesh.build()

  // Stubs of boughs that broke off long ago.
  const r = random(trunk.seed + 500)
  for (let i = 0; i < 7; i++) {
    const [y, angle] = [6 + r() * Math.min(12, top - 7), r() * turn]
    const way: Vec = [Math.cos(angle), -0.1 + 0.4 * r(), -Math.sin(angle)]
    const root: Vec = [way[0] * trunk.thick * 0.7, y, way[2] * trunk.thick * 0.7]
    const long = 0.5 + 1.1 * r()
    const thick = 0.05 + 0.05 * r()
    const tip = add(root, [way[0] * long, way[1] * long, way[2] * long])
    mesh.tube([root, tip], n => thick * (1 - 0.6 * n), 5, { color: wood, kind: Kind.bark, open: 0.6 })
  }
  return mesh.build()
}

/** A trunk for three distances. The last one also throws the shade that reaches far. */
export const trunkDetail = (trunk: Trunk, [near, far, gone]: Distances): Detail => [
  { mesh: trunkMesh(trunk, 60, 1), until: near },
  { mesh: trunkMesh(trunk, 26, 2), until: far },
  { mesh: trunkMesh(trunk, 9, 3), until: gone }
]
