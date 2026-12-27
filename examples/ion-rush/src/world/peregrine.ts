import { alloy, carbon, pearl, titanium, type Panels, type Point, type Section } from "./ship-panels.ts"
import { cockpit, intake, pipe, sides, type Frame, type Model } from "./ship-parts.ts"

const bronze = 0xc58346
const enamel = 0x303943
const dark = 0x0b101a

// A flat sheet between two stations of a side pod. Artwork and panel seams
// follow the slope of the sheet, even where the body widens over the engine.
type Sheet = (u: number, v: number, lift?: number) => Point
function armor(body: Panels, side: number, paint: number, start: Section, end: Section): Sheet {
  const mirror = ([z, x, y, w, h]: Section): Section => [z, x * side, y, w, h]
  body.shell(paint, mirror(start), mirror(end))
  return (u, v, lift = 0.005) => {
    const at = (k: number) => start[k]! + v * (end[k]! - start[k]!)
    const half = at(3) - 0.5 * Math.min(at(3), at(4))
    return [side * (at(1) + half * u), at(2) + at(4) + lift, at(0)]
  }
}

function stripe(body: Panels, deck: Sheet, paint: number, u: number, w: number, from = 0, to = 1) {
  body.face(paint, deck(u, from), deck(u + w, from), deck(u + w, to), deck(u, to))
}

// Quarter-turn fasteners sit proud of each removable hatch.
function fasteners(body: Panels, deck: Sheet) {
  for (const u of [-0.83, 0.72]) {
    for (const v of [0.055, 0.945]) {
      const [x, y, z] = deck(u, v, 0.012)
      pipe(body, alloy, 0.03, [x, y - 0.009, z], [x, y + 0.006, z])
      pipe(body, titanium, 0.019, [x, y + 0.006, z], [x, y + 0.01, z])
    }
  }
}

// A stencil cut in six strokes. Both sides read 01 from the chase camera.
function raceNumber(body: Panels, deck: Sheet, side: number) {
  const point = (x: number, z: number) => deck(side * (x - 0.135 * z) + 0.18, 0.21 + 0.53 * z, 0.012)
  const stroke = (a: number, b: number, start: number, end: number) =>
    body.face(carbon, point(a, start), point(b, start), point(b, end), point(a, end))
  stroke(-0.65, 0.03, 0, 0.17)
  stroke(-0.65, 0.03, 0.83, 1)
  stroke(-0.65, -0.44, 0.17, 0.83)
  stroke(-0.18, 0.03, 0.17, 0.83)
  stroke(0.37, 0.59, 0, 1)
  body.face(carbon, point(0.15, 0.12), point(0.37, 0), point(0.37, 0.22), point(0.15, 0.32))
}

// Parallel runners enclose an open engine bay. The outer rail, headlamp,
// intake and removable upper panels are independent of the lower skid.
function runner(frame: Frame, side: number) {
  const { body, lights, accent } = frame
  const x = side * 0.905
  body.shell(
    carbon,
    [-2.67, x, -0.23, 0.441, 0.115],
    [-1.14, side * 1.041, -0.16, 0.48, 0.17],
    [0.87, side * 1.07, -0.1, 0.43, 0.18]
  )
  body.shell(
    titanium,
    [-2.71, x, -0.29, 0.421, 0.039],
    [-2.46, x, -0.28, 0.452, 0.04],
    [-0.65, side * 1.14, -0.22, 0.4, 0.024]
  )
  intake(frame, x, -0.063, -2.64, 0.402, 0.19)
  const nose = armor(body, side, pearl, [-2.645, 0.905, -0.04, 0.43, 0.225], [-2.27, 0.916, -0.01, 0.441, 0.241])
  const hood = armor(body, side, pearl, [-2.248, 0.916, -0.01, 0.442, 0.241], [-0.665, 1.018, 0.092, 0.484, 0.27])
  const ramp = armor(body, side, accent, [-0.642, 1.018, 0.092, 0.484, 0.27], [-0.42, 1.024, 0.09, 0.493, 0.263])
  for (const deck of [nose, hood]) {
    stripe(body, deck, accent, 0.22, 0.58)
    stripe(body, deck, carbon, 0.86, 0.088)
    stripe(body, deck, alloy, -0.975, 0.055)
  }
  fasteners(body, hood)
  // The hood latch and two crosswise straps break up the long top panel.
  stripe(body, hood, alloy, -0.91, 1.11, 0.174, 0.181)
  stripe(body, hood, carbon, -0.91, 1.11, 0.433, 0.446)
  body.shell(alloy, [-1.953, side * 0.817, 0.269, 0.066, 0.026], [-1.86, side * 0.822, 0.28, 0.062, 0.021])
  body.shell(titanium, [-1.921, side * 0.819, 0.291, 0.037, 0.011], [-1.79, side * 0.821, 0.286, 0.036, 0.014])
  const rail = (v: number, y: number): Point => [
    side * (1.363 + v * 0.142),
    0.024 + 0.1 * v + y,
    -2.245 + v * 1.574
  ]
  body.face(carbon, rail(0, -0.065), rail(1, -0.065), rail(1, 0.019), rail(0, 0.019))
  body.face(accent, rail(0, -0.1), rail(1, -0.1), rail(1, -0.074), rail(0, -0.074))
  stripe(body, ramp, carbon, 0.86, 0.088)
  body.shell(alloy, [-2.31, x, 0.03, 0.43, 0.19], [-2.17, x, 0.04, 0.431, 0.19])
  body.shell(carbon, [-0.69, side * 1.017, 0.063, 0.46, 0.278], [-0.39, side * 1.03, 0.054, 0.474, 0.26])
  // The marker runs across the top edge of a vertical radiator.
  lights.shell(0xfff6bc, [-2.705, x, 0.128, 0.333, 0.028], [-2.65, x, 0.127, 0.349, 0.033])
  for (let i = 0; i < 5; i++) {
    const v = 0.56 + i * 0.073
    body.face(carbon, hood(-0.81, v), hood(0.09, v + 0.044), hood(0.09, v + 0.092), hood(-0.81, v + 0.048))
    body.face(
      titanium,
      hood(-0.81, v + 0.04, 0.01),
      hood(0.09, v + 0.084, 0.01),
      hood(0.09, v + 0.092, 0.016),
      hood(-0.81, v + 0.048, 0.016)
    )
  }
  // Two exposed segments of suspension run into the side pod.
  for (const z of [-1.79, -1.43]) {
    pipe(body, titanium, 0.044, [side * 0.27, -0.02, z], [side * 0.62, -0.02, z])
    pipe(body, alloy, 0.071, [side * 0.37, -0.02, z], [side * 0.48, -0.02, z])
  }
  pipe(
    body,
    alloy,
    0.044,
    [side * 1.326, -0.125, -2.37],
    [side * 1.535, -0.067, -0.66],
    [side * 1.558, -0.05, 0.42]
  )
  pipe(body, bronze, 0.027, [side * 0.46, 0.14, -2.36], [side * 0.437, 0.164, -1.28], [side * 0.57, 0.29, -0.54])
}

// Slotted cylinder covers and a pair of copper feeds remain visible in the
// channel between the runners. Cross braces protect the lower intake.
function powerUnit(frame: Frame) {
  const { body } = frame
  body.shell(
    carbon,
    [-2.41, 0, -0.165, 0.308, 0.131],
    [-1.48, 0, -0.061, 0.355, 0.217],
    [-0.43, 0, 0.02, 0.52, 0.224]
  )
  body.shell(
    alloy,
    [-2.21, 0, -0.045, 0.193, 0.118],
    [-1.915, 0, 0.024, 0.165, 0.135],
    [-1.13, 0, 0.115, 0.22, 0.151]
  )
  for (const y of [-0.2, -0.093]) pipe(body, titanium, 0.031, [-0.62, y, -2.486], [0.62, y, -2.486])
  pipe(body, enamel, 0.1, [0, 0.074, -2.33], [0, 0.194, -1.38])
  for (const s of sides) {
    pipe(
      body,
      bronze,
      0.043,
      [s * 0.08, 0.038, -2.19],
      [s * 0.25, 0.126, -1.972],
      [s * 0.28, 0.223, -1.161],
      [s * 0.12, 0.267, -1.034]
    )
    for (let i = 0; i < 7; i++) {
      const z = -1.912 + i * 0.102
      body.shell(
        titanium,
        [z, s * 0.186, 0.115 + i * 0.017, 0.095, 0.06],
        [z + 0.054, s * 0.186, 0.115 + i * 0.017, 0.095, 0.06]
      )
    }
  }
  body.shell(carbon, [-1.31, 0, 0.253, 0.292, 0.102], [-0.68, 0, 0.293, 0.403, 0.12])
  intake(frame, 0, 0.255, -1.308, 0.282, 0.097)
}

// A separate armored saddle surrounds each thruster. The plates step up
// from the low waist to the raised engine covers behind the cockpit.
function saddle(frame: Frame, s: number) {
  const { body, lights, accent } = frame
  body.shell(
    alloy,
    [-0.585, s * 0.92, 0.028, 0.41, 0.214],
    [0.731, s * 1.117, 0.01, 0.616, 0.234],
    [1.9, s * 1.23, -0.08, 0.564, 0.288]
  )
  body.shell(
    carbon,
    [-0.337, s * 1.575, -0.08, 0.323, 0.24],
    [0.55, s * 1.54, -0.086, 0.432, 0.302],
    [1.95, s * 1.288, -0.098, 0.585, 0.352]
  )
  intake(frame, s * 1.561, -0.062, -0.336, 0.304, 0.204)
  const flare = armor(body, s, accent, [-0.34, 1.565, -0.042, 0.336, 0.241], [0.28, 1.546, 0.04, 0.441, 0.263])
  stripe(body, flare, carbon, -0.85, 0.102)
  const shoulder = armor(body, s, pearl, [0.302, 1.539, 0.038, 0.442, 0.273], [1.53, 1.328, 0.119, 0.585, 0.334])
  stripe(body, shoulder, accent, -0.99, 0.33)
  stripe(body, shoulder, accent, 0.794, 0.205)
  stripe(body, shoulder, carbon, -0.62, 0.041)
  raceNumber(body, shoulder, s)
  fasteners(body, shoulder)
  for (let i = 0; i < 8; i++) {
    const u = -0.41 + i * 0.138,
      v = 0.796 + (i % 2) * 0.042
    body.face(
      carbon,
      shoulder(u, v),
      shoulder(u + 0.138, v),
      shoulder(u + 0.138, v + 0.042),
      shoulder(u, v + 0.042)
    )
  }
  const casing = armor(body, s, accent, [1.55, 1.324, 0.11, 0.578, 0.342], [2.166, 1.28, 0.052, 0.562, 0.311])
  stripe(body, casing, carbon, -0.98, 0.274)
  stripe(body, casing, carbon, 0.84, 0.11)
  for (let i = 0; i < 4; i++) {
    const v = 0.105 + i * 0.192
    body.face(dark, casing(-0.54, v), casing(0.677, v), casing(0.677, v + 0.116), casing(-0.54, v + 0.116))
    body.face(
      alloy,
      casing(-0.54, v),
      casing(0.677, v),
      casing(0.677, v + 0.054, 0.052),
      casing(-0.54, v + 0.054, 0.052)
    )
  }
  // A narrow shoulder blade, clipped skid and stop light outline the tail.
  body.shell(
    carbon,
    [0.13, s * 1.936, -0.116, 0.057, 0.137],
    [1.62, s * 1.871, -0.063, 0.092, 0.226],
    [2.315, s * 1.803, -0.06, 0.085, 0.128]
  )
  body.shell(
    accent,
    [0.28, s * 1.939, -0.055, 0.062, 0.076],
    [1.55, s * 1.899, 0.038, 0.073, 0.131],
    [2.186, s * 1.809, -0.006, 0.061, 0.082]
  )
  body.shell(
    pearl,
    [0.73, s * 1.855, 0.204, 0.042, 0.046],
    [1.77, s * 1.809, 0.45, 0.059, 0.152],
    [2.199, s * 1.767, 0.486, 0.053, 0.199]
  )
  lights.shell(0xff2613, [2.2, s * 1.77, 0.479, 0.046, 0.152], [2.21, s * 1.77, 0.479, 0.046, 0.152])
  body.shell(carbon, [2.085, s * 1.266, 0.315, 0.502, 0.092], [2.26, s * 1.266, 0.296, 0.493, 0.076])
  lights.shell(0xff2015, [2.217, s * 1.266, 0.311, 0.421, 0.041], [2.267, s * 1.266, 0.305, 0.421, 0.033])
}

// The roll cage ties into the spine behind the windscreen. A stepped
// vent stack and exposed cooling lines give the chase view depth.
function tail(frame: Frame) {
  const { body, lights, accent } = frame
  body.shell(
    carbon,
    [0.54, 0, 0.014, 0.792, 0.344],
    [1.429, 0, -0.021, 0.764, 0.352],
    [2.38, 0, -0.086, 0.668, 0.293]
  )
  body.shell(alloy, [1.07, 0, 0.172, 0.563, 0.229], [2.33, 0, 0.037, 0.474, 0.202])
  for (let i = 0; i < 7; i++) {
    const z = 1.16 + i * 0.154,
      y = 0.404 - i * 0.018,
      w = 0.499 - i * 0.015
    body.shell(carbon, [z, 0, y, w, 0.044], [z + 0.096, 0, y + 0.037, w - 0.024, 0.052])
    body.shell(
      i === 0 ? accent : titanium,
      [z + 0.078, 0, y + 0.079, w - 0.026, 0.012],
      [z + 0.097, 0, y + 0.08, w - 0.026, 0.011]
    )
  }
  for (const s of sides) {
    const x = s * 0.576
    pipe(
      body,
      bronze,
      0.048,
      [x, 0.304, 1.1],
      [s * 0.635, 0.404, 1.28],
      [s * 0.658, 0.311, 1.891],
      [s * 0.663, 0.096, 2.34]
    )
    pipe(
      body,
      alloy,
      0.073,
      [s * 0.568, 0.226, 0.226],
      [s * 0.649, 0.469, 0.615],
      [s * 0.649, 0.439, 1.072],
      [s * 0.837, 0.316, 1.692]
    )
    for (let i = 0; i < 4; i++) {
      const z = 1.05 + i * 0.157
      pipe(
        body,
        titanium,
        0.018,
        [s * 0.694, 0.29, z],
        [s * 0.781, 0.368, z + 0.049],
        [s * 0.923, 0.364, z + 0.059]
      )
    }
    body.shell(alloy, [1.91, s * 0.587, -0.236, 0.111, 0.207], [2.546, s * 0.574, -0.25, 0.119, 0.205])
    lights.shell(0xff2818, [2.536, s * 0.574, -0.208, 0.081, 0.105], [2.56, s * 0.574, -0.208, 0.081, 0.105])
    // The exposed drive links and guard are visible from the chase camera.
    pipe(
      body,
      titanium,
      0.051,
      [s * 0.519, 0.33, 1.46],
      [s * 0.535, 0.333, 1.89],
      [s * 0.458, 0.248, 2.328],
      [s * 0.383, 0.09, 2.488],
      [s * 0.17, 0.062, 2.49]
    )
    pipe(
      body,
      bronze,
      0.036,
      [s * 0.756, 0.212, 1.794],
      [s * 0.697, 0.233, 2.271],
      [s * 0.596, 0.126, 2.445],
      [s * 0.56, -0.134, 2.56]
    )
    body.shell(alloy, [2.18, s * 0.22, 0.086, 0.124, 0.118], [2.426, s * 0.218, 0.056, 0.119, 0.105])
    pipe(body, titanium, 0.09, [s * 0.224, 0.075, 2.38], [s * 0.224, 0.075, 2.493])
    pipe(body, dark, 0.063, [s * 0.224, 0.075, 2.491], [s * 0.224, 0.075, 2.501])
    pipe(body, bronze, 0.038, [s * 0.224, 0.075, 2.497], [s * 0.224, 0.075, 2.514])
    for (let i = 0; i < 3; i++) {
      const z = 2.186 + 0.081 * i
      body.shell(
        titanium,
        [z, s * 0.218, 0.156 - i * 0.01, 0.126, 0.064],
        [z + 0.037, s * 0.218, 0.15 - i * 0.01, 0.116, 0.064]
      )
    }
  }
  pipe(
    body,
    titanium,
    0.039,
    [-0.66, 0.274, 1.33],
    [-0.624, 0.693, 0.921],
    [-0.417, 0.812, 0.765],
    [0.417, 0.812, 0.765],
    [0.624, 0.693, 0.921],
    [0.66, 0.274, 1.33]
  )
  pipe(
    body,
    carbon,
    0.046,
    [-0.671, 0.216, 1.16],
    [-0.562, 0.704, 0.753],
    [-0.428, 0.778, 0.678],
    [0.428, 0.778, 0.678],
    [0.562, 0.704, 0.753],
    [0.671, 0.216, 1.16]
  )
  body.shell(accent, [2.17, 0, 0.202, 0.132, 0.047], [2.514, 0, 0.109, 0.074, 0.044])
  pipe(
    body,
    alloy,
    0.029,
    [-0.556, -0.071, 2.39],
    [-0.423, -0.025, 2.586],
    [0.423, -0.025, 2.586],
    [0.556, -0.071, 2.39]
  )
  body.shell(carbon, [2.236, 0, -0.243, 0.55, 0.18], [2.577, 0, -0.262, 0.503, 0.145])
  for (let i = -3; i <= 3; i++)
    body.shell(alloy, [2.2, i * 0.134, -0.381, 0.021, 0.12], [2.646, i * 0.13, -0.366, 0.014, 0.14])
  lights.shell(0xff3014, [2.57, 0, -0.178, 0.403, 0.023], [2.591, 0, -0.176, 0.387, 0.02])
}

export const peregrine: Model = frame => {
  const { body, accent } = frame
  body.shell(
    carbon,
    [-1.088, 0, -0.018, 0.585, 0.239],
    [-0.418, 0, -0.02, 0.889, 0.349],
    [0.883, 0, 0.015, 0.888, 0.346],
    [1.375, 0, -0.046, 0.754, 0.278]
  )
  body.shell(
    pearl,
    [-0.984, 0, 0.151, 0.555, 0.122],
    [-0.514, 0, 0.199, 0.707, 0.143],
    [0.681, 0, 0.214, 0.699, 0.134],
    [1.1, 0, 0.186, 0.625, 0.104]
  )
  powerUnit(frame)
  for (const s of sides) {
    runner(frame, s)
    saddle(frame, s)
    body.shell(accent, [-0.492, s * 0.648, 0.241, 0.069, 0.071], [0.633, s * 0.651, 0.248, 0.092, 0.1])
    pipe(
      body,
      titanium,
      0.064,
      [s * 0.713, 0.221, -0.485],
      [s * 0.89, 0.332, -0.074],
      [s * 1.239, 0.337, 0.253],
      [s * 1.234, 0.238, 0.565]
    )
    pipe(
      body,
      carbon,
      0.081,
      [s * 0.752, 0.133, -0.507],
      [s * 1.027, 0.163, -0.252],
      [s * 1.177, 0.217, 0.44],
      [s * 1.064, 0.271, 0.865]
    )
    pipe(
      body,
      bronze,
      0.031,
      [s * 0.768, 0.196, -0.443],
      [s * 1.134, 0.246, -0.201],
      [s * 1.187, 0.273, 0.051],
      [s * 1.049, 0.375, 0.893],
      [s * 0.799, 0.356, 1.232]
    )
  }
  cockpit(frame, 0, 0.347, 0.071, 0.584, 0.971)
  tail(frame)
  return [
    [-1.251, 0.551, 0.338],
    [1.251, 0.551, 0.338]
  ]
}
