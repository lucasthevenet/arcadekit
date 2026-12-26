import { Gpu } from "@arcadekit/gpu"
import { code, library } from "./code.ts"
import { world, type World } from "./given.ts"
import { stride, type Mesh, type Vec } from "./mesh.ts"
import { heaven, noise, scope, shelf, sight, sun, surfaces } from "./shared.ts"
import cornerCode from "./shaders/solid-corner.wgsl?raw"
import solidCode from "./shaders/solid.wgsl?raw"
import swayCode from "./shaders/sway.wgsl?raw"
import twigCode from "./shaders/twig.wgsl?raw"

/** Where one copy of a mesh stands. The columns are the directions the mesh's own axes point to, and may be scaled. */
export interface Copy {
  readonly at: Vec
  readonly x: Vec
  readonly y: Vec
  readonly z: Vec
  /** Multiplies the albedo. */
  readonly tint?: Vec
  /** Radiance of its lamps as a multiple of their colour. */
  readonly lamp?: number
}

/** Stand upright, turned around Y like a road heading: 0 leaves the mesh as it is, with -Z ahead. */
export function upright(at: Vec, heading = 0, size = 1, tint: Vec = [1, 1, 1]): Copy {
  const [c, s] = [Math.cos(heading) * size, Math.sin(heading) * size]
  return { at, x: [c, 0, s], y: [0, size, 0], z: [-s, 0, c], tint }
}

/** One mesh for each distance: use `mesh` while the copy is nearer than `until` metres. */
export type Detail = readonly { readonly mesh: Mesh; readonly until: number }[]

/** WGSL of a theme that follows solid.wgsl, for things the shared kinds cannot show. */
export interface Skin {
  readonly list: "trunks" | "greens" | "strewn"
  readonly code: string
  /** The function that paints it, and the one that finds the holes in its shade, for cards of leaves. */
  readonly paint: string
  readonly cut?: { readonly code: string; readonly name: string }
}

/** Copies of one mesh that a theme sets up. `leafy` meshes have cards of leaves, which melt from one level into the next. */
export interface Crowd {
  readonly label: string
  readonly detail: Detail
  readonly copies: readonly Copy[]
  readonly leafy?: boolean
  readonly skin?: Skin
  /** False for what stands so far back that its shade would only make the road dark. */
  readonly shades?: boolean
}

// ---- What the lists of given.ts are filled with

type Shown = World["plain"] extends readonly (infer Row)[] | null ? Row : never
type Shading = World["plain_shade"] extends readonly (infer Row)[] | null ? Row : never
type Shape = NonNullable<Shown["shape"]>
export type Look = "plain" | "leaves" | Skin["list"]

const shapes = new WeakMap<Mesh, Shape>()
/** A mesh as the renderer takes it. The same mesh is the same object, so that it is known again. */
export function shapeOf(mesh: Mesh): Shape {
  let shape = shapes.get(mesh)
  if (!shape) {
    const { buffer, byteOffset, byteLength } = mesh.vertices
    const [floats, words] = [new Float32Array(buffer, byteOffset, byteLength / 4), new Uint32Array(buffer, byteOffset, byteLength / 4)]
    const [wide, count] = [stride / 4, byteLength / stride]
    const column = (at: number) => Uint32Array.from({ length: count }, (_, i) => words[i * wide + at]!)
    shape = {
      position: Float32Array.from({ length: count * 3 }, (_, i) => floats[Math.floor(i / 3) * wide + (i % 3)]!),
      facing: Uint32Array.from({ length: count * 2 }, (_, i) => words[(i >> 1) * wide + 3 + (i & 1)]!),
      paint: column(5),
      traits: column(6),
      uv: column(7),
      indices: mesh.indices as Uint32Array<ArrayBuffer>
    }
    shapes.set(mesh, shape)
  }
  return shape
}

const standOf = ({ at, x, y, z }: Copy) => ({ at, x, y, z, size: Math.max(...[x, y, z].map(way => Math.hypot(...way))) })
export const rowOf = (copy: Copy) => ({ ...standOf(copy), tint: [...(copy.tint ?? [1, 1, 1]), copy.lamp ?? 0] as const })

/** The last share of the way to the next level of detail, in which leaves of both are drawn. MELT in solid-corner.wgsl. */
const band = 0.12
/** Metres that the eye may move before the levels are picked anew. */
const step = 1

/** The rows of crowds that are painted alike. `pick` gives the same array until the eye has moved. */
function levels(crowds: readonly Crowd[]) {
  // Leaves have two rows for each copy, one for the even levels and one for the odd ones, since two of them can melt
  // into each other. A row keeps its place, and has no mesh while its level is not there.
  const all = crowds.flatMap(({ copies, detail, leafy = false }) => {
    const untils = detail.map(({ until }) => until)
    return copies.map(copy => {
      const row = rowOf(copy)
      const none: Shown = { ...row, from: 0, until: 0, shape: null }
      const made: Shown[] = []
      const level = (i: number) =>
        (made[i] ??= {
          ...row,
          ...(leafy ? { from: i ? untils[i - 1]! : 0, until: untils[i]! } : { from: 0, until: 1e9 }),
          shape: shapeOf(detail[i]!.mesh)
        })
      return { at: copy.at, untils, leafy, none, level }
    })
  })
  let from: Vec = [Infinity, 0, 0]
  let rows: readonly Shown[] = []
  return (eye: Vec) => {
    if (Math.hypot(eye[0] - from[0], eye[1] - from[1], eye[2] - from[2]) < step) return rows
    from = eye
    const next: Shown[] = []
    for (const { at, untils, leafy, none, level } of all) {
      const far = Math.hypot(at[0] - eye[0], at[1] - eye[1], at[2] - eye[2])
      if (!leafy) {
        const i = untils.findIndex(until => far < until)
        next.push(i < 0 ? none : level(i))
        continue
      }
      const slots = [none, none]
      for (let i = 0; i < untils.length; i++) {
        const begin = i ? untils[i - 1]! * (1 - band) - step : 0
        if (far >= begin && far < untils[i]! + step) slots[i & 1] = level(i)
      }
      next.push(...slots)
    }
    return (rows = next)
  }
}

const shade = (crowds: readonly Crowd[]): readonly Shading[] =>
  crowds.flatMap(({ detail, copies, shades = true }) => {
    if (!shades) return []
    // The shade of a plant needs no more leaves than the second level has.
    const [close, far] = [detail[Math.min(1, detail.length - 1)]!, detail.at(-1)!].map(({ mesh }) => shapeOf(mesh))
    return copies.map(copy => ({ ...standOf(copy), close: close!, far: far! }))
  })

// ---- How they look

export const corners = library(cornerCode)
const sway = library(swayCode, scope, sight)
const twigs = library(twigCode, {}, heaven, noise)
const solid = library(solidCode, scope, corners, twigs, sight, sun, surfaces)

/** A function of solid.wgsl, or of the skin of a theme, for every copy of a list. */
function copies(each: typeof world.plain | typeof world.loose, paint: string, melts: boolean, own?: string) {
  const file = own ? library(own, scope, solid) : solid
  return Gpu.thing({
    each: each as typeof world.plain,
    shape: "shape",
    sides: "both",
    carry: { n: "vec3f", paint: "vec4f", traits: "vec4f", uv: "vec2f", more: "vec2f" },
    // The wind takes nothing further than that.
    moves: 1,
    corner: ({ each, mesh, normal, carry }) => code(
      `let facing = unpack2x16snorm(mesh.facing.y); let axes = Axes(each.x, each.y, each.z); let root = each.at;
      let n = normalize(along(axes, vec3f(unpack2x16snorm(mesh.facing.x), facing.x)));
      let share = ${melts ? "share_at(distance(root, frame.eye), each.from, each.until)" : "each.tint.a"};
      normal = n; carry.n = n; carry.traits = unpack4x8unorm(mesh.traits); carry.uv = unpack2x16unorm(mesh.uv);
      let root_of = unpack4x8unorm(mesh.paint); carry.paint = vec4f(root_of.rgb * root_of.rgb * each.tint.rgb, root_of.a);
      carry.more = vec2f(share, facing.y * 32767. + 1.);
      ${melts ? "if (share == 2.) { return root; }" : ""}
      return sway(root + along(axes, mesh.position), root, carry.traits);`,
      { each, mesh, normal, carry, frame: scope.frame },
      [corners, sway]
    ),
    color: ({ mesh, at, normal, uv, carry }) => code(
      `at_pixel = uv * size;
      return ${paint}(Point(at, carry.n, dot(normal, carry.n) > 0., carry.paint, carry.traits, kind_of(carry.traits),
        carry.uv, mesh.position, carry.more.x, carry.more.y));`,
      { mesh, at, normal, uv, carry, size: world.camera.size },
      [file]
    )
  })
}

/** What the holes of a card are found by. */
interface Open {
  readonly mesh: Readonly<Record<"facing" | "traits", Gpu.Hole>>
  readonly carry: { readonly uv: Gpu.Hole }
}
/** The shade of all copies of a list. Whoever sees it from afar cannot tell that it sways, so those maps can stay as they are. */
function shades(
  each: typeof world.plain_shade | typeof world.loose, shape: "close" | "far" | "shape", sways: boolean, cut?: Skin["cut"]
) {
  const holes = cut && library(cut.code, scope, twigs, shelf)
  return Gpu.thing({
    each: each as typeof world.plain_shade,
    shape: shape as "close",
    sides: "both",
    carry: { uv: "vec2f" },
    moves: 1,
    corner: ({ each, mesh, carry }) => code(
      `carry.uv = unpack2x16unorm(mesh.uv);
      let p = each.at + along(Axes(each.x, each.y, each.z), mesh.position);
      return ${sways ? "sway(p, each.at, unpack4x8unorm(mesh.traits))" : "p"};`,
      { each, mesh, carry },
      sways ? [corners, sway] : [corners]
    ),
    ...(holes && {
      holes: ({ mesh, carry }: Open) => code(
        `let traits = unpack4x8unorm(mesh.traits);
        return ${cut.name}(kind_of(traits), carry.uv, traits, unpack2x16snorm(mesh.facing.y).y * 32767. + 1.);`,
        { mesh, carry },
        [corners, holes]
      )
    }),
    color: () => Gpu.wgsl`return vec3f(0.);`
  })
}

const looks: readonly Look[] = ["plain", "leaves", "trunks", "greens", "strewn"]
const lookOf = ({ skin, leafy }: Crowd): Look => skin?.list ?? (leafy ? "leaves" : "plain")

/** Everything that stands where it is for a whole course: the things to draw, and the rows of their lists. */
export function standing(crowds: readonly Crowd[]) {
  const kinds = looks.flatMap(look => {
    const own = crowds.filter(crowd => crowd.copies.length && lookOf(crowd) === look)
    return own.length ? [{ look, own, skin: own[0]!.skin, pick: levels(own), rows: shade(own) }] : []
  })
  const fixed: Record<`${Look}_shade`, readonly Shading[]> = {
    plain_shade: [], leaves_shade: [], trunks_shade: [], greens_shade: [], strewn_shade: []
  }
  const empty: Record<Look, readonly Shown[]> = { plain: [], leaves: [], trunks: [], greens: [], strewn: [] }
  for (const { look, rows } of kinds) fixed[`${look}_shade`] = rows
  const shaded = kinds.filter(({ rows }) => rows.length)
  const cutOf = ({ look, skin }: (typeof kinds)[number]) => skin?.cut ?? (look === "leaves" ? { code: "", name: "cut_leaves" } : undefined)
  const far = shaded.map(kind => shades(world[`${kind.look}_shade`], "far", false, cutOf(kind)))
  return {
    camera: kinds.map(({ look, skin }) =>
      copies(world[look], skin?.paint ?? (look === "leaves" ? "leaves" : "solid"), look === "leaves" || look === "greens", skin?.code)),
    near: shaded.map(kind => shades(world[`${kind.look}_shade`], "close", true, cutOf(kind))),
    wide: far,
    still: far,
    fixed,
    /** What the camera sees from there. */
    rows(eye: Vec) {
      const rows = { ...empty }
      for (const { look, pick } of kinds) rows[look] = pick(eye)
      return rows
    }
  }
}

/** Copies that move. Each has an `id` that no other has, so that its motion is known. */
export type Moving = Copy & { readonly id: string; readonly mesh: Mesh }
export const moving = {
  camera: copies(world.loose, "solid", false),
  shade: shades(world.loose, "shape", false),
  rows: (all: readonly Moving[]) => all.map(copy => ({ id: copy.id, ...rowOf(copy), shape: shapeOf(copy.mesh) }))
}
