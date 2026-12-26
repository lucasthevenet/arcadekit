import { Gpu } from "@arcadekit/gpu"
import type { Ground } from "../road/ground.ts"
import { code, constants, library } from "./code.ts"
import { world } from "./given.ts"
import type { Vec } from "./mesh.ts"
import { scope, sun, surfaces } from "./shared.ts"
import seaCode from "./shaders/sea.wgsl?raw"

/** A rock in the water: the middle of its foot and its radius. */
export interface Footprint {
  readonly x: number
  readonly z: number
  readonly radius: number
}
export interface Sea {
  /** The part of the shore that is near enough to show its surf, from its north-west corner, in squares of 4 metres. */
  readonly window: { readonly west: number; readonly north: number; readonly columns: number; readonly rows: number }
  /** What stands in the water, for the foam around it. */
  readonly rocks: (ground: Ground) => readonly Footprint[]
}

// The map of the shore: how many metres each of its points covers, and how far out it counts.
const cell = 4
const most = 160
/** A disc that reaches past the horizon, in rings that widen outwards. */
const [rings, spokes] = [24, 72]
const disc = Gpu.mesh({ position: "vec3f" }, {
  position: Float32Array.from({ length: (rings + 1) * (spokes + 1) * 3 }, (_, i) => {
    const [ring, turn] = [Math.floor(i / 3 / (spokes + 1)), ((Math.floor(i / 3) % (spokes + 1)) / spokes) * 2 * Math.PI]
    const radius = ring ? 12 * Math.exp(ring * 0.33) : 0
    return [Math.sin(turn) * radius, 0, -Math.cos(turn) * radius][i % 3]!
  }),
  indices: Uint16Array.from({ length: rings * spokes * 6 }, (_, i) => {
    const [ring, spoke] = [Math.floor(i / 6 / spokes), Math.floor(i / 6) % spokes]
    return ring * (spokes + 1) + spoke + [0, 1, spokes + 1, spokes + 1, 1, spokes + 2][i % 6]!
  })
})
/** Metres that the camera may move before the disc follows. If it always did, the water would seem to move along. */
const step = 16

/** How many metres lie between each point of the map and the nearest rock or beach. */
function distances(ground: Ground, { window: { west, north, columns, rows }, rocks }: Sea) {
  const x = (i: number) => west + (i + 0.5) * cell
  const z = (j: number) => north + (j + 0.5) * cell
  const depth = new Float32Array(columns * rows)
  const out = new Float32Array(columns * rows).fill(most)
  const inside = (i: number, j: number) => i >= 0 && j >= 0 && i < columns && j < rows
  for (let j = 0; j < rows; j++) {
    let i = 0
    while (i < columns) {
      const own = -ground.shore(x(i), z(j))
      // Far from the shore only the side counts, so the steps are long there.
      const next = Math.min(columns, i + Math.max(1, Math.floor((Math.abs(own) - 60) / (1.5 * cell))))
      depth.fill(own, j * columns + i, j * columns + next)
      i = next
    }
  }

  // Next to land the waterline lies between two points of the map.
  const beside = [[-1, 0], [1, 0], [0, -1], [0, 1]] as const
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < columns; i++) {
      const n = j * columns + i
      const own = depth[n]!
      if (own <= 0) out[n] = 0
      else {
        for (const [a, b] of beside) {
          const other = inside(i + a, j + b) ? depth[n + a + b * columns]! : own
          if (other <= 0) out[n] = Math.min(out[n]!, (cell * own) / (own - other))
        }
      }
    }
  }
  for (const stone of rocks(ground)) {
    const span = Math.ceil(stone.radius / cell) + 2
    const [column, row] = [Math.floor((stone.x - west) / cell), Math.floor((stone.z - north) / cell)]
    for (let j = row - span; j <= row + span; j++) {
      for (let i = column - span; i <= column + span; i++) {
        if (!inside(i, j)) continue
        const away = Math.max(0, Math.hypot(x(i) - stone.x, z(j) - stone.z) - stone.radius)
        out[j * columns + i] = Math.min(out[j * columns + i]!, away)
      }
    }
  }

  // Each point hands its distance on to its neighbours: once down the map and once back up.
  const slant = cell * Math.SQRT2
  const ways = [[-1, 0, cell], [-1, -1, slant], [0, -1, cell], [1, -1, slant]] as const
  for (const turn of [1, -1]) {
    for (let k = 0; k < out.length; k++) {
      const n = turn > 0 ? k : out.length - 1 - k
      const [i, j] = [n % columns, Math.floor(n / columns)]
      for (const [a, b, far] of ways) {
        if (inside(i + a * turn, j + b * turn)) out[n] = Math.min(out[n]!, out[n + (a + b * columns) * turn]! + far)
      }
    }
  }
  return out
}

/** Water from the cliffs to the horizon. */
export function sea(ground: Ground, look: Sea) {
  const { west, north, columns, rows } = look.window
  const shape = { SHORE_FROM: [west, north], SHORE_SIZE: [columns, rows], SHORE_STEP: cell, SHORE_MOST: most }
  const file = library(`${constants(shape)}${seaCode}`, scope, sun, surfaces)
  return {
    camera: Gpu.thing({
      each: world.sea,
      shape: disc,
      color: ({ at, uv }) => code("at_pixel = uv * size; return sea(at);", { at, uv, size: world.camera.size }, [file])
    }),
    shore: { root: distances(ground, look).map(out => Math.sqrt(Math.min(1, out / most))) },
    rows: ([x, , z]: Vec) => {
      const at = [x, z].map(n => Math.round(n / step) * step) as [number, number]
      return [{ id: at.join(), at: [at[0], 0, at[1]] as const }]
    }
  }
}
