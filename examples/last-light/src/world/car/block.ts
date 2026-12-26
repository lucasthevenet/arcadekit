import { add, cross, scale, sub, unit, type builder, type Surface, type Vec } from "../mesh.ts"

export type Builder = ReturnType<typeof builder>
export type Flat = readonly [number, number]

/** The sides of a block. Their order is the number the shader reads back from `uv.x`. */
const faces = ["left", "right", "front", "back", "top", "bottom"] as const
export type Face = (typeof faces)[number]
const directions: Record<Face, readonly [axis: 0 | 1 | 2, side: 1 | -1]> = {
  left: [0, -1],
  right: [0, 1],
  front: [2, -1],
  back: [2, 1],
  top: [1, 1],
  bottom: [1, -1]
}

/** A box with rounded edges that `warp` bends into shape. Pressed steel, cushions and crates are all made of these. */
export interface Block {
  readonly low: Vec
  readonly high: Vec
  readonly radius: number
  /** Distance between two points on a flat side. */
  readonly grain?: number
  /** Places where a line of points must run, for each axis. */
  readonly cuts?: readonly [readonly number[], readonly number[], readonly number[]]
  readonly warp?: (p: Vec) => Vec
}

/** Where a point of the box ends up, and the direction its surface faces there. */
function bend({ warp }: Block, p: Vec, n: Vec) {
  if (!warp) return { p, n }
  const e = 5e-4
  const t = unit(Math.abs(n[1]) < 0.9 ? cross([0, 1, 0], n) : cross([1, 0, 0], n))
  const b = cross(n, t)
  const slope = (way: Vec) => sub(warp(add(p, scale(way, e))), warp(sub(p, scale(way, e))))
  return { p: warp(p), n: unit(cross(slope(t), slope(b))) }
}

export type Spot = ReturnType<typeof bend>

/**
 * The spot on a side of the block that has the given two coordinates:
 * z and y on the flanks, x and y in front and behind, x and z on top.
 */
export function spot(block: Block, face: Face, [a, b]: Flat): Spot {
  const [axis, side] = directions[face]
  const [first, second] = axis === 0 ? [2, 1] : axis === 2 ? [0, 1] : [0, 2]
  const q: [number, number, number] = [0, 0, 0]
  q[axis] = side > 0 ? block.high[axis] : block.low[axis]
  q[first!] = a
  q[second!] = b
  // The warp moves points only a little, so walking back by the error finds the right one.
  if (block.warp) {
    for (let i = 0; i < 6; i++) {
      const at = block.warp(q)
      q[first!]! += a - at[first!]!
      q[second!]! += b - at[second!]!
    }
  }
  const n: [number, number, number] = [0, 0, 0]
  n[axis] = side
  return bend(block, q, n)
}

/** Points along one axis: crowded where the edge curves, evenly spread between. */
function ticks(low: number, high: number, radius: number, grain: number, cuts: readonly number[]) {
  const round = radius > 0.05 ? 4 : radius > 0.015 ? 2 : 1
  const curve = Array.from({ length: round }, (_, i) => radius * (1 - Math.tan(((round - i) / round) * (Math.PI / 4))))
  const stops = [low + radius, ...cuts.filter(c => c > low + radius + 0.004 && c < high - radius - 0.004), high - radius]
    .sort((a, b) => a - b)
  const middle = stops.slice(1).flatMap((stop, i) => {
    const start = stops[i]!
    const count = Math.max(1, Math.round((stop - start) / grain))
    return Array.from({ length: count }, (_, k) => start + ((stop - start) * (k + 1)) / count)
  })
  return [...curve.map(d => low + d), stops[0]!, ...middle, ...curve.map(d => high - d).reverse()]
}

export interface Shell {
  readonly only?: readonly Face[]
  /** Leave out the squares whose middle this refuses. */
  readonly keep?: (p: Vec, face: Face) => boolean
  /** Push the surface along its normal. */
  readonly lift?: number
  /** Face inward, for the walls of a hollow. */
  readonly hollow?: boolean
}

export function lay(mesh: Builder, block: Block, surface: Surface | ((p: Vec, face: Face) => Surface), shell: Shell = {}) {
  const { low, high, grain = 0.12, cuts = [[], [], []] } = block
  const { only = faces, keep, lift = 0, hollow = false } = shell
  const radius = Math.min(block.radius, ...low.map((n, i) => (high[i]! - n) / 2 - 1e-4))
  const lines = ([0, 1, 2] as const).map(i => ticks(low[i], high[i], radius, grain, cuts[i]))
  for (const face of only) {
    const [axis, side] = directions[face]
    const [u, v] = [(axis + 1) % 3, (axis + 2) % 3] as [0 | 1 | 2, 0 | 1 | 2]
    const [us, vs] = [lines[u]!, lines[v]!]
    const code = faces.indexOf(face) / 7
    const made = us.map(a =>
      vs.map(b => {
        const q: [number, number, number] = [0, 0, 0]
        q[axis] = side > 0 ? high[axis] : low[axis]
        q[u] = a
        q[v] = b
        const core = q.map((c, i) => Math.min(high[i]! - radius, Math.max(low[i]! + radius, c))) as unknown as Vec
        const n = unit(sub(q, core))
        const flat = bend(block, add(core, scale(n, radius)), n)
        const p = lift ? add(flat.p, scale(flat.n, lift)) : flat.p
        const skin = typeof surface === "function" ? surface(p, face) : surface
        const id = mesh.vertex(p, hollow ? scale(flat.n, -1) : flat.n, skin, [code, 0])
        return { id, p }
      })
    )
    for (let i = 0; i < us.length - 1; i++) {
      for (let j = 0; j < vs.length - 1; j++) {
        const [a, b, c, d] = [made[i]![j]!, made[i + 1]![j]!, made[i + 1]![j + 1]!, made[i]![j + 1]!]
        if (keep && !keep(scale(add(add(a.p, b.p), add(c.p, d.p)), 0.25), face)) continue
        const corners = side > 0 !== hollow ? [a, b, c, d] : [a, d, c, b]
        const [e, f, g, h] = corners.map(({ id }) => id)
        mesh.triangle(e!, f!, g!)
        mesh.triangle(e!, g!, h!)
      }
    }
  }
}

/** A profile of [radius, height] turned around any axis. */
export function spin(
  mesh: Builder,
  at: Vec,
  axis: Vec,
  profile: readonly Flat[],
  sides: number,
  surface: Surface | ((row: number, column: number) => Surface)
) {
  const w = unit(axis)
  const u = unit(cross(Math.abs(w[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0], w))
  const v = cross(w, u)
  mesh.sheet(
    profile.map(([r, h]) =>
      Array.from({ length: sides + 1 }, (_, k): Vec => {
        const angle = (k / sides) * 2 * Math.PI
        return add(add(at, scale(w, h)), add(scale(u, Math.cos(angle) * r), scale(v, Math.sin(angle) * r)))
      })
    ),
    surface,
    { normal: turned(profile, sides, w, u, v) }
  )
}

function turned(profile: readonly Flat[], sides: number, w: Vec, u: Vec, v: Vec) {
  return (row: number, column: number): Vec => {
    const [r0, h0] = profile[Math.max(0, row - 1)]!
    const [r1, h1] = profile[Math.min(profile.length - 1, row + 1)]!
    const angle = (column / sides) * 2 * Math.PI
    const out = add(scale(u, Math.cos(angle)), scale(v, Math.sin(angle)))
    return unit(add(scale(out, h1 - h0), scale(w, r0 - r1)))
  }
}

/** A round ball or egg, with its long axis along `axis`. */
export function egg(mesh: Builder, at: Vec, axis: Vec, radius: number, half: number, surface: Surface, rows = 9, sides = 14) {
  const profile = Array.from({ length: rows }, (_, i): Flat => {
    const angle = (i / (rows - 1) - 0.5) * Math.PI
    return [Math.max(0.0005, Math.cos(angle) * radius), Math.sin(angle) * half]
  })
  spin(mesh, at, axis, profile, sides, surface)
}

/** A slab that lies on a side of another block: `area` holds two corners in the coordinates of `spot`. */
export function pad(
  mesh: Builder,
  host: Block,
  face: Face,
  [a0, b0, a1, b1]: readonly [number, number, number, number],
  depth: number,
  radius: number,
  surface: Surface,
  sunk = 0.004
) {
  // Half of the sides see their two coordinates mirrored. Turn the slab over there, so that it still faces out.
  const turn = face === "front" || face === "right" || face === "top" ? -1 : 1
  const [left, right] = turn > 0 ? [a0, a1] : [-a1, -a0]
  const warp = ([a, b, d]: Vec): Vec => {
    const { p, n } = spot(host, face, [a * turn, b])
    return add(p, scale(n, d - sunk))
  }
  lay(mesh, { low: [left, b0, 0], high: [right, b1, depth], radius, grain: 0.09, warp }, surface)
}

/** Push a closed profile of [outward, upward] points along a path that lies about level. */
export function sweep(mesh: Builder, path: readonly Vec[], profile: readonly Flat[], surface: Surface) {
  const rows = path.map((p, i) => {
    const way = unit(sub(path[Math.min(path.length - 1, i + 1)]!, path[Math.max(0, i - 1)]!))
    const out = unit(cross(way, [0, 1, 0]))
    const up = cross(out, way)
    return profile.map(([a, b]) => add(p, add(scale(out, a), scale(up, b))))
  })
  mesh.sheet(rows, surface, { closed: true })
}

/** A flat card with its picture coordinates running from 0 to 1. */
export function card(mesh: Builder, at: Vec, n: Vec, width: number, height: number, surface: Surface) {
  const right = unit(cross([0, 1, 0], n))
  const up = cross(n, right)
  const corners = [[0, 0], [1, 0], [1, 1], [0, 1]] as const
  const [a, b, c, d] = corners.map(([u, v]) =>
    mesh.vertex(add(at, add(scale(right, (u - 0.5) * width), scale(up, (v - 0.5) * height))), n, surface, [u, v])
  )
  mesh.triangle(a!, b!, c!)
  mesh.triangle(a!, c!, d!)
}

/** A smooth curve through points that are sorted by their first number. It never overshoots a flat stretch. */
export function curve(points: readonly Flat[]) {
  const slopes = points.map((_, i) => {
    if (i === 0 || i === points.length - 1) return 0
    const [a, b, c] = [points[i - 1]!, points[i]!, points[i + 1]!]
    const [before, after] = [(b[1] - a[1]) / (b[0] - a[0]), (c[1] - b[1]) / (c[0] - b[0])]
    return before * after <= 0 ? 0 : (2 * before * after) / (before + after)
  })
  return (x: number) => {
    let i = 0
    while (i < points.length - 2 && x > points[i + 1]![0]) i++
    const [[x0, y0], [x1, y1]] = [points[i]!, points[i + 1]!]
    const width = x1 - x0
    const t = Math.min(1, Math.max(0, (x - x0) / width))
    const [t2, t3] = [t * t, t * t * t]
    return (
      y0 * (2 * t3 - 3 * t2 + 1) + slopes[i]! * width * (t3 - 2 * t2 + t) + y1 * (3 * t2 - 2 * t3) + slopes[i + 1]! * width * (t3 - t2)
    )
  }
}
