import type { Three } from "@arcadekit/three"
import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  DataTexture,
  DoubleSide,
  Float32BufferAttribute,
  MeshBasicMaterial,
  MeshStandardMaterial
} from "three"

type Point = Three.Vec3
type Vertex = readonly [x: number, y: number, z: number, alpha?: number]
type Section = readonly [z: number, x: number, y: number, halfWidth: number, halfHeight: number]

const carbon = 0x141922
const titanium = 0x96abc1
const pearl = 0xefecea
const glass = 0x123652

// One texel per finish, using Three's standard green roughness and blue
// metalness channels. The livery colors share the pearl paint's finish.
const finishes = [
  [pearl, 0.3, 0.24],
  [carbon, 0.48, 0.26],
  [titanium, 0.23, 0.9],
  [glass, 0.09, 0.64]
] as const
const finishU = new Map<number, number>(finishes.map(([base], i) => [base, (i + 0.5) / finishes.length]))

function surfaceMap() {
  const pixels = finishes.flatMap(([, roughness, metalness]) => [0, roughness * 255, metalness * 255, 255])
  const map = new DataTexture(new Uint8Array(pixels), finishes.length, 1)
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
class Panels {
  private readonly points: number[] = []
  private readonly colors: number[] = []
  private readonly uv: number[] = []

  constructor(private readonly surface: "paint" | "light") {}

  face(paint: number, ...corners: Vertex[]) {
    const color = new Color(paint)
    const u = finishU.get(paint) ?? finishU.get(pearl)!
    for (let i = 2; i < corners.length; i++) {
      for (const [x, y, z, alpha = 1] of [corners[0]!, corners[i - 1]!, corners[i]!]) {
        this.points.push(x, y, z)
        this.colors.push(color.r, color.g, color.b, alpha)
        if (this.surface === "paint") this.uv.push(u, 0.5)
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
    geometry.setAttribute("position", new Float32BufferAttribute(this.points, 3))
    geometry.setAttribute("color", new Float32BufferAttribute(this.colors, 4))
    if (this.surface === "paint") {
      geometry.setAttribute("uv", new Float32BufferAttribute(this.uv, 2))
      geometry.computeVertexNormals()
    }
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
    glass,
    [-1.75, 0, 0.24, 0.25, 0.025],
    [-0.56, 0, 0.43, 0.42, 0.215],
    [-0.11, 0, 0.46, 0.42, 0.2],
    [0.71, 0, 0.36, 0.33, 0.04]
  )
  body.shell(
    glass,
    [-1.58, 0, 0.311, 0.18, 0.006],
    [-0.56, 0, 0.647, 0.297, 0.006],
    [-0.12, 0, 0.663, 0.302, 0.006]
  )
  body.shell(carbon, [-0.11, 0, 0.656, 0.304, 0.009], [0.11, 0, 0.59, 0.322, 0.009])
  body.shell(titanium, [-0.12, 0, 0.66, 0.305, 0.009], [-0.06, 0, 0.643, 0.31, 0.009])
  body.shell(pearl, [0.46, 0, 0.405, 0.34, 0.082], [0.84, 0, 0.37, 0.41, 0.065], [1.93, 0, 0.18, 0.22, 0.045])
  for (let n = 0; n < 7; n++) {
    const z = 0.93 + n * 0.116
    const w = 0.29 - n * 0.018
    const y = 0.428 - n * 0.022
    body.shell(carbon, [z, 0, y, w, 0.011], [z + 0.074, 0, y - 0.005, w - 0.035, 0.02])
    body.face(
      titanium,
      [-w, y + 0.013, z],
      [w, y + 0.013, z],
      [w, y + 0.015, z + 0.025],
      [-w, y + 0.015, z + 0.025]
    )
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

  // Recessed running lights on the skids and the trailing edge of each fin.
  body.shell(carbon, [1.27, side * 1.89, -0.105, 0.082, 0.058], [1.61, side * 1.944, -0.13, 0.056, 0.053])
  lights.shell(0x84faff, [1.44, side * 1.93, -0.085, 0.051, 0.015], [1.62, side * 1.944, -0.115, 0.049, 0.022])
  lights.face(
    accent,
    fin(1.01, 0.06, -0.025),
    fin(1.01, 0.06, 0.025),
    fin(1.01, 0.94, 0.025),
    fin(1.01, 0.94, -0.025)
  )

  // Twin segmented brake lamps.
  body.shell(carbon, [2, side * 1.295, 0.055, 0.23, 0.14], [2.26, side * 1.25, 0.08, 0.21, 0.085])
  for (const y of [0.05, 0.11]) {
    lights.shell(0xff1712, [2.26, side * 1.25, y, 0.184, 0.023], [2.27, side * 1.25, y, 0.17, 0.022])
    lights.face(
      0xff9675,
      [side * 1.11, y, 2.273],
      [side * 1.39, y, 2.273],
      [side * 1.36, y + 0.016, 2.273],
      [side * 1.14, y + 0.016, 2.273]
    )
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

  // The bevels turn back into the engine so the light sits inside a polished
  // rim. Alternating dark and luminous bands expose the profile at idle.
  let rim = chamfer(2.59, x, -0.123, 0.418, 0.263)
  for (const [surface, color, z, w, h] of [
    [body, titanium, 2.68, 0.406, 0.25],
    [body, carbon, 2.68, 0.37, 0.216],
    [lights, 0x009eef, 2.655, 0.35, 0.196],
    [body, titanium, 2.645, 0.317, 0.16],
    [lights, 0x00c9ff, 2.64, 0.28, 0.132],
    [lights, 0x69faff, 2.637, 0.238, 0.087]
  ] as const) {
    const inner = chamfer(z, x, -0.123, w, h)
    rim.forEach((p, i) => {
      const next = (i + 1) % rim.length
      surface.face(color, p, rim[next]!, inner[next]!, inner[i]!)
    })
    rim = inner
  }
  lights.face(0xeaffff, ...rim)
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

// Taper each ribbon to a transparent point and feather its edges. Stacking
// these in additive light yields a hot core, two filaments and a blue halo.
function plumes() {
  const jets = new Panels("light")
  for (const x of [-0.54, 0.54]) {
    const rim = (i: number): Vertex => [
      x + 0.86 * Math.cos((i * Math.PI) / 10),
      0.5 * Math.sin((i * Math.PI) / 10),
      0,
      0
    ]
    for (let i = 0; i < 20; i++) jets.face(0x008bff, [x, 0, 0, 0.57], rim(i), rim(i + 1))

    function ribbon(offset: number, width: number, length: number, color: number, alpha: number) {
      const center = x + offset
      const tip: Vertex = [center, 0, length, 0]
      for (const side of [-1, 1]) {
        jets.face(
          color,
          [center, 0, 0, alpha],
          [center + side * width, 0, 0, 0],
          [center + side * width * 0.62, 0, length, 0],
          tip
        )
      }
    }
    ribbon(0, 0.55, 1.25, 0x006fff, 0.64)
    ribbon(0, 0.32, 1.04, 0x00dfff, 1)
    ribbon(0, 0.145, 0.66, 0xcaffff, 1)
    for (const side of [-1, 1]) {
      ribbon(side * 0.174, 0.084, 1.28, 0x30ffff, 0.82)
      ribbon(side * 0.25, 0.04, 0.79, 0x008aff, 0.65)
    }
  }
  return jets.geometry()
}

export function createShip(accent: number, player: boolean) {
  const body = new Panels("paint")
  const lights = new Panels("light")
  fuselage(body, accent)
  for (const side of [-1, 1]) {
    wing(body, lights, side, accent, player)
    if (player) raceNumber(body, side)
    engine(body, lights, side * 0.54)
  }

  const hull = body.geometry()
  const lamps = lights.geometry()
  const flame = plumes()
  const finish = surfaceMap()
  const paint = new MeshStandardMaterial({
    vertexColors: true,
    side: DoubleSide,
    metalness: 1,
    roughness: 1,
    metalnessMap: finish,
    roughnessMap: finish,
    envMapIntensity: 0.87
  })
  const neon = new MeshBasicMaterial({ color: new Color(1.85, 1.6, 2), vertexColors: true, side: DoubleSide })
  const plasma = new MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    depthWrite: false,
    opacity: 0.82
  })
  plasma.forceSinglePass = true

  return {
    draw(h: Three.Draw, power: number, time: number): Three.Node[] {
      const flare = 1 + 0.04 * Math.sin(time * 64) + 0.06 * Math.sin(time * 39)
      return [
        h.mesh("hull", hull, paint, { castShadow: true, receiveShadow: true }),
        h.mesh("lights", lamps, neon),
        h.mesh("plumes", flame, plasma, {
          position: [0, -0.123, 2.685],
          scale: [1, flare, (0.19 + power * power * 2.36) * flare]
        })
      ]
    },
    dispose() {
      for (const resource of [hull, lamps, flame, finish, paint, neon, plasma]) resource.dispose()
    }
  }
}
