import type { Bitmap, ImageOptions, Pixels, Size } from "./types.js"
import { cover, type Sampling } from "./wgsl.js"

const { ceil, floor, log2, max, min, round } = Math
/** `GPUBufferUsage` and `GPUTextureUsage` by what they are for here. Only a browser defines those names. */
export const usage = {
  rows: 0x80 | 0x08, made: 0x80 | 0x08 | 0x04, orders: 0x80 | 0x100 | 0x20 | 0x08, settings: 0x40 | 0x08, corners: 0x20 | 0x08, indices: 0x10 | 0x08,
  stamps: 0x200 | 0x04, read: 0x01 | 0x08
}
const images = { painted: 0x10 | 0x04, held: 0x10 | 0x04 | 0x02 | 0x01, thrown: 0x10 }

const samplers: { readonly [K in Sampling]: GPUSamplerDescriptor } = {
  soft: { magFilter: "linear", minFilter: "linear", mipmapFilter: "linear" },
  hard: {},
  "soft tiles": { magFilter: "linear", minFilter: "linear", mipmapFilter: "linear", addressModeU: "repeat", addressModeV: "repeat" },
  "hard tiles": { addressModeU: "repeat", addressModeV: "repeat" },
  compare: { magFilter: "linear", minFilter: "linear", compare: "greater-equal" }
}

export const premultiplied: GPUBlendState = {
  color: { srcFactor: "one", dstFactor: "one-minus-src-alpha" }, alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" }
}

/** Something on the card that whoever made it gives back. */
export interface Held { readonly destroy: () => void }

/** What a device has for everybody who draws with it, and the commands of the picture that is being made. */
export class Store {
  private readonly samplers = new Map<Sampling, GPUSampler>()
  private readonly copies = new Map<GPUTextureFormat, GPURenderPipeline>()
  private readonly copied = new WeakMap<GPUTextureView, { readonly how: Sampling; readonly group: GPUBindGroup }>()
  private readonly layout: GPUBindGroupLayout
  private commands: GPUCommandEncoder | undefined
  private gone: Held[] = []

  /** Room that has not been needed for `patience` pictures is given back. */
  constructor(readonly device: GPUDevice, readonly patience = 60) {
    this.layout = device.createBindGroupLayout({
      label: "copy of an image", entries: [{ binding: 0, visibility: 2, texture: {} }, { binding: 1, visibility: 2, sampler: {} }]
    })
  }

  /** Get ready to copy images into this format. */
  async copyInto(format: GPUTextureFormat, blend?: GPUBlendState) {
    const { device } = this
    const module = device.createShaderModule({
      label: "copy of an image", code: `${cover}
@group(0) @binding(0) var image: texture_2d<f32>;
@group(0) @binding(1) var reads: sampler;
@fragment fn copy_(v: Cover_) -> @location(0) vec4f { return textureSample(image, reads, v.uv); }`
    })
    this.copies.set(format, await device.createRenderPipelineAsync({
      label: "copy of an image", layout: device.createPipelineLayout({ bindGroupLayouts: [this.layout] }),
      vertex: { module, entryPoint: "main_" }, fragment: { module, entryPoint: "copy_", targets: [{ format, ...blend && { blend } }] }
    }))
  }

  sampler(how: Sampling) {
    let sampler = this.samplers.get(how)
    if (!sampler) this.samplers.set(how, sampler = this.device.createSampler({ label: how, ...samplers[how] }))
    return sampler
  }

  /** Draw one image over the whole of another. */
  copy(pass: GPURenderPassEncoder, format: GPUTextureFormat, from: GPUTextureView, how: Sampling) {
    let copied = this.copied.get(from)
    if (copied?.how !== how) {
      const entries = [{ binding: 0, resource: from }, { binding: 1, resource: this.sampler(how) }]
      this.copied.set(from, copied = { how, group: this.device.createBindGroup({ layout: this.layout, entries }) })
    }
    pass.setPipeline(this.copies.get(format)!)
    pass.setBindGroup(0, copied.group)
    pass.draw(3)
  }

  get busy() { return this.commands !== undefined }
  get encoder() { return this.commands ??= this.device.createCommandEncoder() }
  /** Give something back once the commands that may still read it are on their way. */
  later(held: Held) { this.gone.push(held) }
  cancel() { this.commands = undefined }
  /** After this, nothing on the card reads what was given back `later`, so it goes too. */
  submit() {
    const { commands } = this
    this.commands = undefined
    if (commands) this.device.queue.submit([commands.finish()])
    for (const held of this.gone.splice(0)) held.destroy()
  }
}

const least = 256
const megabytes = (bytes: number) => `${round(bytes / 1024 / 102.4) / 10} MB`

/** A buffer that grows and shrinks with what it holds. */
export class Room {
  private held: GPUBuffer | undefined
  private need = 0
  private calm = 0

  /** `what` is for errors. */
  constructor(private readonly store: Store, private readonly what: string, private readonly use: number) {}

  get buffer() {
    if (!this.held) this.make(least)
    return this.held!
  }
  private make(size: number) {
    const before = this.held
    if (before) this.store.later(before)
    this.held = this.store.device.createBuffer({ label: this.what, size, usage: this.use })
    this.calm = 0
    return before
  }

  /** Make room for this many bytes. True if it is another buffer now, with nothing in it. */
  fit(bytes: number) {
    this.need = bytes
    const size = this.held?.size ?? 0
    if (this.held && bytes <= size) return false
    const { maxBufferSize, maxStorageBufferBindingSize } = this.store.device.limits
    const most = min(maxBufferSize, maxStorageBufferBindingSize)
    if (bytes > most) {
      throw new RangeError(`${this.what} needs ${megabytes(bytes)}, and this graphics card has ${megabytes(most)} for one list`)
    }
    this.make(min(max(size * 2, ceil(bytes / least) * least), most))
    return true
  }
  /**
   * Once in each picture, with what is needed from now on. If it had been mostly empty for long, it is another and smaller
   * buffer now. Then this gives the one before, which is there until the commands of this picture are on their way.
   */
  rest(bytes = this.need) {
    this.need = bytes
    if (!this.held || this.need >= this.held.size / 4 || this.held.size <= least) this.calm = 0
    else if (++this.calm >= this.store.patience) return this.make(max(ceil(this.need * 2 / least) * least, least))
    return undefined
  }
  /** Everything counts in numbers. They go to the place where they are here, or to `to`. */
  write(data: Float32Array | Uint32Array | Int32Array, from = 0, count = data.length - from, to = from) {
    if (count) this.store.device.queue.writeBuffer(this.buffer, to * 4, data.buffer, data.byteOffset + from * 4, count * 4)
  }
  destroy() {
    this.held?.destroy()
    this.held = undefined
  }
}

// ---- Images that the game gives

const formatOf = ({ numbers }: ImageOptions): GPUTextureFormat => numbers ? "rgba8unorm" : "rgba8unorm-srgb"
/** The formats that images are scaled into. */
export const scaled = [formatOf({}), formatOf({ numbers: true })]

export function imageOf(store: Store, what: string, [width, height]: Size, layers: number, options: ImageOptions) {
  const { maxTextureDimension2D: most, maxTextureArrayLayers } = store.device.limits
  if (max(width, height) > most) throw new RangeError(`${what} is ${width} by ${height} pixels, and this graphics card takes ${most}`)
  if (layers > maxTextureArrayLayers) {
    throw new RangeError(`${what} has ${layers} different ones, and this graphics card takes ${maxTextureArrayLayers} in one list`)
  }
  return store.device.createTexture({
    label: what, size: [width, height, layers], format: formatOf(options), usage: images.held,
    mipLevelCount: options.pixels ? 1 : 1 + floor(log2(max(width, height)))
  })
}

/** Put pixels into one layer, scaled to its size, and make the smaller sizes from it. */
function put(store: Store, what: string, texture: GPUTexture, layer: number, pixels: Pixels, options: ImageOptions) {
  const { device: { queue } } = store, { width, height } = pixels, to = { texture, origin: [0, 0, layer] }
  const part = (from: GPUTexture, layer: number, level: number) =>
    from.createView({ dimension: "2d", baseArrayLayer: layer, arrayLayerCount: 1, baseMipLevel: level, mipLevelCount: 1 })
  const copy = (from: GPUTextureView, to: GPUTextureView) => {
    const pass = store.encoder.beginRenderPass({ label: what, colorAttachments: [{ view: to, loadOp: "clear", storeOp: "store" }] })
    store.copy(pass, texture.format, from, options.pixels ? "hard" : "soft")
    pass.end()
  }
  if (width !== texture.width || height !== texture.height) {
    // The smaller sizes of the original keep it from losing pixels on the way.
    const original = imageOf(store, what, [width, height], 1, options)
    put(store, what, original, 0, pixels, options)
    copy(original.createView(), part(texture, layer, 0))
    store.later(original)
  } else if (isBitmap(pixels)) {
    const { data } = pixels
    if (data.length !== width * height * 4) {
      throw new TypeError(`${what} has ${data.length} numbers for ${width} by ${height} pixels, which need ${width * height * 4}`)
    }
    queue.writeTexture(to, data.buffer, { offset: data.byteOffset, bytesPerRow: width * 4 }, [width, height])
  } else {
    // A texture of the assets is the `ImageBitmap` of the browser.
    queue.copyExternalImageToTexture({ source: pixels as ImageBitmap }, to, [width, height])
  }
  for (let level = 1; level < texture.mipLevelCount; level++) copy(part(texture, layer, level - 1), part(texture, layer, level))
}
const isBitmap = (pixels: Pixels): pixels is Bitmap => "data" in pixels
/** The same array is the same image, whatever object it comes in. */
const keyOf = (pixels: Pixels): object => isBitmap(pixels) ? pixels.data : pixels

/** An image that the page gives on its own. */
export class Poster {
  changed = 0
  view: GPUTextureView | undefined
  private texture: GPUTexture | undefined
  private shown: object | undefined

  constructor(private readonly store: Store, private readonly what: string, private readonly options: ImageOptions) {}

  show(pixels: Pixels, now: number) {
    const key = keyOf(pixels)
    if (key === this.shown) return
    if (this.texture?.width !== pixels.width || this.texture.height !== pixels.height) {
      const next = imageOf(this.store, this.what, [pixels.width, pixels.height], 1, this.options)
      if (this.texture) this.store.later(this.texture)
      this.texture = next
      this.view = next.createView()
    }
    put(this.store, this.what, this.texture!, 0, pixels, this.options)
    this.shown = key
    this.changed = now
  }
  destroy() { this.texture?.destroy() }
}

/** The images of a list. Rows that give the same one share a layer. */
export class Album {
  view!: GPUTextureView
  private texture!: GPUTexture
  private readonly layers = new Map<object, { readonly layer: number; users: number }>()
  private free: number[] = []
  private room = 0
  private calm = 0

  constructor(
    private readonly store: Store, private readonly what: string, private readonly size: Size, private readonly options: ImageOptions
  ) {
    this.make(0)
  }

  /** A list without images still has something to bind, as small as it can be. */
  private make(room: number) {
    const { store, texture: old } = this
    const next = imageOf(store, this.what, room ? this.size : [1, 1], room || 1, this.options)
    if (this.room && room) {
      for (let mipLevel = 0; mipLevel < old.mipLevelCount; mipLevel++) {
        store.encoder.copyTextureToTexture({ texture: old, mipLevel }, { texture: next, mipLevel },
          [max(1, old.width >> mipLevel), max(1, old.height >> mipLevel), this.room])
      }
    } else this.free = []
    if (old) store.later(old)
    for (let layer = room - 1; layer >= this.room; layer--) this.free.push(layer)
    this.texture = next
    this.view = next.createView({ dimension: "2d-array" })
    this.room = room
  }

  use(pixels: Pixels) {
    const key = keyOf(pixels), known = this.layers.get(key)
    if (known) {
      known.users++
      return known.layer
    }
    if (!this.free.length) this.make(max(this.room + 1, min(this.room * 2, this.store.device.limits.maxTextureArrayLayers)))
    const layer = this.free.pop()!
    put(this.store, this.what, this.texture, layer, pixels, this.options)
    this.layers.set(key, { layer, users: 1 })
    return layer
  }
  drop(pixels: Pixels) { this.layers.get(keyOf(pixels))!.users-- }

  /** After each picture, because an image that has only changed its row was not given back in between. */
  rest() {
    for (const [key, { layer, users }] of this.layers) {
      if (users) continue
      this.layers.delete(key)
      this.free.push(layer)
    }
    if (this.layers.size || !this.room) this.calm = 0
    else if (++this.calm >= this.store.patience) this.make(0)
  }
  destroy() { this.texture.destroy() }
}

// ---- Images that the renderer paints

/** What an image is painted on. */
export interface Paper {
  /** A map of shadows has no colors. */
  readonly colors: boolean
  readonly samples: 1 | 4
  /** Whether it has a depth, and whether somebody reads that later. */
  readonly depth: "none" | "thrown" | "kept"
  /** Whether what lets light through reads the depth of the rest. It is then painted in a second pass, which cannot change it. */
  readonly behind: boolean
  /** Whether it has a second image, of how far each thing has moved. */
  readonly motion: boolean
}
export const flat: Paper = { colors: true, samples: 1, depth: "none", behind: false, motion: false }

export interface Target extends Held {
  readonly size: Size
  /** The image, or the depths of a map of shadows. */
  readonly view: GPUTextureView
  readonly depth: GPUTextureView | undefined
  /** With as many places in each pixel as it was painted with, because the middle between two motions is none. */
  readonly motion: GPUTextureView | undefined
  /** One pass, or a second one for what lets light through. */
  readonly passes: readonly GPURenderPassDescriptor[]
}
/** What every painted image is made of: light without an upper end, already multiplied by how much is covered. */
export const painted: GPUTextureFormat = "rgba16float"
const depths: GPUTextureFormat = "depth32float"
/** How far something has moved, see `motionIn`. */
export const motions: GPUTextureFormat = "rg16float"

export function target({ device }: Store, label: string, size: Size, paper: Paper): Target {
  const most = device.limits.maxTextureDimension2D
  if (max(...size) > most) throw new RangeError(`${label} is ${size[0]} by ${size[1]} pixels, and this graphics card paints ${most}`)
  const made: GPUTexture[] = []
  const make = (format: GPUTextureFormat, usage: number, sampleCount = 1) => {
    const texture = device.createTexture({ label, size: [...size], format, usage, sampleCount })
    made.push(texture)
    return texture.createView()
  }
  const { samples, behind } = paper, reads = paper.depth === "kept" || behind
  const color = paper.colors ? make(painted, images.painted) : undefined
  const many = color && samples > 1 ? make(painted, images.thrown, samples) : undefined
  const depth = paper.depth === "none" ? undefined : make(depths, reads ? images.painted : images.thrown, samples)
  const motion = paper.motion ? make(motions, images.painted, samples) : undefined
  const pass = (loadOp: GPULoadOp, last: boolean): GPURenderPassDescriptor => ({
    label,
    colorAttachments: [
      ...color ? [{
        view: many ?? color, ...many && last && { resolveTarget: color }, clearValue: [0, 0, 0, 0],
        loadOp, storeOp: many && last ? "discard" : "store"
      } satisfies GPURenderPassColorAttachment] : [],
      ...motion ? [{ view: motion, clearValue: [0, 0, 0, 0], loadOp, storeOp: "store" } satisfies GPURenderPassColorAttachment] : []
    ],
    ...depth && {
      depthStencilAttachment: loadOp === "load" ? { view: depth, depthReadOnly: true }
        : { view: depth, depthClearValue: 0, depthLoadOp: "clear", depthStoreOp: reads ? "store" : "discard" }
    }
  })
  return {
    size, view: color ?? depth!, depth, motion,
    passes: behind ? [pass("clear", false), pass("load", true)] : [pass("clear", true)],
    destroy() { for (const texture of made) texture.destroy() }
  }
}
/** How a pipeline and a bundle have to be made for a target like that. */
export const paperOf = ({ colors, depth, samples, motion }: Paper) => ({
  colors: colors ? motion ? [painted, motions] : [painted] : [], depth: depth === "none" ? undefined : depths, samples
})
