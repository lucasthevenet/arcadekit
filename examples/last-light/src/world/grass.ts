import type { Course } from "../road/courses.ts"
import type { Ground } from "../road/ground.ts"
import { halfWidth, mix, smooth } from "../road/road.ts"
import type { Base, Layer, Picture } from "./layer.ts"
import { fbm, noise } from "./noise.ts"
import drawing from "./shaders/plants.wgsl?raw"
import sowing from "./shaders/tufts.wgsl?raw"

/** Rows of the table lie this far apart along the road. Its columns are narrow at the asphalt and widen outwards. */
const rowStep = 2
const columns = 40
const columnAt = (k: number) => 0.26 * k + 0.02 * k * k

/** Tufts in one metre of road on one side, and the stretch of road around the rider that is asked for them. */
const perMetre = 780
const [behind, ahead] = [22, 134]

/** What a tuft is drawn with, by how far away it stands. Blades and segments repeat numbers in plants.wgsl. */
const levels = [
  { vertex: "near", blades: 16, segments: 4, most: 4000 },
  { vertex: "middle", blades: 8, segments: 2, most: 14000 },
  { vertex: "far", blades: 4, segments: 1, most: 20000 },
  { vertex: "shade", blades: 5, segments: 2, most: 12000 }
] as const

/** Two triangles for each segment of a blade, and a single one for its tip. */
function bladeIndices(blades: number, segments: number) {
  const indices: number[] = []
  for (let b = 0; b < blades; b++) {
    const first = b * (segments * 2 + 1)
    for (let i = 0; i < segments - 1; i++) {
      const a = first + i * 2
      indices.push(a, a + 1, a + 2, a + 2, a + 1, a + 3)
    }
    const last = first + (segments - 1) * 2
    indices.push(last, last + 1, last + 2)
  }
  return new Uint32Array(indices)
}

/**
 * Where grass may grow, as a table over the road: the height of the land, how dense and how long the grass is, and how
 * green. A dense meadow follows from it on the device, so not one tuft is stored.
 */
function meadow({ road, profile }: Course, ground: Ground) {
  const rows = Math.floor(road.length / rowStep) + 1
  const spine = new Float32Array(rows * 4)
  const land = new Float32Array(rows * columns * 2 * 4)
  for (let r = 0; r < rows; r++) {
    const s = r * rowStep
    const p = road.at(s)
    const [c, d] = [Math.cos(p.heading), Math.sin(p.heading)]
    spine.set([p.x, p.z, c, d], r * 4)
    for (const side of [0, 1]) {
      const sign = side ? 1 : -1
      for (let k = 0; k < columns; k++) {
        const out = columnAt(k)
        const u = sign * (halfWidth + out)
        const [x, z] = [p.x + c * u, p.z + d * u]
        const fall = Math.abs(profile(s, u + 0.4) - profile(s, u - 0.4)) / 0.8
        // Past the centre of a bend the rows cross, and there another stretch of road may lie.
        const folded = 1 - p.curvature * u < 0.3 || (out > 16 && Math.abs(ground.near(x, z).u) < halfWidth + 0.6)
        const patch = noise(x * 0.17 + 7, z * 0.17)
        const lush = smooth(-0.3, 0.28, fbm(x * 0.24, z * 0.24 + 60, 3) + (side ? 0 : 0.16))
        const dense = smooth(0.2, 1.05, out) * (1 - smooth(0.8, 1.3, fall)) * mix(side ? 0.24 : 0.3, 1, lush)
        const short = mix(0.35, 1, smooth(0.35, 1.7, out + 0.4 * patch)) * mix(0.5, 1, lush)
        const long = short * (1 + 0.32 * patch) * (side ? 1.05 : 1.3)
        const green = smooth(0.1, 0.75, noise(x * 0.06, z * 0.06 + 30) + 0.35 * noise(x * 0.7, z * 0.7))
        land.set([ground.height(x, z), folded ? 0 : dense, long, green], ((r * 2 + side) * columns + k) * 4)
      }
    }
  }
  return { rows, spine, land }
}

/** Dry grass, sown anew on the device for every picture around the place where the camera is. */
export async function grass(base: Base, course: Course, ground: Ground): Promise<Layer> {
  const { kit } = base
  const { rows, spine, land } = meadow(course, ground)
  const lists = levels.map(({ vertex, most }) => kit.storage(`grass ${vertex}`, most * 32))
  const orders = kit.buffer("grass orders", 128 | 256, levels.length * 32)
  const fresh = new Uint32Array(levels.length * 8)
  levels.forEach(({ blades, segments, most }, i) => fresh.set([blades * (segments * 6 - 3), 0, 0, 0, 0, most], i * 8))
  const indices = levels.map(level => kit.indices(`grass ${level.vertex}`, bladeIndices(level.blades, level.segments)))

  const view = new Float32Array(9 * 4)
  const viewBuffer = kit.uniform("grass view", view)
  const sowLayout = kit.layout("sow", ["uniform", "read", "read", "write", "write", "write", "write", "write"], true)
  const sow = await kit.device.createComputePipelineAsync({
    label: "sow",
    layout: kit.pipelineLayout(sowLayout),
    compute: { module: kit.shader("sow", sowing), entryPoint: "sow" }
  })
  const sowGroup = kit.group("sow", sowLayout, [
    viewBuffer,
    kit.storage("spine", spine),
    kit.storage("land", land),
    orders,
    ...lists
  ])
  const own = kit.layout("grass", ["read"])
  const groups = lists.map((list, i) => kit.group(`grass ${levels[i]!.vertex}`, own, [list]))
  const options = { label: "grass", code: drawing, own, cull: "none" } as const
  const [shade, ...scenes] = await Promise.all([
    base.shade(options),
    ...levels.slice(0, 3).map(({ vertex }) => base.scene({ ...options, vertex }))
  ])
  let slices = 0

  const draw = (pass: GPURenderPassEncoder, pipeline: GPURenderPipeline, i: number) => {
    pass.setPipeline(pipeline)
    pass.setBindGroup(1, groups[i]!)
    pass.setIndexBuffer(indices[i]!, "uint32")
    pass.drawIndexedIndirect(orders, i * 32)
  }

  return {
    prepare({ state, lens, player }: Picture) {
      const first = Math.max(0, Math.floor(state.player.s) - behind)
      slices = Math.max(0, Math.min(Math.floor(course.road.length) - 2, first + behind + ahead) - first)
      const { eye, right, up, forward, spread } = lens
      view.set([...eye, first, ...right, spread[0], ...up, spread[1], ...forward, perMetre], 0)
      view.set([...player, slices, rows, columns, rowStep, halfWidth], 16)
      kit.write(viewBuffer, view)
      kit.write(orders, fresh)
    },
    compute(pass) {
      pass.setPipeline(sow)
      pass.setBindGroup(0, sowGroup)
      pass.dispatchWorkgroups(Math.ceil((slices * perMetre * 2) / 64))
    },
    cast(pass, map) {
      if (map === "near") draw(pass, shade, 3)
    },
    solid(pass) {
      scenes.forEach((pipeline, i) => draw(pass, pipeline, i))
    }
  }
}
