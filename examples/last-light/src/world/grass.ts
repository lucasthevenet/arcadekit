import { Gpu } from "@arcadekit/gpu"
import type { Course } from "../road/courses.ts"
import type { Ground } from "../road/ground.ts"
import { halfWidth } from "../road/road.ts"
import { code, constants, library } from "./code.ts"
import { world } from "./given.ts"
import type { Vec } from "./mesh.ts"
import type { Falling } from "./riders.ts"
import { heaven, maps, noise, scope, sight, sun } from "./shared.ts"
import bladesCode from "./shaders/blades.wgsl?raw"
import meadowCode from "./shaders/meadow.wgsl?raw"
import plantsCode from "./shaders/plants.wgsl?raw"
import tuftCode from "./shaders/tuft.wgsl?raw"
import tuftsCode from "./shaders/tufts.wgsl?raw"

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

/** How many places a body leaves behind it at most, as in tufts.wgsl, and how far it moves from one to the next. */
const places = 48
const stride = 0.35
/** Numbers for one place: the head, the hips and the feet, and what tufts.wgsl reads from the fourth of each. */
const floats = 12
/** Where the bars of a rider hold them: the first number of the skull, the pelvis, and the ends of both shins. */
const ends = [[16], [0], [6 * 8 + 4, 11 * 8 + 4]]

/**
 * What a tuft is drawn with, by how far away it stands, and for how many metres of road there are numbers. `thin` is the
 * least width of a blade in pixels. Fewer blades are left between two distances, before the next level takes over.
 */
const levels = {
  near: { level: 0, metres: 48, blades: 16, segments: 4, thin: 0.7, fewest: 8, start: 7, end: 13 },
  middle: { level: 1, metres: 92, blades: 8, segments: 2, thin: 0.85, fewest: 4, start: 22, end: 40 },
  far: { level: 2, metres: behind + ahead, blades: 4, segments: 1, thin: 1, fewest: 2, start: 90, end: 130 },
  shade: { level: 3, metres: 72, blades: 5, segments: 2, thin: 0, fewest: 5, start: 50, end: 60 }
} as const

/** Two triangles for each segment of a blade, and a single one for its tip. blades.wgsl finds out where they are. */
function tuft(blades: number, segments: number) {
  const each = segments * 2 + 1
  const indices: number[] = []
  for (let b = 0; b < blades; b++) {
    const first = b * each
    for (let i = 0; i < segments - 1; i++) {
      const a = first + i * 2
      indices.push(a, a + 1, a + 2, a + 2, a + 1, a + 3)
    }
    const last = first + (segments - 1) * 2
    indices.push(last, last + 1, last + 2)
  }
  return Gpu.mesh({ position: "vec3f", blade: "u32", corner: "u32" }, {
    // It is as high as it is said to be, so that a tuft out of sight is left out.
    position: Float32Array.from({ length: blades * each * 3 }, (_, i) => (i % 3 === 1 ? (Math.floor(i / 3) % each) / (each - 1) : 0)),
    blade: Uint32Array.from({ length: blades * each }, (_, i) => Math.floor(i / each)),
    corner: Uint32Array.from({ length: blades * each }, (_, i) => i % each),
    indices: Uint16Array.from(indices)
  })
}

/**
 * Where grass may grow, as a table over the road: the height of the land, how dense and how long the grass is, and how
 * green. A dense meadow follows from it on the graphics card, so not one tuft is stored.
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
  return { rows, line: { line: spine }, table: { place: land } }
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

const each = {
  at: "vec3f", size: "f32", twist: "f32", thick: "u32", look: "u32", slope: "u32"
} as const
const open = "let tuft = Tuft(each.at, each.size, each.twist, each.thick, each.look, each.slope);"

/** Grass, sown anew for every picture around the place where the camera is. */
export function grass(course: Course, ground: Ground, look: Grass) {
  const { perMetre, straw, foot } = look
  const { rows, line, table } = meadow(course, ground, look.grows)
  const shape = constants({
    TALL: look.tall,
    BUNCH: look.bunch,
    PULL: look.pull,
    GAPS: look.gaps ?? 0,
    WIDTH: columnAt(columns - 1),
    ROWS: rows,
    COLUMNS: columns,
    STEP: rowStep,
    HALF_ROAD: halfWidth,
    EACH: perMetre
  })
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
  const tuftOf = library(tuftCode)
  const tufts = library(`${shape}${tuftsCode}`, scope, tuftOf)
  const blades = library(bladesCode, scope, tuftOf, heaven, sight, noise)
  const paints = library(colors)
  const hue = library(plantsCode, scope, paints, blades, maps)
  const light = library(meadowCode, scope, paints, sun)

  const sow = (name: keyof typeof levels) => {
    const { level, metres } = levels[name]
    return Gpu.rows({
      name: `grass ${name}`,
      fields: each,
      many: metres * perMetre * 2,
      make: ({ index, row }) => code(
        `var tuft: Tuft; if (!grows(index, ${metres}u, ${level}u, &tuft)) { return false; }
        row.at = tuft.root; row.size = tuft.tall; row.twist = tuft.turn; row.thick = tuft.thick; row.look = tuft.look;
        row.slope = tuft.slope; return true;`,
        { index, row },
        [tufts]
      )
    })
  }
  const bent = (name: keyof typeof levels, least: string) => {
    const { blades, segments, fewest, start, end } = levels[name]
    return `${open} let b = blade(tuft, mesh.blade, mesh.corner, ${segments}u, ${least}, ${blades}., ${fewest}., ${start}., ${end}.);`
  }
  const scene = (name: "near" | "middle" | "far") => {
    const { blades: many, segments, thin } = levels[name]
    return Gpu.thing({
      each: sow(name),
      shape: tuft(many, segments),
      sides: "both",
      carry: { n: "vec3f", color: "vec3f", light: "vec2f" },
      moves: 0.8,
      corner: ({ each, mesh, carry }) => code(
        `${bent(name, `frame.spread.x / size.x * distance(each.at, frame.eye) * ${thin}`)}
        let h = hue(tuft, b); carry.n = b.n; carry.color = h.color; carry.light = h.light; return b.p;`,
        { each, mesh, carry, frame: scope.frame, size: world.camera.size },
        [hue]
      ),
      color: ({ at, uv, carry }) => code(
        "at_pixel = uv * size; return meadow(at, carry.n, carry.color, carry.light);",
        { at, uv, carry, size: world.camera.size },
        [light]
      )
    })
  }
  const trails = [0, 1].map(() => new Float32Array(places * floats))
  const lay = trails.map(trail)
  /** The same places as the shaders read them: all heads, then all hips, then all feet. */
  const column = (k: number) =>
    Float32Array.from({ length: 2 * places * 4 }, (_, i) => trails[Math.floor(i / 4 / places)]![(Math.floor(i / 4) % places) * floats + k * 4 + (i % 4)]!)
  let lain = { head: column(0), hips: column(1), feet: column(2) }

  return {
    camera: [scene("near"), scene("middle"), scene("far")],
    shade: Gpu.thing({
      each: sow("shade"),
      shape: tuft(levels.shade.blades, levels.shade.segments),
      sides: "both",
      moves: 0.8,
      corner: ({ each, mesh }) => code(`${bent("shade", ".011")} return b.p;`, { each, mesh }, [blades]),
      color: () => Gpu.wgsl`return vec3f(0.);`
    }),
    still: { meadow: table, meadow_line: line },
    /** The stretch of road that has grass, from metre to metre. */
    stretch(s: number) {
      const first = Math.max(0, Math.floor(s) - behind)
      return [first, Math.max(first, Math.min(Math.floor(course.road.length) - 2, first + behind + ahead))] as const
    },
    /** Where bodies have pressed it down. */
    pressed(bars: Float32Array, fallen: readonly [player: Falling | null, rival: Falling | null]) {
      const fresh = fallen.map((body, i) => lay[i]!(bars.subarray(i * 128), body))
      if (fresh.includes(true)) lain = { head: column(0), hips: column(1), feet: column(2) }
      return lain
    }
  }
}
