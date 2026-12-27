import { alloy, carbon, glass, Panels, pearl, titanium, type Point, type Section } from "./ship-panels.ts"

// Local axes are shared with the race's contact capsule. The nose points
// along -Z. Each builder returns the mounts for both its nozzles and trails.
export type Mount = readonly [x: number, radiusX: number, radiusY: number, section: "round" | "square"]
interface Frame {
  body: Panels
  lights: Panels
  accent: number
}
export type Model = (frame: Frame) => readonly Mount[]

const sides = [-1, 1] as const
const mix = (a: number, b: number, t: number) => a + (b - a) * t

// Interpolate the centre and both radii along each fairing. Rings at the
// design stations are exact, so mounts can land on the surface precisely.
function profile(sections: readonly Section[], v: number): Section {
  const p = v * (sections.length - 1)
  const i = Math.min(Math.floor(p), sections.length - 2)
  const t = p - i
  const a = sections[Math.max(0, i - 1)]!
  const b = sections[i]!
  const c = sections[i + 1]!
  const d = sections[Math.min(i + 2, sections.length - 1)]!
  function cubic(k: 0 | 1 | 2 | 3 | 4) {
    const start = b[k]
    const end = c[k]
    const left = (end - a[k]) * 0.5
    const right = (d[k] - start) * 0.5
    return mix(start, end, t) + t * (1 - t) * mix(left + start - end, end - start - right, t)
  }
  return [cubic(0), cubic(1), cubic(2), cubic(3), cubic(4)]
}

type Deck = (u: number, v: number, lift?: number) => Point

// From inboard to outboard over the crown, then back under the carbon
// floor. Paint bands share their boundaries, including on a curved panel.
function fairing(
  { body }: Frame,
  side: number,
  bands: readonly [end: number, color: number][],
  ...sections: Section[]
): Deck {
  const skin: Deck = (u, v, lift = 0) => {
    const [z, x, y, w, h] = profile(sections, v)
    const angle = (u - 0.5) * Math.PI
    return [side * (x + (w + lift) * Math.sin(angle)), y + (h + lift) * Math.cos(angle), z]
  }
  const rows = 4 * (sections.length - 1)
  let start = 0
  for (const [end, color] of bands) {
    body.patch(color, Math.max(1, Math.round((end - start) * 20)), rows, (u, v) => skin(mix(start, end, u), v))
    start = end
  }
  body.patch(carbon, 10, rows, (u, v) => skin(1 + u, v))
  for (const end of [0, 1]) body.face(carbon, ...Array.from({ length: 24 }, (_, i) => skin(i / 12, end)))
  return skin
}

// Smoked bubble with a swept windscreen hoop, brushed sill and spine.
function canopy({ body }: Frame, x: number, y: number, z: number, radius: number, length: number) {
  const dome: Deck = (u, v, lift = 0) => {
    const pitch = Math.PI * (v - 0.5)
    const arc = u * Math.PI
    const taper = Math.cos(pitch) * (0.94 + 0.26 * Math.sin(pitch))
    return [
      x + (radius + lift) * taper * Math.cos(arc),
      y + 0.096 * Math.sin(pitch) + (0.91 * radius + lift) * taper * Math.sin(arc),
      z + length * Math.sin(pitch)
    ]
  }
  body.patch(glass, 24, 28, dome)
  for (const side of [0, 1]) {
    body.patch(carbon, 4, 28, (u, v) => dome(side + (u - 0.5) * 0.18, v, 0.016))
    body.patch(titanium, 1, 28, (u, v) => dome(side + (u - 0.5) * 0.05, v, 0.021))
  }
  body.patch(alloy, 24, 1, (u, v) => dome(u, 0.7 + v * 0.024 - Math.sin(Math.PI * u) * 0.068, 0.011))
  body.patch(titanium, 1, 20, (u, v) => dome(0.496 + u * 0.008, 0.07 + 0.56 * v, 0.009))
}

type Chord = readonly [x: number, y: number, z: number, length: number]

// A cambered aerofoil between two chords. The same construction makes a
// vertical tail, a horizontal wing or a canted blade with a lit trailing edge.
function foil({ body, lights }: Frame, side: number, root: Chord, tip: Chord, paint: number) {
  const dx = tip[0] - root[0]
  const dy = tip[1] - root[1]
  const span = Math.hypot(dx, dy)
  const skin = (u: number, v: number, face: number): Point => {
    const h = (0.018 + Math.sin(Math.PI * u) * (0.082 - 0.061 * v)) * face
    return [
      side * (mix(root[0], tip[0], v) - (h * dy) / span),
      mix(root[1], tip[1], v) + (h * dx) / span,
      mix(root[2], tip[2], v) + u * mix(root[3], tip[3], v)
    ]
  }
  for (const face of sides) {
    body.patch(paint, 10, 4, (u, v) => skin(u, 0.69 * v, face))
    body.patch(carbon, 10, 2, (u, v) => skin(u, 0.69 + 0.12 * v, face))
    body.patch(paint, 10, 2, (u, v) => skin(u, 0.81 + 0.19 * v, face))
    // Two carbon flashes follow the curved leading edge.
    for (const offset of [0.083, 0.277]) {
      body.patch(carbon, 3, 6, (u, v) => skin(offset + 0.135 * u * (1 - v) - 0.064 * v, 0.676 * v, 1.17 * face))
    }
  }
  for (const edge of [0, 1]) {
    body.patch(carbon, 10, 1, (u, v) => skin(u, edge, 2 * v - 1))
    body.patch(alloy, 1, 4, (u, v) => skin(edge, v, 2 * u - 1))
  }
  lights.patch(0xff2420, 1, 2, (u, v) => skin(1.008, 0.12 + 0.84 * v, 1.6 * u - 0.8))
}

function vents(body: Panels, deck: Deck, start: number, rows: number) {
  for (let i = 0; i < rows; i++) {
    const slot = start + i * 0.037
    body.patch(carbon, 10, 1, (u, v) => deck(0.33 + 0.28 * u, slot + v * 0.024 + 0.032 * u, 0.01))
    body.patch(titanium, 10, 1, (u, v) => deck(0.33 + 0.28 * u, slot + v * 0.006 + 0.032 * u, 0.015))
  }
}

// Stencil 01 on both shoulders. Compensate for the mirrored surfaces so
// the number reads the same way on either side, without a font texture.
function raceNumber(body: Panels, side: number, deck: Deck) {
  const point = (x: number, z: number) => deck(0.51 + side * (x - 0.023 * z), 0.495 + 0.143 * z, 0.008)
  const bar = (x: number, z: number, w: number, h: number) =>
    body.patch(carbon, 3, 4, (u, v) => point(x + u * w, z + v * h))
  bar(-0.135, 0, 0.12, 0.18)
  bar(-0.135, 0.82, 0.12, 0.18)
  bar(-0.135, 0.18, 0.039, 0.64)
  bar(-0.054, 0.18, 0.039, 0.64)
  bar(0.058, 0, 0.049, 1)
  body.patch(carbon, 3, 2, (u, v) => point(0.011 + 0.047 * u, 0.123 * (1 - u) + 0.186 * v))
}

// The pilot's interceptor. Two scimitar-shaped runners curl around a
// separate monocoque, leaving daylight through the front suspension.
export const peregrine: Model = frame => {
  const { body, lights, accent } = frame
  const spine = fairing(
    frame,
    1,
    [
      [0.18, carbon],
      [0.38, pearl],
      [0.62, accent],
      [0.82, pearl],
      [1, carbon]
    ],
    [-2.77, 0, 0.035, 0.09, 0.05],
    [-1.79, 0, 0.095, 0.38, 0.17],
    [-0.34, 0, 0.085, 0.6, 0.34],
    [0.89, 0, 0.08, 0.54, 0.38],
    [1.89, 0, 0.075, 0.34, 0.22],
    [2.53, 0, 0.052, 0.16, 0.09]
  )
  canopy(frame, 0, 0.355, -0.39, 0.54, 1.44)
  // Chevron gills down the centre and a short set of diffuser strakes aft.
  for (const side of sides) {
    for (let i = 0; i < 6; i++) {
      const blade = (u: number, v: number, lift: number) =>
        spine(0.5 + side * u * 0.2, 0.673 + 0.037 * i - u * 0.021 + v * 0.024, lift)
      body.patch(carbon, 6, 2, (u, v) => blade(u, v, 0.009))
      body.patch(titanium, 6, 1, (u, v) => blade(u, v * 0.24, 0.014))
    }
  }
  body.shell(
    carbon,
    [-2.62, 0, -0.02, 0.11, 0.045],
    [-0.43, 0, -0.11, 0.47, 0.17],
    [1.5, 0, -0.12, 0.61, 0.27],
    [2.411, 0, -0.14, 0.42, 0.16]
  )
  for (const side of sides) {
    const shoulder = fairing(
      frame,
      side,
      [
        [0.16, carbon],
        [0.29, accent],
        [0.7, pearl],
        [0.74, carbon],
        [0.92, accent],
        [1, alloy]
      ],
      [-2.62, 1.08, -0.018, 0.038, 0.042],
      [-1.74, 1.185, 0.04, 0.165, 0.167],
      [-0.33, 1.14, 0.086, 0.442, 0.325],
      [0.68, 1.023, 0.107, 0.616, 0.385],
      [1.56, 0.965, 0.057, 0.549, 0.371],
      [2.11, 0.945, -0.034, 0.426, 0.331]
    )
    raceNumber(body, side, shoulder)
    // Fine pinstripe and a small chequer just ahead of the race number.
    body.patch(carbon, 1, 22, (u, v) => shoulder(0.325 + 0.009 * u, 0.147 + 0.71 * v, 0.007))
    for (let i = 0; i < 9; i++) {
      body.patch(i < 2 ? accent : carbon, 1, 1, (u, v) =>
        shoulder(0.362 + (i + u) * 0.036, 0.456 + (v + (i % 2)) * 0.014, 0.008)
      )
    }
    vents(body, shoulder, 0.685, 4)
    for (const seam of [0.225, 0.462, 0.665, 0.865]) {
      body.patch(alloy, 18, 1, (u, v) => shoulder(0.085 + u * 0.86, seam + 0.003 * v - u * 0.032, 0.008))
      for (const x of [0.26, 0.68, 0.84])
        body.patch(titanium, 1, 1, (u, v) => shoulder(x + u * 0.018, seam + 0.006 + 0.006 * v - x * 0.037, 0.01))
    }
    // Leading-edge lamps, outboard intake and carbon floor.
    lights.patch(0x69fbff, 1, 8, (u, v) => shoulder(0.78 + u * 0.08, 0.025 + v * 0.31, 0.011))
    body.shell(
      carbon,
      [-0.47, side * 1.44, -0.052, 0.107, 0.06],
      [0.57, side * 1.643, -0.015, 0.17, 0.122],
      [1.87, side * 1.466, 0.01, 0.15, 0.089]
    )
    for (let i = 0; i < 6; i++) {
      const x = side * (1.79 - i * 0.026)
      const z = 0.58 + 0.167 * i
      body.shell(titanium, [z, x, -0.024, 0.026, 0.076], [z + 0.068, x + side * 0.013, 0.02, 0.022, 0.095])
    }
    for (const z of [-1.39, -0.95, 0.13, 0.44]) {
      body.shell(alloy, [z, side * 0.725, -0.045, 0.416, 0.041], [z + 0.13, side * 0.725, -0.044, 0.408, 0.057])
      body.shell(
        titanium,
        [z + 0.025, side * 0.725, 0.004, 0.4, 0.012],
        [z + 0.056, side * 0.725, 0.005, 0.4, 0.014]
      )
    }
    foil(frame, side, [1.47, 0.118, 0.12, 1.49], [1.986, 0.943, 1.82, 0.515], accent)
    // Raised sill surrounding a narrow outboard marker.
    body.shell(
      carbon,
      [1.516, side * 1.538, 0.092, 0.126, 0.059],
      [1.966, side * 1.455, 0.091, 0.153, 0.079],
      [2.073, side * 1.456, 0.128, 0.14, 0.062]
    )
    lights.shell(0xff1d1b, [2.066, side * 1.456, 0.126, 0.13, 0.021], [2.092, side * 1.456, 0.138, 0.121, 0.019])
    // Forked brake light over a tapered diffuser at the centre of the tail.
    body.shell(
      alloy,
      [1.84, side * 0.315, 0.032, 0.221, 0.132],
      [2.247, side * 0.235, 0.082, 0.191, 0.161],
      [2.448, side * 0.09, 0.041, 0.084, 0.082]
    )
    for (const y of [0.095, -0.018]) {
      const vane = (u: number, v: number, inset: number): Point => [
        side * (0.025 + 0.395 * u),
        y + 0.119 * u + 0.049 * v,
        2.581 - 0.134 * u + inset
      ]
      body.patch(carbon, 1, 1, (u, v) => vane(u, 2.33 * v - 0.665, 0))
      for (const edge of [0, 1]) body.patch(carbon, 1, 1, (u, v) => vane(u, 2.33 * edge - 0.665, -0.126 * v))
      lights.patch(0xff1f15, 1, 1, (u, v) => vane(u, v, 0.011))
    }
    for (const x of [0.07, 0.22, 0.37]) {
      body.shell(alloy, [1.82, side * x, -0.343, 0.034, 0.104], [2.47, side * x, -0.295, 0.013, 0.065])
    }
  }
  return [
    [-0.948, 0.505, 0.419, "round"],
    [0.948, 0.505, 0.419, "round"]
  ]
}

// A broad delta with a single slot exhaust and a high, full-width wing.
export const manta: Model = frame => {
  const { body, lights, accent } = frame
  fairing(
    frame,
    1,
    [
      [0.32, accent],
      [0.36, pearl],
      [0.64, carbon],
      [0.68, pearl],
      [1, accent]
    ],
    [-2.73, 0, -0.045, 0.25, 0.065],
    [-1.43, 0, 0.022, 0.56, 0.245],
    [0.28, 0, 0.07, 0.775, 0.335],
    [1.82, 0, 0.015, 1.039, 0.304],
    [2.37, 0, -0.068, 0.82, 0.188]
  )
  canopy(frame, 0, 0.3, -0.6, 0.495, 1.24)
  for (const side of sides) {
    const wing = fairing(
      frame,
      side,
      [
        [0.22, carbon],
        [0.54, accent],
        [0.61, pearl],
        [0.82, accent],
        [1, carbon]
      ],
      [-1.83, 0.41, 0.029, 0.054, 0.06],
      [-0.25, 0.855, 0.025, 0.402, 0.168],
      [1.28, 1.152, 0.017, 0.788, 0.238],
      [2.145, 1.316, 0.015, 0.637, 0.173],
      [2.46, 1.824, 0.087, 0.174, 0.09]
    )
    vents(body, wing, 0.43, 4)
    foil(frame, side, [0.96, 0.155, 0.964, 0.733], [1.26, 0.91, 1.83, 0.48], carbon)
    foil(frame, side, [0, 0.919, 1.88, 0.52], [1.929, 0.86, 1.665, 0.626], accent)
    body.shell(carbon, [1.465, side * 1.893, 0.852, 0.041, 0.036], [2.36, side * 1.893, 0.88, 0.036, 0.193])
    body.shell(carbon, [2.086, side * 1.496, 0.007, 0.401, 0.089], [2.469, side * 1.513, 0.027, 0.357, 0.112])
    for (const x of [1.23, 1.435, 1.64]) {
      lights.shell(0xff370d, [2.455, side * x, 0.022, 0.059, 0.071], [2.48, side * (x + 0.086), 0.03, 0.039, 0.067])
    }
  }
  return [[0, 1.064, 0.338, "square"]]
}

// A lightweight catamaran. Two exposed suspension yokes carry the small
// cockpit between long independent engine nacelles.
export const marlin: Model = frame => {
  const { body, lights, accent } = frame
  const keel = fairing(
    frame,
    1,
    [
      [0.375, accent],
      [0.625, pearl],
      [1, accent]
    ],
    [-1.975, 0, 0.051, 0.111, 0.097],
    [-0.715, 0, 0.098, 0.493, 0.288],
    [0.634, 0, 0.112, 0.515, 0.306],
    [1.933, 0, 0.047, 0.17, 0.19],
    [2.358, 0, 0.148, 0.077, 0.08]
  )
  canopy(frame, 0, 0.358, -0.153, 0.457, 1.038)
  vents(body, keel, 0.652, 3)
  for (const side of sides) {
    for (const z of [-0.915, 0.49]) {
      foil(frame, side, [0.29, 0.02, z, 0.515], [1.45, 0.018, z + 0.263, 0.275], titanium)
      body.shell(
        carbon,
        [z + 0.16, side * 0.76, -0.103, 0.538, 0.043],
        [z + 0.455, side * 0.76, -0.076, 0.552, 0.078]
      )
    }
    const pod = fairing(
      frame,
      side,
      [
        [0.258, pearl],
        [0.46, accent],
        [0.64, carbon],
        [0.742, pearl],
        [1, accent]
      ],
      [-2.736, 1.27, 0.075, 0.053, 0.048],
      [-1.461, 1.333, 0.016, 0.295, 0.211],
      [-0.356, 1.41, 0, 0.447, 0.302],
      [1.264, 1.332, 0, 0.562, 0.356],
      [2.245, 1.281, -0.061, 0.477, 0.317]
    )
    lights.patch(0x43edff, 2, 12, (u, v) => pod(0.491 + u * 0.062, 0.126 + 0.65 * v, 0.012))
    foil(frame, side, [1.744, 0.04, 0.03, 1.472], [1.961, 0.713, 0.364, 0.45], accent)
    foil(frame, side, [1.537, 0.232, 0.657, 1.249], [1.846, 1.108, 1.383, 0.48], pearl)
    body.shell(alloy, [1.27, side * 0.211, 0.086, 0.144, 0.068], [2.077, side * 0.866, 0.025, 0.113, 0.069])
    lights.shell(0xff2632, [1.37, side * 0.241, 0.144, 0.042, 0.023], [2.074, side * 0.816, 0.092, 0.047, 0.021])
  }
  return [
    [-1.281, 0.567, 0.398, "round"],
    [1.281, 0.567, 0.398, "round"]
  ]
}

// A forward-swept canard, narrow dorsal rudder and three short turbines.
export const hornet: Model = frame => {
  const { body, accent } = frame
  fairing(
    frame,
    1,
    [
      [0.184, carbon],
      [0.33, accent],
      [0.67, carbon],
      [0.816, accent],
      [1, carbon]
    ],
    [-2.66, 0, 0.106, 0.114, 0.061],
    [-1.51, 0, 0.059, 0.71, 0.272],
    [0, 0, 0.037, 0.883, 0.385],
    [1.615, 0, 0.004, 1.322, 0.34],
    [2.114, 0, 0, 1.109, 0.214]
  )
  canopy(frame, 0, 0.372, -0.976, 0.495, 1.139)
  foil(frame, 1, [0, 0.27, 0, 1.893], [0, 1.28, 1.71, 0.768], accent)
  for (const side of sides) {
    foil(frame, side, [0.42, 0.012, -1.64, 0.587], [1.366, 0.21, -2.364, 0.342], carbon)
    foil(frame, side, [0.83, 0.022, 0.57, 1.366], [1.932, 0.297, -1.359, 0.955], accent)
    const wing = fairing(
      frame,
      side,
      [
        [0.213, carbon],
        [0.537, accent],
        [0.634, pearl],
        [0.715, carbon],
        [1, accent]
      ],
      [-1.955, 1.946, 0.37, 0.05, 0.052],
      [-0.675, 1.81, 0.23, 0.184, 0.139],
      [0.496, 1.48, 0.126, 0.407, 0.184],
      [1.42, 1.067, 0.063, 0.479, 0.227],
      [2.245, 0.97, 0.004, 0.33, 0.156]
    )
    vents(body, wing, 0.657, 3)
  }
  return [
    [-0.896, 0.423, 0.314, "round"],
    [0, 0.46, 0.402, "round"],
    [0.896, 0.423, 0.314, "round"]
  ]
}

// The ring wing carries load around the cockpit. Its upper and lower arcs
// meet at the tips and taper into a pair of low, rectangular thrust ports.
export const halo: Model = frame => {
  const { body, accent, lights } = frame
  fairing(
    frame,
    1,
    [
      [0.32, accent],
      [0.4, pearl],
      [0.6, carbon],
      [0.68, pearl],
      [1, accent]
    ],
    [-2.685, 0, 0.053, 0.364, 0.083],
    [-1.724, 0, 0.039, 0.958, 0.261],
    [-0.104, 0, 0.02, 0.77, 0.35],
    [1.493, 0, 0.024, 1.159, 0.232],
    [2.271, 0, -0.069, 1.077, 0.176]
  )
  canopy(frame, 0, 0.306, -0.601, 0.624, 1.413)
  for (const side of sides) {
    const hoop = fairing(
      frame,
      side,
      [
        [0.144, carbon],
        [0.354, pearl],
        [0.825, accent],
        [1, carbon]
      ],
      [-2.554, 0.473, 0.016, 0.067, 0.068],
      [-1.27, 1.25, -0.016, 0.503, 0.166],
      [0.1, 1.752, 0.053, 0.268, 0.269],
      [1.376, 1.454, 0.202, 0.334, 0.204],
      [2.017, 1.179, 0.017, 0.197, 0.134]
    )
    lights.patch(0xf698ff, 2, 16, (u, v) => hoop(0.665 + 0.056 * u, 0.088 + 0.811 * v, 0.012))
    const arch = (u: number, v: number, face: number): Point => {
      const angle = v * 1.465
      const h = 0.026 + 0.044 * Math.sin(u * Math.PI)
      return [
        side * (1.713 + face * h) * Math.sin(angle),
        (1.024 + face * h) * Math.cos(angle) + 0.11,
        1.285 + 0.538 * u - 1.123 * v * v
      ]
    }
    for (const face of sides) body.patch(accent, 6, 16, (u, v) => arch(u, v, face))
    for (const edge of [0, 1]) body.patch(carbon, 1, 16, (u, v) => arch(edge, v, 2 * u - 1))
    lights.patch(0xff375e, 1, 16, (u, v) => arch(1.02, v, 1.57 * u - 0.785))
  }
  return [
    [-0.696, 0.649, 0.276, "square"],
    [0.696, 0.649, 0.276, "square"]
  ]
}

// Offset cockpit and a counterbalancing turbine on the long starboard boom.
export const lancer: Model = frame => {
  const { body, accent, lights } = frame
  const cockpit = fairing(
    frame,
    -1,
    [
      [0.293, carbon],
      [0.681, accent],
      [0.739, pearl],
      [1, carbon]
    ],
    [-2.63, 0.211, 0.052, 0.106, 0.091],
    [-1.17, 0.475, 0.095, 0.56, 0.236],
    [0, 0.576, 0.063, 0.754, 0.328],
    [1.5, 0.803, 0.038, 0.665, 0.285],
    [2.245, 0.874, 0.049, 0.389, 0.178]
  )
  canopy(frame, -0.532, 0.338, -0.368, 0.535, 1.34)
  vents(body, cockpit, 0.711, 4)
  const boom = fairing(
    frame,
    1,
    [
      [0.263, carbon],
      [0.437, accent],
      [0.61, pearl],
      [0.936, accent],
      [1, alloy]
    ],
    [-2.744, 1.566, 0.08, 0.053, 0.051],
    [-1.083, 1.241, 0.024, 0.307, 0.211],
    [0.47, 0.889, 0.063, 0.693, 0.312],
    [1.215, 0.777, -0.007, 0.877, 0.431],
    [2.277, 0.82, -0.031, 0.775, 0.299]
  )
  vents(body, boom, 0.54, 5)
  for (const z of [-0.895, 0.063, 1.083])
    body.shell(titanium, [z, 0.37, -0.053, 0.695, 0.087], [z + 0.343, 0.37, -0.094, 0.693, 0.13])
  foil(frame, -1, [1.078, 0, 0.481, 1.445], [1.94, 0.299, -0.563, 0.507], accent)
  foil(frame, -1, [1.083, 0.213, 0.429, 1.562], [1.58, 1.284, 1.896, 0.76], accent)
  foil(frame, 1, [1.35, 0.107, 0.149, 1.551], [1.939, 0.581, 1.695, 0.631], carbon)
  lights.patch(0xff7751, 1, 12, (u, v) => boom(0.73 + 0.054 * u, 0.035 + 0.922 * v, 0.013))
  return [
    [-0.874, 0.478, 0.322, "round"],
    [0.82, 0.856, 0.433, "square"]
  ]
}
