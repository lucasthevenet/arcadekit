import type { Ground } from "../../road/ground.ts"
import { mix } from "../../road/road.ts"
import { add, cross, dot, Kind, scale, stride, sub, type Mesh, type Vec } from "../mesh.ts"
import type { Copy, Crowd } from "../solid.ts"
import type { Lump } from "./solids.ts"

/** The ways in which a hull is closed: straight up and down, and all around, level and aslant. */
const ways: readonly Vec[] = [
  [0, 1, 0], [0, -1, 0],
  ...([[12, 0], [8, 0.64], [8, -0.64]] as const).flatMap(([count, y]) =>
    Array.from({ length: count }, (_, i): Vec => {
      const [angle, wide] = [(i / count) * 2 * Math.PI, Math.sqrt(1 - y * y)]
      return [Math.cos(angle) * wide, y, Math.sin(angle) * wide]
    })
  )
]
const opposite = ways.map(way => ways.findIndex(other => dot(way, other) < -0.999))

/**
 * Heights at which wood is cut, because a trunk spreads at its foot, and down a slope one sees more and more of its
 * roots. A log lies, and its far end counts too.
 */
const upright = [-9, -1.2, 0.45, 3]
const lying = [...upright, 40]
const stone = [-9, 3]
/** Whatever is thinner than this gives way, in metres. */
const thinnest = 0.14
/** Nobody falls against what is less high than this, or begins higher up than that. */
const [lowest, highest] = [0.2, 2]
/** Metres from the middle of the road to where no body ever gets. */
const beyond = 24

/** The hull of one piece of a mesh: the point of it that lies furthest in each of the ways. */
type Piece = readonly Vec[]

/** The trunks, boughs and stones of a mesh, each cut into pieces. */
function piecesOf({ vertices, indices }: Mesh, lies: boolean): readonly Piece[] {
  const data = new DataView(vertices.buffer, vertices.byteOffset, vertices.byteLength)
  const kind = (v: number) => data.getUint8(v * stride + 27)
  const height = (v: number) => data.getFloat32(v * stride + 4, true)
  const at = (v: number): Vec => [data.getFloat32(v * stride, true), height(v), data.getFloat32(v * stride + 8, true)]
  /** What hangs together is one thing. A stone is a ball of six sheets, and the only one in its mesh. */
  const joined = Int32Array.from({ length: vertices.byteLength / stride }, (_, v) => (kind(v) === Kind.rock ? -1 : v))
  const first = (v: number): number => {
    while (v >= 0 && joined[v] !== v) v = joined[v] = joined[joined[v]!] ?? -1
    return v
  }
  const cuts = joined.includes(-1) ? stone : lies ? lying : upright
  const hard = new Set<number>()
  const found = new Map<number, { readonly best: Vec[]; readonly far: number[] }>()
  /** Let a point of the thing that `v` belongs to count for the piece between two cuts. */
  function add(v: number, band: number, point: Vec) {
    const key = (first(v) + 1) * cuts.length + band
    let piece = found.get(key)
    if (!piece) found.set(key, (piece = { best: [], far: ways.map(() => -Infinity) }))
    for (let k = 0; k < ways.length; k++) {
      const far = dot(ways[k]!, point)
      if (far <= piece.far[k]!) continue
      piece.far[k] = far
      piece.best[k] = point
    }
  }
  const corners = (i: number) => [indices[i]!, indices[i + 1]!, indices[i + 2]!] as const
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = corners(i)
    if (kind(a) !== Kind.bark && kind(a) !== Kind.rock) continue
    for (const v of [a, b, c]) {
      hard.add(v)
      if (joined[v] !== -1) joined[first(v)] = first(a)
    }
  }
  for (const v of hard) {
    const p = at(v)
    for (let band = 0; band < cuts.length - 1; band++) if (p[1] >= cuts[band]! && p[1] <= cuts[band + 1]!) add(v, band, p)
  }
  // Where a cut goes through a face, both pieces end.
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = corners(i)
    if (!hard.has(a)) continue
    for (const [v, w] of [[a, b], [b, c], [c, a]] as const) {
      const [low, high] = [height(v), height(w)]
      cuts.forEach((y, band) => {
        if ((low - y) * (high - y) >= 0) return
        const [p, q] = [at(v), at(w)]
        const t = (y - low) / (high - low)
        const point: Vec = [mix(p[0], q[0], t), y, mix(p[2], q[2], t)]
        if (band > 0) add(v, band - 1, point)
        if (band < cuts.length - 1) add(v, band, point)
      })
    }
  }
  return [...found.values()]
    .filter(({ far }) => Math.min(...far.map((out, k) => out + far[opposite[k]!]!)) > thinnest)
    .map(({ best }) => best)
}

/** What a body can run into of the plants and stones that a theme has set up. */
export function lumpsOf({ detail, copies }: Crowd, ground: Ground): readonly Omit<Lump, "id">[] {
  const close = copies.filter(({ at }) => Math.abs(ground.near(at[0], at[2]).u) < beyond)
  if (!close.length) return []
  const lies = close.some(({ y }) => y[1] < 0.5 * Math.hypot(...y))
  const pieces = piecesOf(detail[0]!.mesh, lies)
  return close.flatMap(copy => {
    const placed = pieces.map(piece => place(piece, copy))
    // On a slope a flat stone stands out on one side only.
    if (!placed.some(({ points }) => points.some(([x, y, z]) => y > ground.height(x, z) + lowest))) return []
    const land = ground.height(copy.at[0], copy.at[2])
    const top = Math.max(...placed.map(({ high }) => high))
    return placed
      .filter(({ low, points }) => low < land + highest && points.some(([x, y, z]) => y > ground.height(x, z)))
      .map(({ lump }) => ({ ...lump, top }))
  })
}

/** A piece as one copy shows it. */
function place(piece: Piece, { at, x, y, z }: Copy) {
  const points = piece.map(([a, b, c]) => add(at, add(scale(x, a), add(scale(y, b), scale(z, c)))))
  // A copy may be stretched, and then its sides turn another way than its points.
  const [a, b, c] = [cross(y, z), cross(z, x), cross(x, y)]
  const sides = new Float64Array(ways.length * 4)
  ways.forEach(([i, j, k], n) => {
    const out = add(scale(a, i), add(scale(b, j), scale(c, k)))
    const way = scale(out, 1 / Math.hypot(...out))
    sides.set([...way, dot(way, points[n]!)], n * 4)
  })
  const middle = scale(points.reduce(add), 1 / points.length)
  const heights = points.map(p => p[1])
  const far = (x: number, y: number, z: number, out: Float64Array, to: number) => {
    let [most, side] = [-Infinity, 0]
    for (let i = 0; i < sides.length; i += 4) {
      const off = sides[i]! * x + sides[i + 1]! * y + sides[i + 2]! * z - sides[i + 3]!
      if (off <= most) continue
      most = off
      side = i
    }
    for (let k = 0; k < 3; k++) out[to + k] = sides[side + k]!
    return most
  }
  return {
    points,
    low: Math.min(...heights),
    high: Math.max(...heights),
    lump: {
      kind: "lump", grip: 0.4, at: middle, reach: Math.max(...points.map(p => Math.hypot(...sub(p, middle)))), far
    } as const
  }
}
