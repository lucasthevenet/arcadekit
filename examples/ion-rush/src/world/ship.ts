import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  MeshBasicMaterial,
  MeshPhongMaterial,
  PlaneGeometry
} from "three"
import { texture } from "./track.ts"

type Point = readonly [x: number, y: number, z: number]
type Section = readonly [z: number, x: number, y: number, halfWidth: number, halfHeight: number]

const carbon = 0x171d29
const titanium = 0x55637a
const pearl = 0xfaf8f4

// Each surface shares one buffer, even the small painted details. Duplicate the
// vertices at each crease so the normals stay sharp on the machined edges.
class Panels {
  private readonly points: number[] = []
  private readonly colors: number[] = []

  constructor(private readonly fade?: (p: Point) => number) {}

  face(paint: number, ...corners: Point[]) {
    const color = new Color(paint)
    for (let i = 2; i < corners.length; i++) {
      for (const point of [corners[0]!, corners[i - 1]!, corners[i]!]) {
        this.points.push(...point)
        this.colors.push(color.r, color.g, color.b)
        if (this.fade) this.colors.push(this.fade(point))
      }
    }
  }

  // Loft a series of chamfered cross sections down the ship's long axis.
  shell(paint: number, ...sections: Section[]) {
    let last: Point[] = []
    for (const [z, x, y, w, h] of sections) {
      const bevel = Math.min(w, h) * 0.5
      const ring: Point[] = [
        [x - w + bevel, y + h, z],
        [x + w - bevel, y + h, z],
        [x + w, y + h - bevel, z],
        [x + w, y - h + bevel, z],
        [x + w - bevel, y - h, z],
        [x - w + bevel, y - h, z],
        [x - w, y - h + bevel, z],
        [x - w, y + h - bevel, z]
      ]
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
    geometry.setAttribute("position", new Float32BufferAttribute(this.points, 3))
    geometry.setAttribute("color", new Float32BufferAttribute(this.colors, this.fade ? 4 : 3))
    geometry.computeVertexNormals()
    return geometry
  }
}

function fuselage(body: Panels, accent: number) {
  body.shell(
    carbon,
    [-2.7, 0, -0.08, 0.24, 0.07],
    [-0.5, 0, -0.09, 0.8, 0.29],
    [1.55, 0, -0.13, 0.94, 0.35],
    [2.4, 0, -0.21, 0.7, 0.18]
  )
  body.shell(
    pearl,
    [-2.75, 0, 0, 0.23, 0.05],
    [-1.7, 0, 0.12, 0.49, 0.13],
    [0.38, 0, 0.17, 0.71, 0.21],
    [1.6, 0, 0.13, 0.54, 0.12]
  )
  body.shell(accent, [-2.73, 0, 0.042, 0.13, 0.02], [-1.64, 0, 0.245, 0.22, 0.02], [0.61, 0, 0.35, 0.46, 0.02])
  // Layer the windscreen over a narrow metallic seal.
  body.shell(titanium, [-1.8, 0, 0.23, 0.26, 0.02], [-0.51, 0, 0.38, 0.48, 0.1], [0.74, 0, 0.34, 0.39, 0.04])
  body.shell(
    0x0b1c2d,
    [-1.75, 0, 0.24, 0.25, 0.025],
    [-0.56, 0, 0.43, 0.42, 0.215],
    [-0.11, 0, 0.46, 0.42, 0.2],
    [0.71, 0, 0.36, 0.33, 0.04]
  )
  body.shell(
    0x386b87,
    [-1.58, 0, 0.311, 0.18, 0.006],
    [-0.56, 0, 0.647, 0.297, 0.006],
    [-0.12, 0, 0.663, 0.302, 0.006]
  )
  body.shell(0x33405a, [-0.11, 0, 0.656, 0.304, 0.009], [0.11, 0, 0.59, 0.322, 0.009])
  body.shell(0x608fa6, [-0.12, 0, 0.66, 0.305, 0.009], [-0.06, 0, 0.643, 0.31, 0.009])
  body.shell(pearl, [0.46, 0, 0.405, 0.34, 0.082], [0.84, 0, 0.37, 0.41, 0.065], [1.93, 0, 0.18, 0.22, 0.045])
  for (let n = 0; n < 7; n++) {
    const z = 0.93 + n * 0.116
    const w = 0.29 - n * 0.018
    const y = 0.428 - n * 0.022
    body.shell(carbon, [z, 0, y, w, 0.011], [z + 0.074, 0, y - 0.005, w - 0.035, 0.02])
  }
}

function wing(body: Panels, lights: Panels, side: number, accent: number, player: boolean) {
  // The outer skids are connected by a pair of exposed suspension arms.
  for (const z of [-1.45, -0.31]) {
    body.shell(titanium, [z, side, -0.14, 0.61, 0.055], [z + 0.16, side, -0.12, 0.62, 0.065])
  }
  body.shell(
    carbon,
    [-2.32, side * 1.02, 0, 0.14, 0.085],
    [-1.36, side * 1.39, -0.06, 0.22, 0.19],
    [1.16, side * 1.89, -0.15, 0.086, 0.085]
  )
  body.shell(
    pearl,
    [-2.47, side * 1.05, 0.06, 0.06, 0.034],
    [-1.31, side * 1.41, 0.03, 0.225, 0.126],
    [1.55, side * 1.94, -0.13, 0.06, 0.042]
  )
  body.shell(
    accent,
    [-2.44, side * 1.05, 0.09, 0.035, 0.012],
    [-1.31, side * 1.45, 0.15, 0.1, 0.013],
    [0.77, side * 1.86, -0.015, 0.037, 0.014]
  )

  // Flat upper deck for the race paint, with a dark intake beneath the leading edge.
  body.shell(
    carbon,
    [-0.94, side * 0.83, 0.025, 0.25, 0.07],
    [0.28, side * 1.12, 0.05, 0.55, 0.24],
    [2, side * 1.15, 0.05, 0.39, 0.22]
  )
  body.shell(
    pearl,
    [-1, side * 0.78, 0.16, 0.18, 0.056],
    [0.2, side * 1.065, 0.24, 0.61, 0.11],
    [1.94, side * 1.05, 0.24, 0.5, 0.11]
  )
  body.shell(pearl, [1.94, side * 1.05, 0.24, 0.5, 0.11], [2.22, side * 1.02, 0.19, 0.39, 0.08])
  const stripe = (x: number, width: number, paint: number) =>
    body.face(
      paint,
      [side * x, 0.354, 0.21],
      [side * (x + width), 0.354, 0.21],
      [side * (x + width - 0.15), 0.354, 1.94],
      [side * (x - 0.15), 0.354, 1.94]
    )
  stripe(1.25, 0.23, accent)
  stripe(1.51, 0.04, carbon)
  stripe(0.74, 0.012, titanium)
  stripe(0.692, 0.034, accent)
  for (let i = 0; i < 3; i++) {
    const x = 0.85 + i * 0.074
    body.face(
      titanium,
      [side * x, 0.356, 1.5],
      [side * (x + 0.057), 0.356, 1.5],
      [side * (x - 0.06), 0.356, 1.72],
      [side * (x - 0.117), 0.356, 1.72]
    )
  }
  // Wrap the racing stripe around the lip at the trailing edge.
  body.face(
    accent,
    [side * 1.1, 0.353, 1.94],
    [side * 1.33, 0.353, 1.94],
    [side * 1.313, 0.273, 2.22],
    [side * 1.083, 0.273, 2.22]
  )
  if (!player) stripe(0.84, 0.33, accent)

  // Swept, outward-canted stabilizers with painted tips.
  const fin = (u: number, v: number, offset = 0): Point => [
    side * (1.19 + 0.28 * v + offset),
    0.34 + 0.54 * v,
    0.82 + 1.1 * u + 1.02 * v - 0.33 * u * v
  ]
  for (const face of [-1, 1]) {
    const d = face * 0.043
    body.face(carbon, fin(0, 0, d), fin(1, 0, d), fin(1, 1, d), fin(0, 1, d))
    body.face(titanium, fin(0.51, 0, d * 1.1), fin(0.58, 0, d * 1.1), fin(0.58, 1, d * 1.1), fin(0.51, 1, d * 1.1))
    body.face(accent, fin(0.69, 0, d * 1.1), fin(1, 0, d * 1.1), fin(1, 1, d * 1.1), fin(0.69, 1, d * 1.1))
  }
  for (const v of [0, 1])
    body.face(titanium, fin(v, 0, -0.043), fin(v, 0, 0.043), fin(v, 1, 0.043), fin(v, 1, -0.043))
  body.face(accent, fin(0, 1, -0.043), fin(0, 1, 0.043), fin(1, 1, 0.043), fin(1, 1, -0.043))

  // Twin segmented brake lamps.
  body.shell(carbon, [2, side * 1.295, 0.055, 0.23, 0.14], [2.26, side * 1.25, 0.08, 0.21, 0.085])
  for (const y of [0.05, 0.11]) {
    lights.shell(0xff3026, [2.26, side * 1.25, y, 0.181, 0.018], [2.27, side * 1.25, y, 0.15, 0.017])
  }
}

function engine(body: Panels, lights: Panels, x: number) {
  for (const [z, w, h, paint] of [
    [1.88, 0.51, 0.36, carbon],
    [2.03, 0.496, 0.353, titanium],
    [2.1, 0.487, 0.34, carbon],
    [2.23, 0.47, 0.322, 0x354054],
    [2.39, 0.457, 0.307, carbon],
    [2.55, 0.448, 0.288, titanium],
    [2.63, 0.436, 0.27, carbon]
  ] as const) {
    body.shell(paint, [z - 0.18, x, -0.123, w, h], [z, x, -0.123, w - 0.028, h - 0.018])
  }
  // Thin vertical ribs along each nozzle.
  for (let i = -2; i <= 2; i++) {
    body.shell(titanium, [2.25, x + i * 0.094, 0.195, 0.019, 0.01], [2.58, x + i * 0.094, 0.142, 0.016, 0.009])
  }
  lights.shell(0x008efc, [2.63, x, -0.123, 0.374, 0.224], [2.65, x, -0.123, 0.346, 0.202])
  lights.shell(0x00edff, [2.65, x, -0.123, 0.302, 0.172], [2.666, x, -0.123, 0.288, 0.162])
  lights.shell(0xc8ffff, [2.666, x, -0.123, 0.256, 0.118], [2.68, x, -0.123, 0.245, 0.105])
}

// Stencil the number on both wings without font or texture dependencies.
function raceNumber(body: Panels, side: number) {
  const point = (x: number, z: number): Point => [side * 0.986 + x - 0.069 * z, 0.358, 0.34 + 0.64 * z]
  const bar = (x: number, z: number, w: number, h: number) =>
    body.face(carbon, point(x, z), point(x + w, z), point(x + w, z + h), point(x, z + h))
  bar(-0.156, 0, 0.14, 0.16)
  bar(-0.156, 0.84, 0.14, 0.16)
  bar(-0.156, 0.14, 0.045, 0.72)
  bar(-0.061, 0.14, 0.045, 0.72)
  bar(0.021, 0, 0.14, 0.16)
  body.face(carbon, point(0.116, 0.14), point(0.161, 0.14), point(0.08, 1), point(0.026, 1))
}

// The nozzle sits at z = 0 in the plume mesh. Give the other vertices zero
// alpha so the light fades along the jet and radially around the opening.
function plumes() {
  const jets = new Panels(([, , z]) => (z === 0 ? 1 : 0))
  for (const x of [-0.54, 0.54]) {
    const rim = (i: number): Point => [x + Math.cos((i * Math.PI) / 10), 0.52 * Math.sin((i * Math.PI) / 10), 0.001]
    for (let i = 0; i < 20; i++) jets.face(0x009cff, [x, 0, 0], rim(i), rim(i + 1))
    for (const [width, height, length] of [
      [0.3, 0.16, 1],
      [0.21, 0.075, 0.64],
      [0.13, 0.07, 1.42]
    ] as const) {
      for (const side of [-1, 1]) {
        jets.face(
          0x00acff,
          [x - width, side * height, 0],
          [x + width, side * height, 0],
          [x + width * 0.68, side * height * 0.17, length],
          [x - width * 0.68, side * height * 0.17, length]
        )
        jets.face(
          0x0063e5,
          [x + side * width, height, 0],
          [x + side * width, -height, 0],
          [x + side * width * 0.68, -height * 0.17, length],
          [x + side * width * 0.68, height * 0.17, length]
        )
      }
    }
  }
  return jets.geometry()
}

export function shadow() {
  const map = texture(128, 128, c => {
    const fade = c.createRadialGradient(64, 64, 5, 64, 64, 64)
    fade.addColorStop(0, "#050715ed")
    fade.addColorStop(0.6, "#070a17a8")
    fade.addColorStop(1, "#06071900")
    c.fillStyle = fade
    c.fillRect(0, 0, 128, 128)
  })
  return {
    material: new MeshBasicMaterial({ map, transparent: true, depthWrite: false }),
    geometry: new PlaneGeometry(6, 8).rotateX(-Math.PI / 2)
  }
}

export function ship(accent: number, player: boolean) {
  const body = new Panels()
  const lamps = new Panels()
  fuselage(body, accent)
  for (const side of [-1, 1]) {
    wing(body, lamps, side, accent, player)
    if (player) raceNumber(body, side)
    engine(body, lamps, side * 0.54)
  }
  const plasma = new MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    depthWrite: false,
    opacity: 0.45
  })
  plasma.forceSinglePass = true
  return {
    hull: {
      geometry: body.geometry(),
      material: new MeshPhongMaterial({ vertexColors: true, side: DoubleSide, shininess: 45 })
    },
    lights: {
      geometry: lamps.geometry(),
      material: new MeshBasicMaterial({ vertexColors: true, side: DoubleSide })
    },
    plumes: { geometry: plumes(), material: plasma }
  }
}
