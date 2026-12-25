import type { Base, Layer, Picture, SunMap } from "./layer.ts"
import { layout as vertexLayout, upload, type Mesh, type Uploaded, type Vec } from "./mesh.ts"
import code from "./shaders/solid.wgsl?raw"

/** How many numbers one copy takes in a buffer. The last is its `lamp`. */
export const copyFloats = 16
export const copyLayout: GPUVertexBufferLayout = {
  arrayStride: copyFloats * 4,
  stepMode: "instance",
  attributes: [5, 6, 7, 8].map((shaderLocation, i) => ({ shaderLocation, offset: i * 16, format: "float32x4" as const }))
}
/** Where the copy stood in the last picture, for its motion. */
export const beforeLayout: GPUVertexBufferLayout = {
  arrayStride: copyFloats * 4,
  stepMode: "instance",
  attributes: [9, 10, 11].map((shaderLocation, i) => ({ shaderLocation, offset: i * 16, format: "float32x4" as const }))
}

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

export const write = (data: Float32Array, at: number, { at: p, x, y, z, tint = [1, 1, 1], lamp = 0 }: Copy) =>
  data.set([x[0], y[0], z[0], p[0], x[1], y[1], z[1], p[1], x[2], y[2], z[2], p[2], ...tint, lamp], at * copyFloats)

/** One mesh for each distance: use `mesh` while the copy is nearer than `until` metres. */
export type Detail = readonly { readonly mesh: Mesh; readonly until: number }[]

/** The pipelines every solid mesh shares. */
export async function solidPipelines(base: Base) {
  const buffers = [vertexLayout, copyLayout]
  const [still, moving, shade] = await Promise.all([
    base.scene({ label: "solid", code, buffers, cull: "none" }),
    base.scene({ label: "solid moving", code, buffers: [...buffers, beforeLayout], vertex: "moving", cull: "none" }),
    base.shade({ label: "solid", code, buffers })
  ])
  return { still, moving, shade }
}
export type SolidPipelines = Awaited<ReturnType<typeof solidPipelines>>
/** What it takes to draw things that never move. */
export type StillPipelines = Pick<SolidPipelines, "still" | "shade">

/** For meshes with cards of leaves: light falls through the gaps, which costs the early depth test. */
export async function leafPipelines(base: Base): Promise<StillPipelines> {
  const buffers = [vertexLayout, copyLayout]
  const [still, shade] = await Promise.all([
    base.scene({ label: "leaves", code, buffers, fragment: "leaves", cull: "none" }),
    base.shade({ label: "leaves", code, buffers, vertex: "shade_leaves", fragment: "cut" })
  ])
  return { still, shade }
}

/** WGSL of a theme that follows solid.wgsl, for things the shared kinds cannot show. */
export interface Skin {
  readonly code: string
  readonly fragment: string
  /** The fragment that opens holes in the shade, for cards of leaves. */
  readonly cut?: string
}
export async function skinPipelines(base: Base, { code: own, fragment, cut }: Skin): Promise<StillPipelines> {
  const shared = { label: fragment, code: `${code}\n${own}`, buffers: [vertexLayout, copyLayout] }
  const [still, shade] = await Promise.all([
    base.scene({ ...shared, fragment, cull: "none" }),
    base.shade({ ...shared, ...(cut && { vertex: "shade_leaves", fragment: cut }) })
  ])
  return { still, shade }
}

export const draw = (pass: GPURenderPassEncoder, mesh: Uploaded, first: number, count: number) => {
  pass.setVertexBuffer(0, mesh.vertices)
  pass.setIndexBuffer(mesh.indices, "uint32")
  pass.drawIndexed(mesh.count, count, 0, 0, first)
}

/**
 * Add copies to what one level of detail draws, a list with a first copy and a count for each draw. Copies that follow
 * the last ones join them, so one draw shows them all.
 */
export function join(run: number[], first: number, count: number) {
  if (run.length && run.at(-2)! + run.at(-1)! === first) run[run.length - 1]! += count
  else run.push(first, count)
}
export const drawRuns = (pass: GPURenderPassEncoder, meshes: readonly Uploaded[], runs: readonly (readonly number[])[]) =>
  runs.forEach((run, level) => {
    for (let i = 0; i < run.length; i += 2) draw(pass, meshes[level]!, run[i]!, run[i + 1]!)
  })

/** The number of the square of ground a copy stands in, row by row. */
export const squareOf = ({ at }: Copy, side: number) => Math.floor(at[2] / side) * 65536 + Math.floor(at[0] / side)

/** Put the copies of each square together, and find the ball around them. The squares keep the order they come in. */
export function patches(copies: readonly Copy[], radius: number, side: number) {
  const squares = new Map<number, Copy[]>()
  for (const copy of copies) {
    const key = squareOf(copy, side)
    const list = squares.get(key)
    if (list) list.push(copy)
    else squares.set(key, [copy])
  }
  const data = new Float32Array(Math.max(1, copies.length) * copyFloats)
  let count = 0
  const list = [...squares.values()].map(list => {
    const middle = [0, 1, 2].map(i => list.reduce((sum, copy) => sum + copy.at[i]!, 0) / list.length) as unknown as Vec
    const reach = Math.max(...list.map(({ at }) => Math.hypot(at[0] - middle[0], at[1] - middle[1], at[2] - middle[2])))
    const patch = { first: count, count: list.length, middle, reach: reach + radius }
    for (const copy of list) write(data, count++, copy)
    return patch
  })
  return { data, list }
}

/** How far a copy reaches from the place it stands on, and the side of the squares that leave the picture at once. */
export interface Reach {
  readonly radius: number
  readonly bin?: number
}

/** Copies of one mesh that a theme sets up. `leafy` meshes have cards of leaves, which cost more to draw. */
export interface Crowd {
  readonly label: string
  readonly detail: Detail
  readonly copies: readonly Copy[]
  readonly reach: Reach
  readonly leafy?: boolean
  readonly skin?: Skin
  /** False for what stands so far back that its shade would only make the road dark. */
  readonly shades?: boolean
}

/** Copies that never move. They are binned on the ground, so whole squares of them leave the picture at once. */
export function standing(
  { kit }: Base,
  pipelines: StillPipelines,
  label: string,
  detail: Detail,
  copies: readonly Copy[],
  { radius, bin = 24 }: Reach
): Layer {
  const { data, list } = patches(copies, radius, bin)
  const instances = kit.vertices(label, data)
  const meshes = detail.map((level, i) => upload(kit, `${label} ${i}`, level.mesh))
  let picture: Picture | undefined

  const run = (pass: GPURenderPassEncoder, visible: (middle: Vec, reach: number) => boolean, from: Vec | null) => {
    pass.setVertexBuffer(1, instances)
    const runs = detail.map((): number[] => [])
    for (const { first, count, middle, reach } of list) {
      if (!visible(middle, reach)) continue
      const away = from ? Math.hypot(...middle.map((n, i) => n - from[i]!)) - reach : 0
      const level = from ? detail.findIndex(({ until }) => away < until) : detail.length - 1
      if (level >= 0) join(runs[level]!, first, count)
    }
    drawRuns(pass, meshes, runs)
  }
  return {
    prepare: next => {
      picture = next
    },
    cast: (pass, map: SunMap) => {
      if (map === "body" || !copies.length) return
      pass.setPipeline(pipelines.shade)
      run(pass, (p, r) => map === "still" || picture!.casts(map, ...p, r), map === "near" ? picture!.lens.eye : null)
    },
    solid: pass => {
      if (!copies.length) return
      pass.setPipeline(pipelines.still)
      run(pass, (p, r) => picture!.sees(...p, r), picture!.lens.eye)
    }
  }
}

/** Copies placed anew for every picture. A copy keeps its `id` from picture to picture, so that its motion is known. */
export function moving(
  { kit }: Base,
  pipelines: Pick<SolidPipelines, "moving" | "shade">,
  label: string,
  mesh: Mesh,
  most: number,
  radius: number
) {
  const now = new Float32Array(most * copyFloats)
  const was = new Float32Array(most * copyFloats)
  const nowBuffer = kit.vertices(`${label} now`, now)
  const wasBuffer = kit.vertices(`${label} before`, was)
  const uploaded = upload(kit, label, mesh)
  let old = new Map<number, Copy>()
  let all: readonly (Copy & { readonly id: number })[] = []
  let picture: Picture | undefined
  const layer: Layer = {
    cast: (pass, map) => {
      if (map === "body" || map === "still" || !all.some(({ at }) => picture!.casts(map, ...at, radius))) return
      pass.setPipeline(pipelines.shade)
      pass.setVertexBuffer(1, nowBuffer)
      draw(pass, uploaded, 0, all.length)
    },
    solid: pass => {
      if (!all.some(({ at }) => picture!.sees(...at, radius))) return
      pass.setPipeline(pipelines.moving)
      pass.setVertexBuffer(1, nowBuffer)
      pass.setVertexBuffer(2, wasBuffer)
      draw(pass, uploaded, 0, all.length)
    }
  }
  return {
    layer,
    place(next: Picture, copies: readonly (Copy & { readonly id: number })[]) {
      picture = next
      all = copies.slice(0, most)
      all.forEach((copy, i) => {
        write(now, i, copy)
        write(was, i, (next.cut ? undefined : old.get(copy.id)) ?? copy)
      })
      old = new Map(all.map(copy => [copy.id, copy]))
      if (all.length) {
        kit.write(nowBuffer, now)
        kit.write(wasBuffer, was)
      }
    }
  }
}
