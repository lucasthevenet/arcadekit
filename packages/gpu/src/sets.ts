import type { MeshData } from "./types.js"
import type { EyeNode, ThingNode } from "./declare.js"
import type { View } from "./eyes.js"
import { cellOf } from "./kinds.js"
import { type Paper, paperOf, Room, type Store, usage } from "./memory.js"
import { type Block, type Mesh, type Meshes, seats } from "./meshes.js"
import { Rows, type RowSet } from "./rows.js"
import { type Binds, dispatch, group, side } from "./wgsl.js"

/** Something that a shader reads. `changed` is the picture in which what it holds last changed, be it the same object or not. */
export interface Link {
  readonly resource: () => GPUBuffer | GPUTextureView | GPUSampler
  readonly changed: () => number
}
export const newest = (links: readonly Link[]) => links.reduce((most, link) => Math.max(most, link.changed()), 0)

/** The last few things that were made of what changes back and forth, such as two images that swap. */
class Recent<T> {
  private readonly held: T[] = []
  private next = 0
  constructor(private readonly most = 4) {}
  find(is: (one: T) => boolean) { return this.held.find(is) }
  add(one: T) {
    this.held[this.next] = one
    this.next = (this.next + 1) % this.most
    return one
  }
}

/** What a shader reads, bound together. The group stays the same until one of its links has another object. */
export class Group {
  private readonly bound = new Recent<{ readonly held: readonly ReturnType<Link["resource"]>[]; readonly group: GPUBindGroup }>()

  constructor(
    private readonly store: Store, private readonly layout: GPUBindGroupLayout, private readonly links: readonly Pick<Link, "resource">[]
  ) {}

  get() {
    const { links, bound } = this
    const known = bound.find(({ held }) => links.every((link, i) => link.resource() === held[i]))
    if (known) return known.group
    const held = links.map(link => link.resource())
    const group = this.store.device.createBindGroup({
      layout: this.layout,
      entries: held.map((resource, binding) => ({ binding, resource: resource instanceof GPUBuffer ? { buffer: resource } : resource }))
    })
    return bound.add({ held, group }).group
  }
}

/** An order to draw, as `drawIndexedIndirect` reads it, and behind it how far its mesh goes. */
const order = 6
const none = 0xffffffff

/** The copies of a thing, for all eyes that see it: which mesh each row has. */
export class Copies {
  changed = 0
  /** For each mesh, or only for the one that all have. Each eye fills in how many copies it sees. */
  orders = new Uint32Array(order)
  /** For each row its order. Only when rows have meshes of their own. */
  readonly of: Room
  readonly blocks = new Set<Block>()
  private words = new Uint32Array(0)
  private readonly mine: (Mesh | undefined)[] = []
  private made = -1

  constructor(store: Store, readonly meshes: Meshes, readonly thing: ThingNode, readonly rows: RowSet | undefined) {
    this.of = new Room(store, "The meshes of rows", usage.rows)
  }

  /** Rows that the page gives, of which more is known here than of others. */
  get list() {
    if (!(this.rows instanceof Rows)) throw new TypeError("Only the graphics card knows these rows")
    return this.rows
  }

  /** `data` is the mesh that all copies have. */
  update(data: MeshData | null | undefined, now: number) {
    const { rows, thing: { shape } } = this
    if (shape.from === "row") {
      if (this.made >= rows!.changed) return
      this.made = now
      const { list } = this
      if (!this.take(list.count, row => list.mesh(row, shape.name))) return
      this.assign()
    } else {
      if (!this.take(1, () => data ?? null)) return
      this.orders.fill(0)
      this.blocks.clear()
      if (this.mine[0]) this.order(this.mine[0], 0)
    }
    this.changed = now
  }

  /** Whether a row has another mesh than before, or there are more or fewer rows. */
  private take(count: number, mesh: (row: number) => MeshData | null) {
    const { mine, meshes } = this
    let other = mine.length !== count
    for (let row = 0; row < Math.max(count, mine.length); row++) {
      const before = mine[row], data = row < count ? mesh(row) : null
      if (before?.data === (data ?? undefined)) continue
      mine[row] = data ? meshes.use(data) : undefined
      other ||= mine[row] !== before
      if (before) meshes.drop(before)
    }
    mine.length = count
    return other
  }

  private order(mesh: Mesh, at: number) {
    this.orders.set([mesh.indices, 0, mesh.index, mesh.corner, 0], at * order)
    new Float32Array(this.orders.buffer)[at * order + 5] = mesh.reach
    this.blocks.add(mesh.block)
  }

  /** Each mesh gets as much room behind the one before as it has rows, so an eye can list there which ones it sees. */
  private assign() {
    const { mine, meshes: { blocks } } = this, first = new Map(blocks.map((block, i) => [block, i * seats]))
    this.orders = new Uint32Array(Math.max(blocks.length, 1) * seats * order)
    this.words = new Uint32Array(Math.max(mine.length, 1)).fill(none)
    this.blocks.clear()
    const counts = new Uint32Array(this.orders.length / order)
    for (const [row, mesh] of mine.entries()) {
      if (!mesh) continue
      const at = first.get(mesh.block)! + mesh.seat
      if (!counts[at]!++) this.order(mesh, at)
      this.words[row] = at
    }
    let start = 0
    for (const [at, count] of counts.entries()) {
      this.orders[at * order + 4] = start
      start += count
    }
    this.of.fit(this.words.byteLength)
    this.of.write(this.words)
  }

  rest() { if (this.of.rest()) this.of.write(this.words) }
  destroy() {
    this.take(0, () => null)
    this.of.destroy()
  }
}

/** Lists for each mesh which rows with it an eye sees, and counts them. */
const cullCode = `struct Task { planes: array<vec4f, 6>, count: u32, wide: u32, at: u32, size: u32, sizes: u32, apart: u32, moves: f32, there: u32 }
struct Order { indices: u32, copies: atomic<u32>, index: u32, corner: u32, start: u32, reach: f32 }
@group(0) @binding(0) var<uniform> task: Task;
@group(0) @binding(1) var<storage, read> rows: array<f32>;
@group(0) @binding(2) var<storage, read> meshes: array<u32>;
@group(0) @binding(3) var<storage, read_write> orders: array<Order>;
@group(0) @binding(4) var<storage, read_write> seen: array<u32>;
@compute @workgroup_size(${group}) fn cull(@builtin(global_invocation_id) id: vec3u) {
  let row = id.x + id.y * ${group * side}u;
  if (row >= task.count) { return; }
  var mesh = 0u;
  if (task.apart == 1u) { mesh = meshes[row]; }
  if (mesh == ${none}u) { return; }
  let own = row * task.wide;
  if (task.there != ${none}u && rows[own + task.there] == 0.) { return; }
  var at = vec3f(0.);
  if (task.at != ${none}u) { at = vec3f(rows[own + task.at], rows[own + task.at + 1], rows[own + task.at + 2]); }
  var size = 1.;
  if (task.sizes > 0) { size = abs(rows[own + task.size]); }
  if (task.sizes > 1) { size = max(size, max(abs(rows[own + task.size + 1]), abs(rows[own + task.size + 2]))); }
  let far = (orders[mesh].reach + task.moves) * size;
  for (var i = 0; i < 6 && task.moves < 1e30; i++) {
    if (dot(task.planes[i].xyz, at) + task.planes[i].w < -far) { return; }
  }
  seen[orders[mesh].start + atomicAdd(&orders[mesh].copies, 1u)] = row;
}`

/** The one shader that leaves out what an eye cannot see. */
export async function cullOn(device: GPUDevice): Promise<Made<GPUComputePipeline>> {
  const types = ["uniform", "read-only-storage", "read-only-storage", "storage", "storage"] as const
  const layout = device.createBindGroupLayout({
    label: "cull", entries: types.map((type, binding) => ({ binding, visibility: 4, buffer: { type } }))
  })
  const pipeline = await device.createComputePipelineAsync({
    label: "cull", layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
    compute: { module: device.createShaderModule({ label: "cull", code: cullCode }) }
  })
  return { layout, pipeline }
}

/** What a shader has become on a device. */
export interface Made<Pipeline = GPURenderPipeline> { readonly layout: GPUBindGroupLayout; readonly pipeline: Pipeline }

/** One thing in one eye. */
export class Sight {
  readonly seen: Room
  private readonly orders: Room
  private readonly task: GPUBuffer | undefined
  private readonly culled: Group
  private readonly group: Group
  private readonly read: readonly Link[]
  /** Far to near, for `"over"`. */
  private sorted: number[] = []
  private readonly bundles = new Map<Block, Recent<{
    readonly bundle: GPURenderBundle; readonly group: GPUBindGroup; readonly orders: GPUBuffer
  }>>()

  /** `links` gives what its shaders read, where each drawing has its own list of the rows that it draws. */
  constructor(
    private readonly store: Store, cull: Made<GPUComputePipeline>, eye: EyeNode, private readonly paper: Paper,
    private readonly made: Made, readonly copies: Copies, binds: Binds,
    links: (binds: Binds, own: Link["resource"]) => readonly Link[]
  ) {
    const { rows, thing } = copies
    this.seen = new Room(store, "What an eye sees", usage.rows)
    this.orders = new Room(store, "Orders to draw", usage.orders)
    if (rows && thing.blend !== "over") this.task = store.device.createBuffer({ label: "cull", size: 128, usage: usage.settings })
    this.culled = new Group(store, cull.layout, [
      () => this.task!, () => rows!.buffer, () => copies.of.buffer, () => this.orders.buffer, () => this.seen.buffer
    ].map(resource => ({ resource })))
    const read = links(binds, () => this.seen.buffer), places = Array.from(binds.all.values(), bind => bind.place)
    this.group = new Group(store, made.layout, read)
    // Its own eye moves everything in it, so that says nothing about this thing.
    this.read = read.filter((_, i) => !(places[i]!.of === "look" && places[i]!.eye === eye))
  }

  /** When something that decides how it looks has last changed. */
  get changed() { return Math.max(this.copies.changed, this.copies.rows?.changed ?? 0, newest(this.read)) }

  /** Send what the card needs to paint this. True if it has to count first what the eye sees. */
  prepare(view: View) {
    const { copies: { orders, rows, thing, blocks }, store: { device } } = this
    const count = blocks.size ? rows ? rows.count : 1 : 0
    this.orders.fit(orders.byteLength)
    this.seen.fit(count * 4)
    if (!this.task) {
      const own = orders.slice()
      own[1] = rows ? this.sort(view, count) : count
      this.orders.write(own)
      return false
    }
    this.orders.write(orders)
    if (!count) return false
    const each = thing.each!, { layout } = each, at = cellOf(layout, "at"), size = cellOf(layout, "size")
    const task = new Uint32Array(32), floats = new Float32Array(task.buffer)
    floats.set(view.planes)
    task.set([count, layout.stride / 4, at?.at ?? none, size?.at ?? 0, size?.size ?? 0, thing.shape.from === "row" ? 1 : 0], 24)
    floats[30] = thing.moves === "anywhere" ? 1e30 : thing.moves
    task[31] = each.kind === "rows" ? each.there.at : none
    device.queue.writeBuffer(this.task, 0, task)
    return true
  }

  dispatch(pass: GPUComputePassEncoder) {
    pass.setBindGroup(0, this.culled.get())
    dispatch(pass, this.copies.rows!.count)
  }

  /** List the rows that the eye sees, far to near. They are mostly in order already, which is what the sort is fast for. */
  private sort({ numbers: clip, planes }: View, count: number) {
    const { list: { floats }, thing, orders } = this.copies, { layout } = thing.each!
    const wide = layout.stride / 4, at = cellOf(layout, "at")?.at, size = cellOf(layout, "size")
    const reach = new Float32Array(orders.buffer)[5]!, moves = thing.moves === "anywhere" ? Infinity : thing.moves
    const depth = new Float32Array(count), hidden = new Uint8Array(count)
    for (let row = 0; row < count && at !== undefined; row++) {
      const own = row * wide, x = floats[own + at]!, y = floats[own + at + 1]!, z = floats[own + at + 2]!
      let most = size ? 0 : 1
      for (let i = 0; size && i < size.size; i++) most = Math.max(most, Math.abs(floats[own + size.at + i]!))
      depth[row] = clip[2]! * x + clip[6]! * y + clip[10]! * z
      for (let i = 0; i < 24; i += 4) {
        if (planes[i]! * x + planes[i + 1]! * y + planes[i + 2]! * z + planes[i + 3]! < -(reach + moves) * most) hidden[row] = 1
      }
    }
    const sorted = this.sorted.length > count ? this.sorted.filter(row => row < count) : this.sorted
    for (let row = sorted.length; row < count; row++) sorted.push(row)
    this.sorted = sorted.sort((a, b) => depth[b]! - depth[a]!)
    const seen = Uint32Array.from(sorted.filter(row => !hidden[row]))
    this.seen.write(seen)
    return seen.length
  }

  /** The commands that draw it. They stay the same until a buffer or an image in them is another one. */
  drawn(): readonly GPURenderBundle[] {
    const { copies: { blocks, rows, orders: { length }, meshes, thing }, store: { device }, bundles } = this
    if (rows?.count === 0 || !blocks.size) return []
    const group = this.group.get(), orders = this.orders.buffer
    for (const block of bundles.keys()) if (!blocks.has(block)) bundles.delete(block)
    return Array.from(blocks, block => {
      let recent = bundles.get(block)
      if (!recent) bundles.set(block, recent = new Recent())
      const known = recent.find(one => one.group === group && one.orders === orders)
      if (known) return known.bundle
      const { colors, depth, samples } = paperOf(this.paper)
      const pass = device.createRenderBundleEncoder({
        label: "a thing", colorFormats: colors, sampleCount: samples, ...depth && { depthStencilFormat: depth },
        ...thing.blend && { depthReadOnly: true }
      })
      pass.setPipeline(this.made.pipeline)
      pass.setBindGroup(0, group)
      pass.setVertexBuffer(0, block.vertex)
      pass.setIndexBuffer(block.index, "uint32")
      const apart = thing.shape.from === "row", first = apart ? meshes.blocks.indexOf(block) * seats : 0
      for (let i = 0; i < (apart ? seats : length / order); i++) pass.drawIndexedIndirect(orders, (first + i) * order * 4)
      return recent.add({ bundle: pass.finish(), group, orders }).bundle
    })
  }

  rest() {
    this.seen.rest()
    this.orders.rest()
  }
  destroy() {
    this.seen.destroy()
    this.orders.destroy()
    this.task?.destroy()
  }
}
