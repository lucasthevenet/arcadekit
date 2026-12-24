import type { Three } from "@arcadekit/three"
import { AdditiveBlending, Color, DoubleSide, MeshBasicMaterial, MeshStandardMaterial } from "three"
import { alloy, carbon, glass, Panels, pearl, surfaceMap, titanium, type Vertex } from "./ship-panels.ts"

type Point = Three.Vec3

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
  // A stretched bubble canopy with a polished sill and two narrow hoops.
  const dome = (u: number, v: number, trim = 0): Point => {
    const arc = Math.PI * u
    const angle = Math.PI * (v - 0.5)
    const taper = Math.cos(angle)
    const z = -0.45 + 1.38 * Math.sin(angle)
    return [(0.49 + trim) * taper * Math.cos(arc), 0.319 + 0.068 * z + (0.42 + trim) * taper * Math.sin(arc), z]
  }
  body.patch(glass, 22, 30, dome)
  body.patch(alloy, 22, 1, (u, v) => dome(u, 0.6 + v * 0.015, 0.01))
  for (const side of [0, 1]) {
    body.patch(titanium, 2, 22, (u, v) => dome(side + (u - 0.5) * 0.068, v, 0.012))
    body.patch(carbon, 1, 22, (u, v) => dome(side + (u - 0.5) * 0.035, v, 0.017))
  }
  body.patch(carbon, 22, 1, (u, v) => dome(u, 0.37 + 0.006 * v, 0.007))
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

// Keep the suspension arms and paint attached to the curved stabilizer.
function skid(body: Panels, lights: Panels, side: number, accent: number) {
  const rail = (u: number, v: number): Point => {
    const arc = 2 * Math.PI * u
    const sweep = Math.sin(Math.PI * v)
    const x = 1.04 + 0.896 * v + 0.111 * sweep
    const y = -0.133 * v + 0.038 * sweep
    const radius = 0.049 + 0.137 * sweep * (1.56 - 1.19 * v)
    return [side * (x + radius * Math.cos(arc)), y + 0.92 * radius * Math.sin(arc), -2.47 + 4.08 * v]
  }
  for (const [paint, start, end] of [
    [pearl, -0.045, 0.415],
    [alloy, 0.415, 0.478],
    [carbon, 0.478, 0.859],
    [accent, 0.859, 0.955]
  ] as const) {
    body.patch(paint, paint === pearl ? 12 : 4, 24, (u, v) => rail(start + u * (end - start), v))
  }
  for (const end of [0, 1]) {
    body.face(carbon, ...Array.from({ length: 24 }, (_, i) => rail(i / 24, end)))
  }
  body.patch(accent, 4, 18, (u, v) => {
    const [x, y, z] = rail(0.108 + 0.142 * u, 0.035 + 0.805 * v)
    return [x + 0.002 * side, y + 0.003, z]
  })
  for (const v of [0.235, 0.54, 0.79, 0.94]) {
    const [x, y, z] = rail(0.25, v)
    const outer = Math.abs(x)
    const center = 0.5 * (0.41 + outer)
    const width = 0.5 * (outer - 0.41)
    const h = Math.min(y - 0.059, -0.109)
    body.shell(alloy, [z - 0.023, side * center, h, width, 0.045], [z + 0.119, side * center, h, width, 0.051])
    body.shell(
      titanium,
      [z + 0.016, side * center, h + 0.046, width, 0.008],
      [z + 0.053, side * center, h + 0.051, width, 0.008]
    )
  }
  lights.shell(0x84faff, [1.575, side * 1.936, -0.122, 0.034, 0.02], [1.614, side * 1.936, -0.122, 0.029, 0.015])
}

function wing(body: Panels, lights: Panels, side: number, accent: number, player: boolean) {
  skid(body, lights, side, accent)

  // The deck, its rolled edges and the livery use the same surface, so
  // stripes follow the crown of the wing as it sweeps back into the lamps.
  body.shell(
    carbon,
    [-0.94, side * 0.83, 0.025, 0.25, 0.07],
    [0.28, side * 1.12, 0.05, 0.55, 0.21],
    [2.1, side * 1.15, 0.05, 0.36, 0.15]
  )
  const deck = (u: number, v: number, lift = 0): Point => {
    const shoulder = 0.99 - 0.63 * (1 - v) ** 4 + 0.16 * Math.sin(Math.PI * v)
    const x = 0.5 + shoulder * u
    const y = 0.39 + 0.07 * Math.sin(v * Math.PI) - 0.19 * (u - 0.3) ** 2 - 0.145 * (1 - v) ** 5 - 0.115 * v ** 7
    return [side * x, y + lift, -0.83 + 3.08 * v - 0.12 * (1 - u)]
  }
  body.patch(pearl, 12, 24, deck)
  // Return the fairing around the outside and seal both ends.
  for (const edge of [0, 1]) {
    body.patch(pearl, 4, 24, (u, v) => {
      const [x, y, z] = deck(edge, v)
      return [x + side * (edge ? 1 : -1) * 0.039 * Math.sin(u * Math.PI), y - 0.17 * u, z - 0.055 * u]
    })
    body.patch(pearl, 12, 3, (u, v) => {
      const [x, y, z] = deck(u, edge)
      return [x, y - 0.17 * v, z - 0.055 * v]
    })
  }
  const stripe = (start: number, w: number, paint: number) =>
    body.patch(paint, 2, 18, (u, v) => deck(start + w * u - 0.082 * v, 0.148 + 0.85 * v, 0.003))
  stripe(0.695, 0.044, accent)
  stripe(0.759, 0.197, accent)
  stripe(0.974, 0.009, alloy)
  stripe(0.162, 0.012, titanium)
  if (player) raceNumber(body, side, deck)
  else stripe(0.25, 0.29, accent)
  for (const v of [0.18, 0.59, 0.919]) {
    body.patch(alloy, 16, 1, (u, w) => deck(u, v + w * 0.003, 0.004))
    for (const x of [0.11, 0.62, 0.962])
      body.patch(titanium, 1, 1, (u, w) => deck(x + 0.02 * u, v + 0.01 + 0.007 * w, 0.005))
  }
  for (let i = 0; i < 3; i++)
    body.patch(alloy, 2, 3, (u, v) => deck(0.26 + 0.079 * i + 0.05 * u - 0.075 * v, 0.716 + 0.07 * v, 0.004))
  // Recessed intakes and thin radiator vanes.
  for (const h of [-0.102, 0.134])
    body.shell(titanium, [0.337, side * 1.641, h, 0.064, 0.014], [1.447, side * 1.555, h, 0.078, 0.013])
  body.shell(carbon, [0.334, side * 1.64, 0.015, 0.031, 0.114], [1.45, side * 1.544, 0.015, 0.043, 0.114])
  for (let i = 0; i < 7; i++) {
    const x = side * (1.68 - 0.012 * i)
    body.shell(
      alloy,
      [0.41 + 0.148 * i, x, 0.007, 0.018, 0.116],
      [0.49 + 0.148 * i, x + 0.01 * side, 0.029, 0.018, 0.12]
    )
  }

  stabilizer(body, lights, side, accent)
  taillight(body, lights, side)
}

// A swept carbon aerofoil, broad at the root and thin at the trailing edge.
function stabilizer(body: Panels, lights: Panels, side: number, accent: number) {
  const fin = (u: number, v: number, face: number): Point => [
    side * (1.088 + 0.31 * v + face * (0.017 + 0.048 * Math.sin(Math.PI * u) * (1 - 0.53 * v))),
    0.379 + 0.555 * v + 0.049 * Math.sin(Math.PI * u),
    0.971 + 1.057 * u + 0.873 * v - 0.29 * u * v
  ]
  for (const face of [-1, 1]) {
    body.patch(carbon, 14, 6, (u, v) => fin(u, v, face))
    for (const [start, end] of [
      [0.51, 0.57],
      [0.621, 0.88]
    ] as const)
      body.patch(accent, 5, 6, (u, v) => fin(start + (end - start) * u + 0.045 * v, v, face * 1.095))
  }
  for (const edge of [0, 1]) {
    body.patch(alloy, 1, 6, (u, v) => fin(edge, v, u * 2 - 1))
    body.patch(carbon, 14, 1, (u, v) => fin(u, edge, v * 2 - 1))
  }
  body.shell(
    alloy,
    [0.904, side * 1.088, 0.439, 0.055, 0.023],
    [1.18, side * 1.088, 0.449, 0.088, 0.041],
    [2.033, side * 1.088, 0.362, 0.039, 0.035]
  )
  lights.patch(accent, 1, 5, (u, v) => fin(1.008, 0.065 + 0.903 * v, 1.3 * u - 0.65))
}

// Slim, outward swept LED tail lights behind a polished bezel.
function taillight(body: Panels, lights: Panels, side: number) {
  const tail = (u: number, v: number, offset: number): Point => [
    side * (1.025 + 0.407 * u + 0.037 * v),
    0.035 + 0.138 * v + 0.023 * u,
    2.214 + 0.039 * u + offset
  ]
  body.shell(carbon, [2.081, side * 1.217, 0.116, 0.247, 0.102], [2.202, side * 1.234, 0.117, 0.214, 0.084])
  for (const edge of [0, 1]) {
    const wall = (x: number, y: number, v: number): Point => {
      const [a, b, c] = tail(x, y, 0)
      return [a + side * (x - 0.5) * 0.066 * v, b + (y - 0.5) * 0.058 * v, c - 0.086 * v]
    }
    body.patch(alloy, 1, 1, (u, v) => wall(edge, u, v))
    body.patch(carbon, 1, 1, (u, v) => wall(u, edge, v))
  }
  for (const [color, inset] of [
    [alloy, 0.0],
    [carbon, 0.045]
  ] as const)
    body.patch(color, 1, 1, (u, v) => tail(inset + u * (1 - 2 * inset), inset + v * (1 - 2 * inset), inset * 0.1))
  for (const y of [0.22, 0.58]) {
    lights.patch(0xff1813, 1, 1, (u, v) => tail(0.08 + u * 0.84, y + v * 0.22, 0.009))
    for (let i = 0; i < 9; i++)
      lights.patch(0xff9372, 1, 1, (u, v) => tail(0.103 + 0.089 * i + 0.068 * u, y + 0.065 + v * 0.079, 0.012))
  }
}

function engine(body: Panels, lights: Panels, x: number) {
  // Superelliptical nozzles have long flat sides with smoothly rounded
  // corners. Follow a single profile up the cowling and back down the throat.
  const rim = (u: number, z: number, w: number, h: number): Point => {
    const c = Math.cos(2 * Math.PI * u),
      s = Math.sin(2 * Math.PI * u)
    const radius = (c ** 4 + s ** 4) ** -0.25
    return [x + w * c * radius, -0.123 + h * s * radius, z]
  }
  let start: [number, number, number] = [1.63, 0.5, 0.365]
  for (const [surface, paint, z, w, h] of [
    [body, carbon, 1.91, 0.519, 0.366],
    [body, titanium, 1.963, 0.516, 0.365],
    [body, alloy, 1.994, 0.501, 0.35],
    [body, carbon, 2.22, 0.493, 0.34],
    [body, titanium, 2.249, 0.495, 0.34],
    [body, carbon, 2.282, 0.474, 0.325],
    [body, alloy, 2.47, 0.472, 0.316],
    [body, titanium, 2.489, 0.468, 0.317],
    [body, carbon, 2.548, 0.466, 0.31],
    [body, alloy, 2.645, 0.448, 0.296],
    [body, titanium, 2.68, 0.426, 0.279],
    [body, carbon, 2.68, 0.386, 0.24],
    [lights, 0x007bfe, 2.663, 0.375, 0.229],
    [body, alloy, 2.57, 0.352, 0.21],
    [body, titanium, 2.55, 0.339, 0.197],
    [lights, 0x009cff, 2.536, 0.325, 0.181],
    [lights, 0x00dfff, 2.51, 0.302, 0.151],
    [lights, 0x62faff, 2.483, 0.269, 0.115]
  ] as const) {
    surface.patch(paint, 32, 1, (u, v) => (v ? rim(u, z, w, h) : rim(u, ...start)))
    start = [z, w, h]
  }
  lights.face(0xffffff, ...Array.from({ length: 32 }, (_, i) => rim(i / 32, ...start)))
  // Outer cooling jackets and alternating recessed ribs.
  for (let i = 0; i < 24; i++) {
    body.patch(i % 3 ? alloy : titanium, 2, 1, (u, v) =>
      rim((i + 0.73 * u) / 24, 2.015 + 0.18 * v, 0.508 - 0.009 * v, 0.357 - 0.012 * v)
    )
    body.patch(alloy, 2, 1, (u, v) =>
      rim((i + 0.88 * u) / 24, 2.295 + 0.157 * v, 0.481 - 0.003 * v, 0.334 - 0.009 * v)
    )
    body.patch(titanium, 1, 1, (u, v) =>
      rim((i + 0.13 * u) / 24, 2.561 + 0.08 * v, 0.47 - 0.018 * v, 0.314 - 0.014 * v)
    )
  }
  for (let i = 0; i < 12; i++) {
    lights.patch(0x0088ff, 1, 1, (u, v) =>
      rim((i + 0.05 * u) / 12, 2.567 + 0.089 * v, 0.355 + 0.021 * v, 0.211 + 0.017 * v)
    )
  }
  for (let i = -2; i <= 2; i++)
    body.shell(alloy, [2.229, x + 0.089 * i, 0.224, 0.031, 0.015], [2.54, x + 0.089 * i, 0.191, 0.03, 0.013])
}

// Stencil the number on both wings without font or texture dependencies.
function raceNumber(body: Panels, side: number, deck: (u: number, v: number, lift: number) => Point) {
  const point = (x: number, z: number): Point =>
    deck(0.403 + side * (1.14 * x - 0.053 * z), 0.219 + 0.308 * z, 0.004)
  const bar = (x: number, z: number, w: number, h: number) =>
    body.patch(carbon, 3, 6, (u, v) => point(x + u * w, z + v * h))
  bar(-0.156, 0, 0.14, 0.16)
  bar(-0.156, 0.84, 0.14, 0.16)
  bar(-0.156, 0.16, 0.045, 0.68)
  bar(-0.061, 0.16, 0.045, 0.68)
  bar(0.021, 0, 0.14, 0.16)
  body.patch(carbon, 2, 8, (u, v) => point(0.113 + 0.048 * u - 0.086 * v, 0.16 + 0.84 * v))
}

// Concentric ion cones stay luminous even from a low side view. The core,
// outer sheath and individual filaments share a single additive draw.
function plumes(player: boolean) {
  const jets = new Panels("light", player)
  for (const x of [-0.54, 0.54]) {
    const point = (u: number, radius: number): Vertex => [
      x + radius * Math.cos(2 * Math.PI * u),
      radius * 0.64 * Math.sin(2 * Math.PI * u),
      0.32,
      0.26 * (1 - radius) ** 2
    ]
    jets.patch(0x008bff, 20, 5, point)
    function jet(
      color: number,
      offset: number,
      y: number,
      width: number,
      height: number,
      length: number,
      alpha: number
    ) {
      jets.patch(color, 10, 5, (u, v) => {
        const a = Math.PI * 2 * u
        const taper = 1 - 0.59 * v
        return [
          x + offset + taper * width * Math.cos(a),
          y + taper * height * Math.sin(a),
          length * v,
          alpha * (1 - v) ** 1.3
        ]
      })
    }
    jet(0x006bff, 0, 0, 0.356, 0.163, 1.23, 0.21)
    jet(0x00cfff, 0, 0, 0.249, 0.092, 1.08, 0.47)
    jet(0x94ffff, 0, 0, 0.146, 0.052, 0.893, 0.8)
    for (let i = -4; i <= 4; i += player ? 1 : 2) {
      jet(
        i % 2 ? 0x14daff : 0xfaffff,
        0.055 * i,
        0.034 * Math.sin(5 * i),
        0.014,
        0.017,
        0.88 + 0.376 * Math.cos(4 * i),
        0.88
      )
    }
  }
  return jets.geometry()
}

export function createShip(accent: number, player: boolean) {
  const body = new Panels("paint", player)
  const lights = new Panels("light", player)
  fuselage(body, accent)
  for (const side of [-1, 1]) {
    wing(body, lights, side, accent, player)
    engine(body, lights, side * 0.54)
  }

  const hull = body.geometry()
  const lamps = lights.geometry()
  const flame = plumes(player)
  const finish = surfaceMap(player)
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
    color: new Color(1.38, 1.9, 2.3),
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
          position: [0, -0.123, 2.517],
          scale: [1, flare, (0.66 + power * power * 2.42) * flare]
        })
      ]
    },
    dispose() {
      for (const resource of [hull, lamps, flame, finish, paint, neon, plasma]) resource.dispose()
    }
  }
}
