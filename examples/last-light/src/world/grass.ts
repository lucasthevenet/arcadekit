import type { Course } from "../road/courses.ts"
import type { Ground } from "../road/ground.ts"
import { halfWidth } from "../road/road.ts"
import { constants } from "./gpu.ts"
import type { Base, Layer, Picture } from "./layer.ts"
import type { Vec } from "./mesh.ts"
import type { Falling, Riders } from "./riders.ts"
import drawing from "./shaders/plants.wgsl?raw"
import sowing from "./shaders/tufts.wgsl?raw"

/** A place where grass may grow. */
export interface Turf {
  readonly x: number
  readonly z: number
  /** Metres from the edge of the asphalt, and the side of the road: -1 left, 1 right. */
  readonly out: number
  readonly side: -1 | 1
  /** How steeply the land falls or climbs across the road. */
  readonly fall: number
}
/** The grass of a land. It grows within 90 metres of the road. */
export interface Grass {
  /** Tufts in one metre of road on each side. Every one costs a little, whether it grows or not. */
  readonly perMetre: number
  /** Metres to the tips of a tuft whose length is 1. */
  readonly tall: number
  /** Metres between two bunches, and how strongly tufts gather in them on the left and on the right, 0 to 1. */
  readonly bunch: number
  readonly pull: readonly [left: number, right: number]
  /** How far thin grass means that whole bunches are missing, and bare ground lies between those that are left. */
  readonly gaps?: number
  /** How dense the grass is, how long, and how green its feet are, each about 0 to 1. */
  readonly grows: (place: Turf) => readonly [dense: number, long: number, green: number]
  /** Albedo of the blades: the darkest and the lightest straw, their tips and the seeds that stand above them. */
  readonly straw: readonly [dark: Vec, light: Vec]
  readonly tip: Vec
  readonly seeds: Vec
  /** Albedo of the bunches that died a year ago, one in five. They look like the others where a theme gives none. */
  readonly husk?: Vec
  /** Albedo at the ground where the grass is dry, and where it is green. `sap` tints what grows from green feet. */
  readonly foot: readonly [dry: Vec, green: Vec]
  readonly sap: Vec
  /** The tint of light that falls through a blade, and of light that bounced from blade to blade. */
  readonly through: Vec
  readonly bounced: Vec
}

/** Rows of the table lie this far apart along the road. Its columns are narrow at the asphalt and widen outwards. */
const rowStep = 2
const columns = 62
const columnAt = (k: number) => 0.26 * k + 0.02 * k * k

/** The stretch of road around the rider that is asked for tufts. */
const [behind, ahead] = [22, 134]

/** Numbers in `View` of tufts.wgsl before the places where bodies have been. */
const viewFloats = 24
/** How many places a body leaves behind it at most, as in tufts.wgsl, and how far it moves from one to the next. */
const places = 48
const stride = 0.35
/** Numbers for one place: the head, the hips and the feet, and what tufts.wgsl reads from the fourth of each. */
const floats = 12
/** Where the bars of a rider hold them: the first number of the skull, the pelvis, and the ends of both shins. */
const ends = [[16], [0], [6 * 8 + 4, 11 * 8 + 4]]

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
function meadow({ road }: Course, ground: Ground, grows: Grass["grows"]) {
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
      let last = p.y
      for (let k = 0; k < columns; k++) {
        const out = columnAt(k)
        const u = sign * (halfWidth + out)
        const [x, z] = [p.x + c * u, p.z + d * u]
        const height = ground.height(x, z)
        const fall = k ? Math.abs(height - last) / (out - columnAt(k - 1)) : 0
        last = height
        // Past the centre of a bend the rows cross, and there another stretch of road may lie.
        const folded = 1 - p.curvature * u < 0.3 || (out > 16 && Math.abs(ground.near(x, z).u) < halfWidth + 0.6)
        const [dense, long, green] = grows({ x, z, out, side: sign, fall })
        const bare = folded || ground.shore(x, z) < 8
        land.set([height, bare ? 0 : dense, long, green], ((r * 2 + side) * columns + k) * 4)
      }
    }
  }
  return { rows, spine, land }
}

/** Where a fallen body lies and has come along, written to `data`. The oldest places are forgotten first. */
export function trail(data: Float32Array) {
  let made = 0
  let start: readonly number[] = []
  /** Look at a rider's bars, and at his fall or null while he rides. Says whether anything is new. */
  return (bars: Float32Array, fallen: Pick<Falling, "way"> | null) => {
    if (!fallen) {
      if (!made) return false
      made = 0
      data.fill(0)
      return true
    }
    const now = ends.map(list => [0, 1, 2].map(i => list.reduce((sum, end) => sum + bars[end + i]!, 0) / list.length))
    const place = now.flat()
    // The newest place goes along with the body. Once that is a stride further, it stays, and another one begins.
    if (!made || place.some((n, i) => Math.abs(n - start[i]!) > stride)) {
      made++
      start = place
    }
    const [head, hips, feet] = now as [number[], number[], number[]]
    data.set([...head, fallen.way[0], ...hips, fallen.way[2], ...feet, 1], ((made - 1) % places) * floats)
    return true
  }
}

/** Grass, sown anew on the device for every picture around the place where the camera is. */
export async function grass(base: Base, course: Course, ground: Ground, look: Grass, people: Riders): Promise<Layer> {
  const { kit } = base
  const { perMetre, straw, foot } = look
  const { rows, spine, land } = meadow(course, ground, look.grows)
  const lists = levels.map(({ vertex, most }) => kit.storage(`grass ${vertex}`, most * 32))
  const orders = kit.buffer("grass orders", 128 | 256, levels.length * 32)
  const empty = new Uint32Array(levels.length * 8)
  levels.forEach(({ blades, segments, most }, i) => empty.set([blades * (segments * 6 - 3), 0, 0, 0, 0, most], i * 8))
  const indices = levels.map(level => kit.indices(`grass ${level.vertex}`, bladeIndices(level.blades, level.segments)))

  const view = new Float32Array(viewFloats + 2 * places * floats)
  const trails = [0, 1].map(i => {
    const first = viewFloats + i * places * floats
    return trail(view.subarray(first, first + places * floats))
  })
  const viewBuffer = kit.uniform("grass view", view)
  const sowLayout = kit.layout("sow", ["uniform", "read", "read", "write", "write", "write", "write", "write"], true)
  const shape = {
    TALL: look.tall,
    BUNCH: look.bunch,
    PULL: look.pull,
    GAPS: look.gaps ?? 0,
    WIDTH: columnAt(columns - 1)
  }
  const sow = await kit.device.createComputePipelineAsync({
    label: "sow",
    layout: kit.pipelineLayout(sowLayout),
    compute: {
      module: kit.shader("sow", constants(shape), sowing),
      entryPoint: "sow"
    }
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
  const colors = constants({
    STRAW_DARK: straw[0],
    STRAW_LIGHT: straw[1],
    TIP: look.tip,
    SEEDS: look.seeds,
    HUSK: look.husk ?? straw[0],
    FOOT: foot[0],
    FOOT_GREEN: foot[1],
    SAP: look.sap,
    THROUGH: look.through,
    BOUNCED: look.bounced
  })
  const options = { label: "grass", code: `${colors}${drawing}`, own, cull: "none" } as const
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
      const { bars, fallen } = people.now()
      const fresh = [fallen.player, fallen.rival].map((body, i) => trails[i]!(bars.subarray(i * 128), body))
      kit.write(viewBuffer, fresh.includes(true) ? view : view.subarray(0, viewFloats))
      kit.write(orders, empty)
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
