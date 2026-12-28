import { alloy, carbon, pearl, titanium, type Panels, type Point } from "./ship-panels.ts"
import { cockpit, intake, pipe, sides, type Frame, type Model } from "./ship-parts.ts"

const brass = 0xbe824e

// An exposed hydraulic ram, including the collars on its barrel.
function ram(body: Panels, start: Point, end: Point, radius: number) {
  const at = (t: number): Point => [
    start[0] + (end[0] - start[0]) * t,
    start[1] + (end[1] - start[1]) * t,
    start[2] + (end[2] - start[2]) * t
  ]
  pipe(body, titanium, radius, start, end)
  pipe(body, alloy, radius * 1.48, start, at(0.61))
  for (const t of [0.13, 0.48, 0.57]) pipe(body, brass, radius * 1.64, at(t), at(t + 0.056))
}

// Two edges on a sloping panel.
type Edge = readonly [x: number, y: number, z: number, halfWidth: number]

function band(body: Panels, paint: number, [x, y, z, w]: Edge, [X, Y, Z, W]: Edge) {
  body.face(paint, [x - w, y, z], [x + w, y, z], [X + W, Y, Z], [X - W, Y, Z])
}

// A dark recess and a row of raised blades. The edge of each blade
// catches the sun as the ship banks, independently of the deck below.
function louvres(body: Panels, top: Edge, bottom: Edge, count: number, paint = alloy) {
  const at = (t: number, lift: number, scale: number): Edge => [
    top[0] + t * (bottom[0] - top[0]),
    top[1] + t * (bottom[1] - top[1]) + lift,
    top[2] + t * (bottom[2] - top[2]),
    (top[3] + t * (bottom[3] - top[3])) * scale
  ]
  band(body, carbon, top, bottom)
  for (let i = 0; i < count; i++) {
    const lip = at((i + 0.69) / count, 0.036, 0.9)
    band(body, paint, at((i + 0.14) / count, 0.003, 0.9), lip)
    band(body, titanium, lip, at((i + 0.75) / count, 0.028, 0.9))
  }
}

// A forward-facing air scoop with a pair of pipes on either side.
function scoop(frame: Frame, x: number, y: number, z: number) {
  const { body } = frame
  body.shell(carbon, [z, x, y, 0.25, 0.102], [z + 0.51, x, y + 0.022, 0.211, 0.109])
  intake(frame, x, y + 0.03, z, 0.237, 0.086)
  for (const s of sides) {
    const at = x + s * 0.232
    pipe(body, brass, 0.042, [at, y - 0.094, z - 0.238], [at, y + 0.026, z - 0.14], [at, y + 0.038, z + 0.352])
    pipe(
      body,
      titanium,
      0.036,
      [at, y + 0.063, z + 0.261],
      [at + s * 0.132, y + 0.067, z + 0.292],
      [at + s * 0.135, y - 0.12, z + 0.512]
    )
  }
  for (const dx of [-0.115, 0, 0.115]) {
    body.shell(alloy, [z + 0.049, x + dx, y + 0.109, 0.037, 0.029], [z + 0.381, x + dx, y + 0.121, 0.044, 0.035])
  }
}

// A raised tail lamp on an inset black surround.
function brake({ body, lights }: Frame, x: number, y: number, z: number, w: number) {
  body.shell(carbon, [z - 0.12, x, y, w + 0.04, 0.084], [z, x, y, w + 0.02, 0.067])
  lights.shell(0xff280c, [z, x, y, w, 0.04], [z + 0.025, x, y, w - 0.01, 0.032])
}

// Manta — a single slot drive beneath a full-width adjustable wing.
// The paired radiators flare into the broad rear shoulders of a delta.
export const manta: Model = frame => {
  const { body, accent, lights } = frame
  body.shell(carbon, [-2.7, 0, -0.2, 0.67, 0.05], [-0.4, 0, -0.16, 1, 0.2], [1.91, 0, -0.13, 1.75, 0.16])
  body.shell(
    accent,
    [-2.64, 0, -0.05, 0.52, 0.15],
    [-0.98, 0, 0.04, 0.68, 0.27],
    [0.62, 0, 0.06, 0.76, 0.25],
    [1.72, 0, -0.04, 0.87, 0.18]
  )
  intake(frame, 0, -0.05, -2.64, 0.39, 0.103)
  band(body, pearl, [0, 0.105, -2.64, 0.22], [0, 0.316, -0.98, 0.16])
  band(body, carbon, [0, 0.11, -2.64, 0.15], [0, 0.322, -0.98, 0.1])
  scoop(frame, 0, 0.269, -1.927)
  cockpit(frame, 0, 0.29, -0.32, 0.57, 0.94)
  body.shell(alloy, [0.53, 0, 0.28, 0.56, 0.17], [1.9, 0, 0.24, 0.46, 0.102])
  louvres(body, [0, 0.46, 0.62, 0.42], [0, 0.352, 1.9, 0.38], 8)
  for (const s of sides) {
    body.shell(
      accent,
      [-2, s * 0.66, 0, 0.2, 0.14],
      [0.77, s * 1.26, 0.07, 0.69, 0.25],
      [1.83, s * 1.43, 0.04, 0.56, 0.24],
      [2.35, s * 1.54, -0.025, 0.39, 0.18]
    )
    lights.shell(0xffe0aa, [-2.025, s * 0.66, 0.015, 0.145, 0.05], [-1.98, s * 0.66, 0.015, 0.15, 0.047])
    band(body, pearl, [s * 0.75, 0.149, -2, 0.028], [s * 1.74, 0.329, 0.77, 0.075])
    band(body, carbon, [s * 0.837, 0.16, -1.85, 0.014], [s * 1.861, 0.331, 0.77, 0.022])
    band(body, pearl, [s * 1.74, 0.329, 0.77, 0.075], [s * 1.816, 0.289, 1.83, 0.075])
    // Servo, pivot and marked clevis on the trailing edge.
    body.shell(alloy, [1.047, s * 1.37, 0.311, 0.179, 0.078], [1.431, s * 1.386, 0.318, 0.187, 0.091])
    pipe(body, brass, 0.055, [s * 1.242, 0.371, 1.21], [s * 1.607, 0.371, 1.21])
    for (const dx of [0, 0.151, 0.302]) {
      const x = 1.064 + dx
      band(body, carbon, [s * x, 0.834, 1.73, 0.045], [s * (x - 0.188), 1.011, 2.23, 0.056])
    }
    ram(body, [s * 1.38, 0.313, 1.26], [s * 1.678, 0.82, 2.15], 0.055)
    for (const dx of [0, 0.11, 0.22]) {
      body.shell(
        carbon,
        [1.93, s * (1.63 + dx), 0.21, 0.029, 0.065],
        [2.275, s * (1.477 + dx), 0.166, 0.026, 0.047]
      )
    }
    louvres(body, [s * 0.92, 0.211, -1.07, 0.15], [s * 1.18, 0.316, 0.54, 0.34], 7)
    pipe(
      body,
      titanium,
      0.078,
      [s * 0.44, 0.39, 0.72],
      [s * 0.81, 0.47, 0.96],
      [s * 0.86, 0.42, 1.53],
      [s * 0.86, 0.21, 1.82]
    )
    body.shell(
      carbon,
      [0.91, s * 1.27, 0.28, 0.11, 0.035],
      [1.72, s * 1.36, 0.5, 0.074, 0.32],
      [2.08, s * 1.42, 0.78, 0.08, 0.117]
    )
    body.shell(accent, [1.65, s * 1.896, 0.76, 0.036, 0.05], [2.4, s * 1.922, 0.93, 0.043, 0.17])
    brake(frame, s * 1.54, 0, 2.39, 0.305)
  }
  body.shell(accent, [1.73, 0, 0.776, 1.78, 0.048], [2.23, 0, 0.932, 1.93, 0.069])
  body.shell(carbon, [2.18, 0, 0.93, 1.922, 0.06], [2.323, 0, 0.957, 1.919, 0.036])
  band(body, pearl, [0, 0.83, 1.73, 0.51], [0, 1.007, 2.23, 0.308])
  return [[0, 1.046, 0.347]]
}

// Marlin — the cockpit hangs between two separate hydroplane runners.
// Two exposed control arms and a hydraulic ram link each one to the tub.
export const marlin: Model = frame => {
  const { body, accent, lights } = frame
  body.shell(alloy, [-1.67, 0, -0.04, 0.26, 0.156], [0, 0, -0.09, 0.49, 0.24], [1.71, 0, -0.05, 0.28, 0.2])
  body.shell(
    accent,
    [-1.75, 0, 0.06, 0.313, 0.12],
    [-0.7, 0, 0.11, 0.53, 0.24],
    [0.91, 0, 0.11, 0.52, 0.24],
    [1.89, 0, 0.06, 0.25, 0.11]
  )
  intake(frame, 0, 0.013, -1.76, 0.24, 0.113)
  louvres(body, [0, 0.214, -1.609, 0.167], [0, 0.339, -0.817, 0.288], 6)
  cockpit(frame, 0, 0.338, 0.13, 0.47, 0.914)
  louvres(body, [0, 0.35, 0.98, 0.32], [0, 0.193, 1.8, 0.17], 5)
  brake(frame, 0, 0.07, 1.927, 0.196)
  for (const s of sides) {
    const x = s * 1.405
    for (const z of [-0.83, 0.72]) {
      body.shell(carbon, [z, s * 0.84, -0.11, 0.6, 0.068], [z + 0.251, s * 0.84, -0.08, 0.615, 0.093])
      pipe(body, titanium, 0.064, [s * 0.38, 0.137, z], [x, 0.04, z + 0.37])
      ram(body, [s * 0.424, 0.162, z + 0.361], [s * 1.171, 0.069, z + 0.093], 0.068)
    }
    body.shell(
      alloy,
      [-2.693, x, -0.069, 0.57, 0.047],
      [-2.04, x, -0.178, 0.56, 0.066],
      [-1.16, x, -0.193, 0.34, 0.071]
    )
    body.shell(
      accent,
      [-2.61, x, 0.04, 0.38, 0.115],
      [-1.53, x, 0.05, 0.386, 0.231],
      [-1.08, x, 0.075, 0.354, 0.203]
    )
    intake(frame, x, 0.036, -2.619, 0.289, 0.084)
    lights.shell(0x71deff, [-2.7, x, -0.062, 0.48, 0.025], [-2.679, x, -0.064, 0.47, 0.026])
    band(body, pearl, [x, 0.161, -2.61, 0.102], [x, 0.287, -1.53, 0.105])
    body.shell(
      carbon,
      [-1.35, x, -0.025, 0.308, 0.205],
      [-0.45, x, -0.044, 0.37, 0.272],
      [1.86, x, -0.107, 0.429, 0.281]
    )
    ram(body, [x, 0.268, -0.523], [x, 0.23, -1.414], 0.079)
    for (const dx of [-0.16, 0.16]) {
      pipe(body, titanium, 0.08, [x + dx, 0.136, -1.302], [x + dx, 0.246, -1.01], [x + dx, 0.253, -0.282])
    }
    body.shell(pearl, [-0.67, x, 0.02, 0.43, 0.278], [0.02, x, 0.026, 0.51, 0.327], [1.76, x, -0.067, 0.508, 0.321])
    body.shell(
      accent,
      [-0.48, x, 0.025, 0.452, 0.29],
      [-0.11, x, 0.055, 0.551, 0.31],
      [1.57, x, -0.007, 0.557, 0.335],
      [2.03, x, -0.081, 0.49, 0.268]
    )
    scoop(frame, x, 0.403, -0.177)
    louvres(body, [x, 0.367, 0.41, 0.205], [x, 0.342, 1.426, 0.209], 6)
    pipe(
      body,
      titanium,
      0.038,
      [s * 1.747, 0.109, -2.55],
      [s * 1.819, 0.163, -2.231],
      [s * 1.817, 0.171, -1.612],
      [s * 1.668, 0.106, -1.373]
    )
    band(body, pearl, [s * 1.097, 0.369, -0.11, 0.046], [s * 1.083, 0.34, 1.57, 0.042])
    band(body, carbon, [s * 1.405, 0.335, 1.57, 0.407], [s * 1.405, 0.201, 2.008, 0.361])
    // Two angled skegs leave the drive and its cooling outlets exposed.
    body.shell(
      pearl,
      [0.05, s * 1.756, 0.262, 0.061, 0.054],
      [1.14, s * 1.791, 0.514, 0.07, 0.287],
      [1.42, s * 1.812, 0.54, 0.058, 0.28]
    )
    body.shell(accent, [0.71, s * 1.763, 0.62, 0.077, 0.03], [1.41, s * 1.81, 0.746, 0.067, 0.091])
    brake(frame, x, 0.242, 1.91, 0.322)
  }
  return [
    [-1.405, 0.495, 0.347],
    [1.405, 0.495, 0.347]
  ]
}

// Hornet — slatted yellow radiator doors slope across its nose. The
// outboard skids run forward of the hull and shelter the leading edge.
export const hornet: Model = frame => {
  const { body, accent, lights } = frame
  body.shell(
    carbon,
    [-2.63, 0, -0.131, 1.04, 0.064],
    [-0.58, 0, -0.094, 1.795, 0.237],
    [1.79, 0, -0.12, 1.381, 0.247]
  )
  body.shell(
    accent,
    [-2.456, 0, 0, 0.301, 0.131],
    [-0.37, 0, 0.094, 0.64, 0.266],
    [0.887, 0, 0.087, 0.719, 0.273],
    [1.531, 0, -0.061, 0.469, 0.21]
  )
  band(body, carbon, [0, 0.14, -2.456, 0.123], [0, 0.367, -0.37, 0.167])
  intake(frame, 0, 0, -2.486, 0.303, 0.12)
  // The centre strip is a detachable inspection hatch.
  for (const z of [-2.08, -1.58, -1.08]) {
    const y = 0.147 + (z + 2.456) * 0.109
    body.shell(alloy, [z, 0, y, 0.182, 0.017], [z + 0.061, 0, y + 0.006, 0.182, 0.018])
  }
  cockpit(frame, 0, 0.35, 0.21, 0.58, 0.795)
  for (const s of sides) {
    body.shell(
      alloy,
      [-2.693, s * 0.883, -0.132, 0.427, 0.053],
      [-0.32, s * 1.368, -0.106, 0.623, 0.166],
      [0.346, s * 1.63, -0.105, 0.356, 0.161]
    )
    body.shell(
      accent,
      [-2.614, s * 0.833, -0.034, 0.438, 0.09],
      [-0.367, s * 1.225, 0.125, 0.704, 0.254],
      [0.278, s * 1.326, 0.087, 0.599, 0.235],
      [1.674, s * 1.031, 0.093, 0.355, 0.142]
    )
    louvres(body, [s * 0.891, 0.098, -2.368, 0.318], [s * 1.202, 0.36, -0.564, 0.56], 11, accent)
    lights.shell(0xffda66, [-2.643, s * 0.932, -0.028, 0.277, 0.041], [-2.598, s * 0.932, -0.028, 0.295, 0.049])
    pipe(
      body,
      titanium,
      0.045,
      [s * 1.161, -0.042, -2.67],
      [s * 1.32, 0.037, -2.402],
      [s * 1.956, 0.129, -0.393],
      [s * 1.856, 0.136, 0.427]
    )
    for (const z of [-0.394, -0.15]) {
      body.shell(carbon, [z, s * 1.301, 0.332, 0.606, 0.059], [z + 0.129, s * 1.31, 0.322, 0.602, 0.055])
    }
    // Twin feed lines exposed along the spine behind the radiator shutters.
    ram(body, [s * 1.486, 0.289, 0.116], [s * 1.102, 0.213, 1.55], 0.093)
    for (const dx of [0, 0.17]) {
      const x = s * (0.79 + dx)
      pipe(
        body,
        dx ? alloy : titanium,
        0.074,
        [x, 0.19, 0.023],
        [x, 0.38, 0.406],
        [x, 0.332, 1.09],
        [x, 0.142, 1.671]
      )
    }
    body.shell(carbon, [1.21, s * 0.779, 0.334, 0.393, 0.118], [1.626, s * 0.779, 0.273, 0.39, 0.124])
    intake(frame, s * 0.788, 0.388, 1.22, 0.317, 0.085)
    for (const dx of [0.55, 0.7, 0.85, 1]) {
      const x = s * dx
      pipe(
        body,
        dx < 0.75 ? brass : titanium,
        0.051,
        [x, 0.402, 1.271],
        [x, 0.496, 1.383],
        [x, 0.434, 1.633],
        [x, 0.165, 1.777]
      )
    }
    body.shell(
      carbon,
      [0.316, s * 1.741, 0.025, 0.136, 0.09],
      [1.759, s * 1.419, 0.049, 0.167, 0.227],
      [2.363, s * 1.359, 0.014, 0.094, 0.15]
    )
    body.shell(
      accent,
      [0.409, s * 1.69, 0.183, 0.154, 0.092],
      [1.804, s * 1.353, 0.275, 0.18, 0.099],
      [2.168, s * 1.353, 0.196, 0.174, 0.086]
    )
    band(body, carbon, [s * 1.69, 0.285, 0.409, 0.049], [s * 1.353, 0.384, 1.804, 0.065])
    brake(frame, s * 1.371, 0.164, 2.23, 0.152)
  }
  body.shell(carbon, [0.89, 0, 0.279, 0.301, 0.124], [1.894, 0, 0.283, 0.21, 0.119])
  body.shell(
    accent,
    [1.222, 0, 0.394, 0.078, 0.06],
    [1.963, 0, 0.612, 0.076, 0.283],
    [2.346, 0, 0.631, 0.061, 0.269]
  )
  return [
    [-0.916, 0.421, 0.302],
    [0, 0.465, 0.397],
    [0.916, 0.421, 0.302]
  ]
}

// Halo — two cantilevered crash rails form a broken octagon around
// the suspended cabin. A trapezoidal brace ties their rear corners together.
export const halo: Model = frame => {
  const { body, accent, lights } = frame
  body.shell(
    carbon,
    [-2.028, 0, -0.101, 0.359, 0.13],
    [-0.42, 0, -0.101, 0.517, 0.17],
    [1.355, 0, -0.062, 1.127, 0.211]
  )
  body.shell(
    pearl,
    [-2.183, 0, 0.082, 0.274, 0.097],
    [-1.061, 0, 0.061, 0.661, 0.245],
    [0.289, 0, 0.061, 0.689, 0.245],
    [1.823, 0, 0.043, 0.554, 0.164]
  )
  body.shell(accent, [-2.67, 0, -0.032, 0.822, 0.146], [-2.17, 0, 0.01, 1.125, 0.214])
  intake(frame, 0, -0.016, -2.677, 0.59, 0.134)
  band(body, accent, [0, 0.186, -2.183, 0.136], [0, 0.319, -1.061, 0.18])
  for (const s of sides) {
    lights.shell(0xffdcf1, [-2.692, s * 0.683, -0.025, 0.071, 0.052], [-2.638, s * 0.675, -0.025, 0.086, 0.058])
  }
  cockpit(frame, 0, 0.295, -0.337, 0.506, 0.887)
  louvres(body, [0, 0.29, 0.694, 0.381], [0, 0.222, 1.71, 0.352], 6, accent)
  for (const s of sides) {
    body.shell(
      carbon,
      [-2.437, s * 0.913, -0.105, 0.228, 0.075],
      [-1.104, s * 1.736, -0.081, 0.269, 0.173],
      [0.671, s * 1.697, -0.011, 0.29, 0.193],
      [1.862, s * 1.01, -0.077, 0.365, 0.139]
    )
    body.shell(
      accent,
      [-2.546, s * 0.851, 0.023, 0.183, 0.125],
      [-1.148, s * 1.704, 0.107, 0.281, 0.157],
      [0.644, s * 1.693, 0.154, 0.321, 0.188],
      [1.819, s * 1.017, 0.096, 0.371, 0.127]
    )
    band(body, pearl, [s * 0.851, 0.159, -2.546, 0.087], [s * 1.702, 0.267, -1.148, 0.119])
    band(body, pearl, [s * 1.702, 0.267, -1.148, 0.119], [s * 1.696, 0.346, 0.644, 0.122])
    louvres(body, [s * 1.702, 0.282, -1.054, 0.096], [s * 1.693, 0.334, 0.236, 0.091], 7)
    lights.shell(0xc392ff, [-2.345, s * 1.144, 0.021, 0.062, 0.039], [-1.146, s * 1.971, 0.094, 0.034, 0.059])
    for (const z of [-0.972, 0.051]) {
      ram(body, [s * 0.556, 0.147, z], [s * 1.605, 0.065, z + 0.361], 0.073)
    }
    body.shell(
      accent,
      [0.431, s * 1.694, 0.228, 0.16, 0.087],
      [1.129, s * 1.202, 0.951, 0.102, 0.126],
      [1.412, s * 1.145, 0.976, 0.106, 0.111]
    )
    pipe(body, titanium, 0.046, [s * 1.81, 0.27, 0.428], [s * 1.26, 1.083, 1.157], [s * 0.627, 1.083, 1.157])
    body.shell(accent, [1.35, s * 0.978, 0.123, 0.411, 0.148], [1.97, s * 0.759, 0.174, 0.621, 0.133])
    band(body, pearl, [s * 0.982, 0.28, 1.35, 0.087], [s * 0.87, 0.314, 1.97, 0.094])
    ram(body, [s * 1.185, 0.954, 1.114], [s * 1.09, 0.209, 1.765], 0.056)
    brake(frame, s * 0.768, 0.217, 2.031, 0.478)
  }
  body.shell(accent, [1.077, 0, 0.961, 1.239, 0.094], [1.41, 0, 1.017, 1.195, 0.078])
  body.shell(carbon, [1.051, 0, 0.965, 0.462, 0.099], [1.417, 0, 1.021, 0.381, 0.081])
  return [
    [-0.712, 0.659, 0.298],
    [0.712, 0.659, 0.298]
  ]
}

// Lancer — one long, armoured power unit and a shorter offset driving
// position. The smaller port engine carries a vertical stabiliser.
export const lancer: Model = frame => {
  const { body, accent } = frame
  for (const z of [-1.171, -0.197, 0.686]) {
    body.shell(alloy, [z, 0.115, -0.035, 0.762, 0.087], [z + 0.3, 0.119, -0.021, 0.738, 0.112])
    ram(body, [-0.184, 0.171, z + 0.09], [0.775, 0.198, z + 0.159], 0.065)
  }
  body.shell(
    carbon,
    [-1.928, -0.656, -0.013, 0.409, 0.152],
    [-0.686, -0.712, -0.022, 0.652, 0.261],
    [1.813, -0.794, -0.032, 0.613, 0.259]
  )
  body.shell(
    accent,
    [-2.021, -0.649, 0.055, 0.382, 0.155],
    [-0.869, -0.676, 0.092, 0.636, 0.235],
    [0.799, -0.702, 0.092, 0.627, 0.235],
    [1.864, -0.762, 0.069, 0.501, 0.189]
  )
  intake(frame, -0.652, 0.056, -2.039, 0.321, 0.109)
  band(body, pearl, [-0.644, 0.217, -2.021, 0.098], [-0.597, 0.341, -0.869, 0.123])
  cockpit(frame, -0.687, 0.306, -0.174, 0.518, 0.898)
  louvres(body, [-0.709, 0.337, 0.818, 0.29], [-0.747, 0.279, 1.691, 0.257], 5)
  body.shell(
    accent,
    [-0.933, -1.256, -0.046, 0.148, 0.101],
    [-0.411, -1.643, -0.001, 0.343, 0.183],
    [1.524, -1.482, -0.009, 0.351, 0.203],
    [2.026, -1.423, -0.044, 0.123, 0.132]
  )
  body.shell(
    carbon,
    [0.133, -1.384, 0.1, 0.065, 0.054],
    [1.496, -1.477, 0.54, 0.109, 0.426],
    [2.121, -1.516, 0.615, 0.092, 0.392]
  )
  body.shell(
    accent,
    [0.643, -1.441, 0.453, 0.094, 0.056],
    [1.644, -1.54, 0.888, 0.124, 0.145],
    [2.181, -1.571, 0.923, 0.099, 0.173]
  )
  ram(body, [-1.683, 0.157, -0.353], [-1.477, 0.544, 1.276], 0.058)
  brake(frame, -1.492, 0.346, 2.169, 0.064)

  body.shell(
    carbon,
    [-2.696, 1.234, -0.084, 0.458, 0.168],
    [-0.922, 1.181, -0.089, 0.552, 0.309],
    [0.363, 0.967, -0.099, 0.897, 0.281],
    [1.911, 0.766, -0.079, 0.736, 0.263]
  )
  body.shell(
    accent,
    [-2.671, 1.237, 0.058, 0.493, 0.132],
    [-1.39, 1.097, 0.08, 0.604, 0.261],
    [-0.072, 0.926, 0.044, 0.648, 0.319]
  )
  intake(frame, 1.223, -0.016, -2.695, 0.413, 0.153)
  band(body, pearl, [1.316, 0.199, -2.671, 0.093], [1.214, 0.353, -1.39, 0.153])
  louvres(body, [1.039, 0.351, -1.373, 0.374], [0.967, 0.369, -0.101, 0.411], 7)
  body.shell(alloy, [-0.239, 0.976, 0.024, 0.594, 0.221], [1.457, 0.748, 0.056, 0.653, 0.242])
  for (let i = 0; i < 4; i++) {
    const x = 0.51 + 0.268 * i
    pipe(
      body,
      i % 2 ? brass : titanium,
      0.106,
      [x + 0.12, 0.197, -0.233],
      [x, 0.396, 0.147],
      [x - 0.101, 0.407, 1.16],
      [x - 0.091, 0.294, 1.488]
    )
  }
  body.shell(
    accent,
    [-0.623, 1.583, 0.066, 0.141, 0.12],
    [0.424, 1.726, 0.183, 0.26, 0.189],
    [1.86, 1.355, 0.097, 0.23, 0.156]
  )
  body.shell(
    accent,
    [1.116, 0.73, 0.197, 0.802, 0.244],
    [1.722, 0.758, 0.145, 0.883, 0.231],
    [2.018, 0.731, 0.068, 0.841, 0.163]
  )
  // Clamps at each end of the four exhaust headers.
  for (const z of [0.127, 1.05]) {
    body.shell(carbon, [z, 0.863, 0.393, 0.584, 0.132], [z + 0.1, 0.855, 0.39, 0.581, 0.136])
    body.shell(titanium, [z + 0.02, 0.863, 0.393, 0.588, 0.144], [z + 0.056, 0.861, 0.39, 0.588, 0.149])
  }
  brake(frame, 0.743, 0.282, 1.892, 0.53)
  return [
    [-0.81, 0.516, 0.344],
    [0.743, 0.916, 0.394]
  ]
}
