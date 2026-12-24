// World units are metres. The start straight points north (-Z). Each waypoint
// is [east, altitude, south]. Cross-track X is positive to the pilot's right.
const waypoints = [
  [0, 0, 0],
  [0, 2, -160],
  [65, 15, -295],
  [215, 28, -340],
  [365, 16, -275],
  [520, -8, -275],
  [680, -17, -360],
  [820, -10, -295],
  [840, 10, -130],
  [720, 30, -20],
  [650, 28, 120],
  [675, 8, 280],
  [550, -8, 385],
  [380, -12, 330],
  [270, 5, 220],
  [110, 12, 210],
  [10, 6, 140]
] as const

export const laps = 3
export const halfWidth = 12
export const padHalfWidth = 3

function point(index: number) {
  const n = Math.floor(index)
  const t = index - n
  const at = (offset: number) => waypoints[(n + offset + waypoints.length) % waypoints.length]!
  function cubic(axis: 0 | 1 | 2) {
    const a = at(-1)[axis],
      b = at(0)[axis],
      c = at(1)[axis],
      d = at(2)[axis]
    return b + t * 0.5 * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))
  }
  return { x: cubic(0), y: cubic(1), z: cubic(2) }
}

// Tabulate arc length once so equal steps in distance stay equally spaced
// through tight bends. The simulation needs only the signed bend, never Three.
const samples = [{ ...point(0), distance: 0 }]
for (let i = 1; i <= waypoints.length * 128; i++) {
  const p = point(i / 128)
  const prev = samples[i - 1]!
  const ds = Math.sqrt((p.x - prev.x) ** 2 + (p.y - prev.y) ** 2 + (p.z - prev.z) ** 2)
  samples.push({ ...p, distance: prev.distance + ds })
}

export const length = samples.at(-1)!.distance
export function center(distance: number) {
  const d = ((distance % length) + length) % length
  let lo = 0,
    hi = samples.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (samples[mid]!.distance <= d) lo = mid
    else hi = mid
  }
  const a = samples[lo]!,
    b = samples[hi]!
  const t = (d - a.distance) / (b.distance - a.distance)
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t }
}

export function turn(distance: number) {
  const span = 26
  const a = center(distance - span),
    b = center(distance),
    c = center(distance + span)
  return ((b.x - a.x) * (c.z - b.z) - (b.z - a.z) * (c.x - b.x)) / span ** 3
}

export const pads = [0, 5, -5, -4, 6, 3, -5, 4, -5, 0].map((x, i) => ({ distance: 125 + (i * length) / 10, x }))
