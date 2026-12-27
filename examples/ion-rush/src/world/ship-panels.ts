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

// Pack all finishes into one map. The livery uses the pearl paint's finish.
// Use one texel per finish for the rivals, and a fine weave and brushed
// reflections for the player, whose hull fills the starting camera.
const finishes = [
  [pearl, 0.24, 0.2],
  [carbon, 0.48, 0.26],
  [titanium, 0.23, 0.9],
  [alloy, 0.31, 0.68],
  [glass, 0.078, 0.7]
] as const
const finishU = new Map<number, number>(finishes.map(([base], i) => [base, (i + 0.5) / finishes.length]))

export function surfaceMap(player: boolean) {
  const size = player ? 128 : 1
  const width = finishes.length * size
  const pixels = new Uint8Array(width * size * 4)
  for (const [index, [base, roughness, metalness]] of finishes.entries()) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const pixel = 4 * (index * size + x + y * width)
        let grain = 0
        if (base === carbon) grain = ((x + (y >> 1)) & 3) < 2 ? 0.16 : -0.16
        if (base === alloy || base === titanium) grain = 0.055 * Math.sin(x * 15.39) + 0.027 * Math.cos(y * 22.2)
        pixels[pixel + 1] = (roughness + (player ? grain : 0)) * 255
        pixels[pixel + 2] = metalness * 255
      }
    }
  }
  const map = new DataTexture(pixels, width, size)
  if (player) {
    map.wrapT = RepeatWrapping
    map.generateMipmaps = true
    map.minFilter = LinearMipmapLinearFilter
    map.magFilter = LinearFilter
  }
  map.needsUpdate = true
  return map
}

function chamfer(z: number, x: number, y: number, w: number, h: number): Point[] {
  const bevel = Math.min(w, h) * 0.5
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

  private vertex(color: Color, finish: number, [x, y, z, alpha = 1]: Vertex) {
    this.points.push(x, y, z)
    this.colors.push(color.r, color.g, color.b, alpha)
    // Project onto the finish's strip, keeping a margin for the mipmaps.
    if (this.surface === "paint") this.uv.push(finish + (x + y) / (7 * finishes.length), z + y * 0.21)
  }

  face(paint: number, ...corners: Vertex[]) {
    const color = new Color(paint)
    const start = this.points.length / 3
    const finish = finishU.get(paint) ?? finishU.get(pearl)!
    for (const p of corners) this.vertex(color, finish, p)
    for (let i = 2; i < corners.length; i++) this.indices.push(start, start + i - 1, start + i)
  }

  // Share vertices within each curved panel so reflections trace the contour.
  // Splitting the patch at a panel boundary makes a crisp mechanical crease.
  patch(paint: number, columns: number, rows: number, point: (u: number, v: number) => Vertex) {
    const color = new Color(paint)
    const finish = finishU.get(paint) ?? finishU.get(pearl)!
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
