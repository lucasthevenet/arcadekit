import { clamp } from "../../road/road.ts"
import type { Vec } from "../mesh.ts"
import type { Shape } from "../terrain.ts"
import type { Site } from "../themes.ts"
import type { Lump } from "./solids.ts"

/** Metres between two places where the rock is known, along the road and upwards. */
const grain = 0.25
/** Heights above the road between which a body may touch it. */
const [low, high] = [-1, 3]
const rows = (high - low) / grain + 1
/** Where nothing stands, the rock begins out here. */
const open = 40
/** Metres around a place in which its road counts as a piece of a circle. */
const reach = 4

/**
 * The rock beside a road as somebody on the road sees it: how far from the middle it begins, for every place along the
 * road and every height. It keeps a grain in front of what is drawn, so that nobody hangs with an arm in the side of a
 * block. Gives the piece of it around a place.
 */
export function cliff({ course: { road }, ground }: Site, shapes: readonly Shape[]) {
  const columns = Math.ceil(road.length / grain) + 2
  const sides = [-1, 1].map(() => new Float32Array(columns * rows).fill(open)) as [Float32Array, Float32Array]
  let nearest = open
  for (const { vertices, indices } of shapes) {
    const data = new Float32Array(vertices.buffer, vertices.byteOffset, vertices.byteLength / 4)
    const points = new Float32Array((data.length / 8) * 3)
    for (let v = 0, k = 0; v < data.length; v += 8, k += 3) {
      const { s, u } = ground.near(data[v]!, data[v + 2]!)
      points[k] = s / grain
      points[k + 1] = (data[v + 1]! - road.at(s).y - low) / grain
      points[k + 2] = u
    }
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = [indices[i]! * 3, indices[i + 1]! * 3, indices[i + 2]! * 3]
      const [y, ay, by] = [points[a + 1]!, points[b + 1]! - points[a + 1]!, points[c + 1]! - points[a + 1]!]
      const bottom = Math.floor(y + Math.min(0, ay, by))
      if (bottom >= rows) continue
      const top = Math.ceil(y + Math.max(0, ay, by))
      const [x, ax, bx] = [points[a]!, points[b]! - points[a]!, points[c]! - points[a]!]
      const side = sides[points[a + 2]! < 0 ? 0 : 1]
      const [u, au, bu] = [a, b, c].map(k => Math.abs(points[k + 2]!)) as [number, number, number]
      const [least, most] = [Math.min(u, au, bu), Math.max(u, au, bu)]
      if (least >= open) continue
      nearest = Math.min(nearest, least)
      // The plane of the face, and flat where one looks along it.
      const area = ax * by - bx * ay
      const flat = Math.abs(area) < 1e-4
      const along = flat ? 0 : ((au - u) * by - (bu - u) * ay) / area
      const up = flat ? 0 : ((bu - u) * ax - (au - u) * bx) / area
      const end = Math.min(columns - 1, Math.ceil(x + Math.max(0, ax, bx)))
      for (let row = Math.max(0, bottom); row <= Math.min(rows - 1, top); row++) {
        for (let column = Math.max(0, Math.floor(x + Math.min(0, ax, bx))); column <= end; column++) {
          const begins = flat ? least : clamp(u + along * (column - x) + up * (row - y), least, most)
          const k = row * columns + column
          if (begins < side[k]!) side[k] = begins
        }
      }
    }
  }
  if (nearest === open) return () => []

  return ([x0, , z0]: Vec): readonly Omit<Lump, "id">[] => {
    const { s: s0, u: u0 } = ground.near(x0, z0)
    const { x: rx, y: ry, z: rz, heading, curvature, grade } = road.at(s0)
    const [sin, cos] = [Math.sin(heading), Math.cos(heading)]
    const way = u0 < 0 ? -1 : 1
    const side = sides[way < 0 ? 0 : 1]
    const far = (x: number, y: number, z: number, out: Float64Array, to: number) => {
      const [dx, dz] = [x - rx, z - rz]
      const along = dx * sin - dz * cos
      const across = dx * cos + dz * sin
      const bent = 1 - curvature * across
      const s = along / bent
      const u = across - (curvature * along * s) / 2
      const at = clamp((s0 + s) / grain, 0, columns - 1.001)
      const level = clamp((y - ry + grade * s - low) / grain, 0, rows - 1.001)
      const [i, j] = [Math.floor(at), Math.floor(level)]
      const [t, r, k] = [at - i, level - j, j * columns + i]
      const [a, b, c, d] = [side[k]!, side[k + 1]!, side[k + columns]!, side[k + columns + 1]!]
      let up = ((c - a) * (1 - t) + (d - b) * t) / grain
      let ahead = ((b - a) * (1 - r) + (d - c) * r) / grain + up * grade
      let size = 1 / Math.sqrt(1 + ahead * ahead + up * up)
      let room = ((a * (1 - t) + b * t) * (1 - r) + (c * (1 - t) + d * t) * r - way * u) * size
      // Where the rock ends or steps back it is as steep as a wall across the road, but it begins only behind its edge.
      const before = Math.min(a, b, c, d) - way * u
      if (before > room) [up, ahead, size, room] = [0, 0, 1, before]
      // The road has turned a little on the way from there to here.
      const turn = curvature * s
      out[to] = (ahead * (sin + cos * turn) - way * (cos - sin * turn)) * size
      out[to + 1] = up * size
      out[to + 2] = (-ahead * (cos - sin * turn) - way * (sin + cos * turn)) * size
      return room
    }
    return [{ kind: "lump", grip: 0.4, at: [x0, ry, z0], reach, top: Infinity, far }]
  }
}
