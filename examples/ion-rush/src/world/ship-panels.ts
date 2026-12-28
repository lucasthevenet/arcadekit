import type { Three } from "@arcadekit/three"
import {
  BufferGeometry,
  Color,
  DataTexture,
  Float32BufferAttribute,
  LinearFilter,
  LinearMipmapLinearFilter,
  RepeatWrapping
} from "three"

export type Point = Three.Vec3
export type Vertex = readonly [x: number, y: number, z: number, alpha?: number]
export type Section = readonly [z: number, x: number, y: number, halfWidth: number, halfHeight: number]

export const carbon = 0x1b222e
export const titanium = 0x96abc1
export const pearl = 0xefecea
export const glass = 0x183449
export const alloy = 0x49566b

// Pack ambient occlusion, roughness and metalness into a single RGB atlas.
// A coloured stripe uses the same clearcoat as a white panel.
const finishes = [
  [pearl, 0.35, 0.17],
  [carbon, 0.48, 0.26],
  [titanium, 0.23, 0.9],
  [alloy, 0.31, 0.68],
  [glass, 0.078, 0.7]
] as const
export const finishCount = finishes.length
const finishU = new Map<number, number>(finishes.map(([base], i) => [base, (i + 0.5) / finishCount]))
const enamel = finishU.get(pearl)!

// Keep a gutter on either side of each finish so the mipmaps do not
// bleed into the neighbouring strip. Long panels repeat along the grain.
const gutter = 0.06

// Drag broken scratches through the paint. Broad chips collect at the
// exposed seams, while grit leaves finer streaks across the middle.
function scratches(size: number, height: number, random: () => number) {
  const chips = new Uint8Array(size * height)
  for (let i = 0; i < 2 * size; i++) {
    const edge = i % 3 !== 0
    const seam = i % 2 ? gutter : 1 - gutter
    const u = edge ? seam + 0.13 * (random() - 0.5) : random()
    const v = random()
    const slope = 0.54 * (random() - 0.5)
    const length = size * (0.014 + random() ** 4 * 0.15)
    const spread = size * (edge ? 0.004 + random() ** 3 * 0.036 : 0.002 + random() ** 3 * 0.013)
    for (let t = 0; t < length; t++) {
      const x = Math.floor(u * size + slope * t)
      const row = (Math.floor(v * height + t) % height) * size
      const r = Math.round(spread * random() * (1 - t / length))
      if (random() < 0.87 && x >= r && x + r < size) chips.fill(1, row + x - r, row + x + r + 1)
    }
  }
  return chips
}

export function surfaceMap(player: boolean) {
  const size = player ? 256 : 64
  const width = finishCount * size
  const height = size * 2
  const pixels = new Uint8Array(width * height * 4)
  let seed = 173
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const chips = scratches(size, height, random)
  for (const [index, [base, roughness, metalness]] of finishes.entries()) {
    for (let y = 0; y < height; y++) {
      const line = (random() - 0.5) * 0.13
      for (let x = 0; x < size; x++) {
        const pixel = 4 * (index * size + x + y * width)
        const grain = base === glass ? 0 : random() - 0.5
        let relief = 0.94 + grain * 0.12
        let polish = roughness + grain * 0.15
        let metal: number = metalness
        if (base === pearl) {
          // Break through the enamel to the brushed alloy underneath.
          const edge = Math.abs(Math.min(x, size - x) / size - gutter)
          if (edge < 0.012 + grain * 0.041 || chips[x + y * size]) {
            relief = 0.12 + random() * 0.29
            polish = 0.51 + line
            metal = 0.87
          }
        } else if (base === carbon) {
          polish += ((x + (y >> 1)) & 3) < 2 ? 0.13 : -0.13
        } else if (base !== glass) {
          polish += line + 0.052 * Math.sin(x * 15.39)
        }
        pixels[pixel] = relief * 255
        pixels[pixel + 1] = polish * 255
        pixels[pixel + 2] = metal * 255
      }
    }
  }
  const map = new DataTexture(pixels, width, height)
  map.wrapT = RepeatWrapping
  map.generateMipmaps = true
  map.minFilter = LinearMipmapLinearFilter
  map.magFilter = LinearFilter
  map.needsUpdate = true
  return map
}

export function chamfer(z: number, x: number, y: number, w: number, h: number, cut = 0.5): Point[] {
  const bevel = Math.min(w, h) * cut
  return [
    [x - w + bevel, y + h, z],
    [x + w - bevel, y + h, z],
    [x + w, y + h - bevel, z],
    [x + w, y - h + bevel, z],
    [x + w - bevel, y - h, z],
    [x - w + bevel, y - h, z],
    [x - w, y - h + bevel, z],
    [x - w, y + h - bevel, z]
  ]
}

// Each surface shares one buffer, even the small painted details. Duplicate the
// vertices at each crease so the normals stay sharp on the machined edges.
export class Panels {
  private readonly indices: number[] = []
  private readonly points: number[] = []
  private readonly colors: number[] = []
  private readonly uv: number[] = []

  constructor(
    private readonly surface: "paint" | "light",
    private readonly closeUp: boolean
  ) {}

  private vertex(
    color: Color,
    finish: number,
    [x, y, z, alpha = 1]: Vertex,
    u = (x + y) / 7,
    v = z * 0.61 + y * 0.21
  ) {
    this.points.push(x, y, z)
    this.colors.push(color.r, color.g, color.b, alpha)
    if (this.surface === "paint") this.uv.push(finish + u / finishCount, v)
  }

  face(paint: number, ...corners: Vertex[]) {
    const color = new Color(paint)
    const start = this.points.length / 3
    const finish = finishU.get(paint) ?? enamel
    // Wrap a painted plate across the strip so chipped paint follows its
    // two longest edges. Offset each one to break up repeated patterns.
    if (this.surface === "paint" && finish === enamel && corners.length === 4) {
      const a = corners[0]!
      const distance = (b: Vertex) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
      const length = distance(corners[1]!)
      const width = distance(corners[3]!)
      const along = length > width
      const offset = a[2] * 0.61 + a[0] * 0.39
      const extent = Math.max(length, width) * 0.61
      const half = Math.min(length, width) > 0.12 ? 0.5 - gutter : 0.12
      for (let i = 0; i < 4; i++) {
        const j = (i + (along ? 0 : 1)) % 4
        this.vertex(color, finish, corners[i]!, j < 2 ? -half : half, offset + (j === 1 || j === 2 ? extent : 0))
      }
    } else {
      for (const p of corners) this.vertex(color, finish, p)
    }
    for (let i = 2; i < corners.length; i++) this.indices.push(start, start + i - 1, start + i)
  }

  // Share vertices within each curved panel so reflections trace the contour.
  // Splitting the patch at a panel boundary makes a crisp mechanical crease.
  patch(paint: number, columns: number, rows: number, point: (u: number, v: number) => Vertex) {
    const color = new Color(paint)
    const finish = finishU.get(paint) ?? enamel
    // Rivals never fill the frame. Keep their profile but halve the
    // tessellation of the large surfaces that dominate the vertex count.
    if (!this.closeUp) {
      if (columns >= 8) columns = Math.ceil(columns / 2)
      if (rows >= 8) rows = Math.ceil(rows / 2)
    }
    for (let j = 0; j <= rows; j++) {
      for (let i = 0; i <= columns; i++) {
        const d = this.points.length / 3
        this.vertex(color, finish, point(i / columns, j / rows))
        if (i && j) {
          const a = d - columns - 2
          this.indices.push(a, a + 1, d, a, d, d - 1)
        }
      }
    }
  }

  // Loft a series of chamfered cross sections down the ship's long axis.
  shell(paint: number, ...sections: Section[]) {
    let last: Point[] = []
    for (const [z, x, y, w, h] of sections) {
      const ring = chamfer(z, x, y, w, h)
      if (last.length === 0) this.face(paint, ...ring)
      else
        ring.forEach((p, i) => {
          const next = (i + 1) % ring.length
          this.face(paint, last[i]!, p, ring[next]!, last[next]!)
        })
      last = ring
    }
    this.face(paint, ...last)
  }

  geometry() {
    const geometry = new BufferGeometry()
    geometry.setIndex(this.indices)
    geometry.setAttribute("position", new Float32BufferAttribute(this.points, 3))
    geometry.setAttribute("color", new Float32BufferAttribute(this.colors, 4))
    if (this.surface === "paint") {
      geometry.setAttribute("uv", new Float32BufferAttribute(this.uv, 2))
      geometry.computeVertexNormals()
    }
    return geometry
  }
}
