import type { Ground } from "../road/ground.ts"
import type { Base, Layer } from "./layer.ts"
import code from "./shaders/sea.wgsl?raw"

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
// These two repeat in sea.wgsl as the shape of the disc.
const [rings, spokes] = [27, 72]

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
export async function sea(base: Base, ground: Ground, look: Sea): Promise<Layer> {
  const { kit } = base
  const { west, north, columns, rows } = look.window
  const map = kit.device.createTexture({
    label: "shore",
    size: [columns, rows],
    format: "r8unorm",
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST
  })
  // The root keeps most of the 256 steps for the water next to the rocks.
  const texels = Uint8Array.from(distances(ground, look), out => Math.round(Math.sqrt(Math.min(1, out / most)) * 255))
  kit.queue.writeTexture({ texture: map }, texels, { bytesPerRow: columns }, [columns, rows])

  const own = kit.layout("sea", ["texture", "uniform"])
  const reach = kit.uniform("sea", new Float32Array([west, north, columns * cell, rows * cell, most, 0, 0, 0]))
  const group = kit.group("sea", own, [map, reach])
  const pipeline = await base.scene({ label: "sea", code, own })
  return {
    solid(pass) {
      pass.setPipeline(pipeline)
      pass.setBindGroup(1, group)
      pass.draw(rings * spokes * 6)
    }
  }
}
