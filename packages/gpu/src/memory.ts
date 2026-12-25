import type { Bitmap, Pixels, Size } from "./types.js"

const up = (n: number, by: number) => Math.ceil(n / by) * by

/** What this renderer has asked the card for, so a test can see that it all goes back. */
export interface Tally {
  buffers: number
  textures: number
  /** Bytes written to the card. */
  sent: number
}

/** Anything this renderer made and has to give back. */
export interface Gone {
  readonly destroy: () => void
}

/** What every piece of memory needs: the card, its limits, and somewhere to put what a frame may still read. */
export interface Store {
  readonly device: GPUDevice
  readonly limits: GPUSupportedLimits
  /** How many pictures a buffer stays small before it shrinks. */
  readonly patience: number
  readonly later: (gone: Gone) => void
  readonly tally: Tally
  /** Draw one image into another, scaling it. */
  readonly scale: (to: GPUTextureView, from: GPUTextureView, format: GPUTextureFormat) => void
}

const U = () => GPUBufferUsage
export const rows = () => U().STORAGE | U().COPY_DST | U().COPY_SRC
export const indirect = () => rows() | U().INDIRECT
export const corners = () => U().VERTEX | U().COPY_DST
export const indices = () => U().INDEX | U().COPY_DST
export const settings = () => U().UNIFORM | U().COPY_DST

/**
 * One buffer that grows and shrinks with what it holds. Nothing else in this renderer makes a buffer.
 *
 * It doubles when it is full, and halves once it has stayed under a quarter for as long as the store's patience.
 */
export class Room {
  gpu: GPUBuffer | undefined
  size = 0
  /** Goes up whenever this is another buffer, so whatever named it knows to name it again. */
  version = 0
  private calm = 0

  constructor(private readonly store: Store, private readonly what: string, private readonly usage: number) {}

  /** Make room for `bytes`. True when it is another buffer now, with nothing in it. */
  fit(bytes: number): boolean {
    const need = bytes || 16
    let want = this.size
    if (need > this.size) want = Math.max(this.size * 2, up(need, 256))
    else if (need < this.size / 4) {
      if (++this.calm > this.store.patience) want = up(need * 2, 256)
    } else this.calm = 0
    if (want === this.size) return false
    const most = this.store.limits.maxBufferSize
    if (want > most) {
      throw new RangeError(`${this.what} needs ${want} bytes, and this card holds ${most} in one buffer`)
    }
    if (this.gpu) this.store.later(this.gpu)
    this.gpu = this.store.device.createBuffer({ label: this.what, size: want, usage: this.usage })
    this.store.tally.buffers++
    this.size = want
    this.calm = 0
    this.version++
    return true
  }

  write(data: ArrayBufferView, at = 0) {
    this.store.device.queue.writeBuffer(this.gpu!, at, data, 0, data.byteLength)
    this.store.tally.sent += data.byteLength
  }

  destroy() {
    this.gpu?.destroy()
    this.gpu = undefined
    this.size = 0
    this.version++
  }
}

/** Free room in a block, by where it begins and how much there is. */
export function space(most: number) {
  let free: [number, number][] = [[0, most]]
  return {
    /** Where `n` fits, or -1. */
    take(n: number) {
      const i = free.findIndex(([, room]) => room >= n)
      if (i < 0) return -1
      const at = free[i]![0]
      free[i] = [at + n, free[i]![1] - n]
      if (!free[i]![1]) free.splice(i, 1)
      return at
    },
    give(at: number, n: number) {
      if (!n) return
      free.push([at, n])
      free.sort((a, b) => a[0] - b[0])
      free = free.reduce<[number, number][]>((kept, one) => {
        const last = kept.at(-1)
        if (last && last[0] + last[1] === one[0]) last[1] += one[1]
        else kept.push([...one])
        return kept
      }, [])
    },
    get room() {
      return free.reduce((sum, [, n]) => sum + n, 0)
    }
  }
}

const isBitmap = (pixels: Pixels): pixels is Bitmap => "data" in pixels
const sizeOf = (pixels: Pixels): Size => [pixels.width, pixels.height]
const levels = (size: Size) => 1 + Math.floor(Math.log2(Math.max(size[0], size[1])))

function upload(store: Store, texture: GPUTexture, pixels: Pixels, size: Size) {
  const { queue } = store.device
  if (isBitmap(pixels)) {
    const bytes = new Uint8Array(pixels.data.buffer, pixels.data.byteOffset, pixels.data.byteLength)
    queue.writeTexture({ texture }, bytes, { bytesPerRow: size[0] * 4, rowsPerImage: size[1] }, size)
    store.tally.sent += bytes.byteLength
  } else {
    // Asset.Texture is an ImageBitmap, kept structural so the headless core needs no DOM.
    queue.copyExternalImageToTexture({ source: pixels as ImageBitmap }, { texture }, size)
    store.tally.sent += size[0] * size[1] * 4
  }
}

/** Smaller sizes of one layer, each drawn from the one before. */
function shrink(store: Store, texture: GPUTexture, format: GPUTextureFormat, layer: number) {
  for (let level = 1; level < texture.mipLevelCount; level++) {
    const view = (at: number) => texture.createView({
      dimension: "2d",
      baseMipLevel: at,
      mipLevelCount: 1,
      baseArrayLayer: layer,
      arrayLayerCount: 1
    })
    store.scale(view(level), view(level - 1), format)
  }
}

interface Held {
  readonly layer: number
  users: number
}

/**
 * The images of a list, one layer for each object the rows give. Rows that give the same object share a layer, another
 * size is scaled to `size`, and the array doubles when it is full.
 */
export class Album {
  private texture: GPUTexture | undefined
  private held = new Map<Pixels, Held>()
  private free: number[] = []
  private count = 0
  /** Goes up whenever this is another texture now. */
  version = 0

  constructor(
    private readonly store: Store,
    private readonly what: string,
    readonly size: Size,
    private readonly format: GPUTextureFormat,
    private readonly mips: boolean
  ) {}

  get view(): GPUTextureView | undefined {
    return this.texture?.createView({ dimension: "2d-array" })
  }

  private grow(want: number) {
    const most = this.store.limits.maxTextureArrayLayers
    if (want > most) {
      throw new RangeError(`${this.what} needs ${want} layers, and this card holds ${most}`)
    }
    const wide = Math.max(this.count * 2, want, 2)
    const next = this.store.device.createTexture({
      label: this.what,
      size: [this.size[0], this.size[1], Math.min(wide, most)],
      format: this.format,
      mipLevelCount: this.mips ? levels(this.size) : 1,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC |
        GPUTextureUsage.RENDER_ATTACHMENT
    })
    this.store.tally.textures++
    if (this.texture) {
      const encoder = this.store.device.createCommandEncoder()
      encoder.copyTextureToTexture(
        { texture: this.texture },
        { texture: next },
        [this.size[0], this.size[1], this.count]
      )
      this.store.device.queue.submit([encoder.finish()])
      this.store.later(this.texture)
    }
    this.count = Math.min(wide, most)
    this.texture = next
    this.version++
  }

  /** The layer that holds these pixels, made if this is the first row to give them. */
  use(pixels: Pixels): number {
    const known = this.held.get(pixels)
    if (known) {
      known.users++
      return known.layer
    }
    const layer = this.free.pop() ?? this.held.size
    if (layer >= this.count) this.grow(layer + 1)
    const own = sizeOf(pixels)
    if (own[0] === this.size[0] && own[1] === this.size[1]) {
      upload(this.store, this.texture!, pixels, [this.size[0], this.size[1], 1])
    } else {
      const staged = this.store.device.createTexture({
        size: own,
        format: this.format,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT
      })
      this.store.tally.textures++
      upload(this.store, staged, pixels, own)
      const into = this.texture!.createView({
        dimension: "2d",
        baseMipLevel: 0,
        mipLevelCount: 1,
        baseArrayLayer: layer,
        arrayLayerCount: 1
      })
      this.store.scale(into, staged.createView(), this.format)
      this.store.later(staged)
    }
    if (this.mips) shrink(this.store, this.texture!, this.format, layer)
    this.held.set(pixels, { layer, users: 1 })
    return layer
  }

  drop(pixels: Pixels) {
    const known = this.held.get(pixels)
    if (!known || --known.users) return
    this.held.delete(pixels)
    this.free.push(known.layer)
  }

  destroy() {
    this.texture?.destroy()
    this.texture = undefined
    this.held.clear()
    this.free = []
    this.count = 0
    this.version++
  }
}

/** One image the view gives on its own, remade whenever it is another object. */
export class Single {
  private texture: GPUTexture | undefined
  private shown: Pixels | undefined
  version = 0

  constructor(
    private readonly store: Store,
    private readonly what: string,
    private readonly format: GPUTextureFormat,
    private readonly mips: boolean
  ) {}

  get view(): GPUTextureView | undefined {
    return this.texture?.createView()
  }

  /** True when this is another image now. */
  show(pixels: Pixels | null): boolean {
    if (pixels === null) {
      if (!this.texture) {
        this.make([1, 1])
        this.store.device.queue.writeTexture(
          { texture: this.texture! },
          new Uint8Array([0, 0, 0, 0]),
          { bytesPerRow: 4 },
          [1, 1]
        )
        return true
      }
      return false
    }
    if (pixels === this.shown) return false
    this.shown = pixels
    const size = sizeOf(pixels)
    const same = this.texture && this.texture.width === size[0] && this.texture.height === size[1]
    if (!same) this.make(size)
    upload(this.store, this.texture!, pixels, size)
    if (this.mips) shrink(this.store, this.texture!, this.format, 0)
    return !same
  }

  private make(size: Size) {
    const most = this.store.limits.maxTextureDimension2D
    if (Math.max(size[0], size[1]) > most) {
      throw new RangeError(`${this.what} is ${size[0]} by ${size[1]}, and this card holds ${most}`)
    }
    if (this.texture) this.store.later(this.texture)
    this.texture = this.store.device.createTexture({
      label: this.what,
      size,
      format: this.format,
      mipLevelCount: this.mips ? levels(size) : 1,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT
    })
    this.store.tally.textures++
    this.version++
  }

  destroy() {
    this.texture?.destroy()
    this.texture = undefined
    this.shown = undefined
    this.version++
  }
}

/** A target an eye or a paint draws into. */
export interface Canvas {
  readonly size: Size
  readonly color: GPUTexture | undefined
  readonly colorView: GPUTextureView | undefined
  readonly depth: GPUTexture | undefined
  readonly pass: GPURenderPassDescriptor
  readonly sign: GPURenderBundleEncoderDescriptor
  readonly destroy: () => void
}

export interface CanvasOptions {
  readonly size: Size
  readonly format: GPUTextureFormat | undefined
  readonly depth: boolean
  readonly samples: number
  readonly clear: readonly [number, number, number, number]
}

/** Make the images one pass draws into. */
export function canvas(store: Store, what: string, options: CanvasOptions): Canvas {
  const { size, format, depth, samples, clear } = options
  const most = store.limits.maxTextureDimension2D
  if (Math.max(size[0], size[1]) > most) {
    throw new RangeError(`${what} is ${size[0]} by ${size[1]}, and this card draws ${most}`)
  }
  const make = (label: string, textureFormat: GPUTextureFormat, sampleCount: number, bound: boolean) => {
    const texture = store.device.createTexture({
      label,
      size,
      format: textureFormat,
      sampleCount,
      usage: GPUTextureUsage.RENDER_ATTACHMENT |
        (bound ? GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC : 0)
    })
    store.tally.textures++
    return texture
  }
  const color = format ? make(`${what} color`, format, 1, true) : undefined
  const many = format && samples > 1 ? make(`${what} edges`, format, samples, false) : undefined
  const deep = depth ? make(`${what} depth`, "depth32float", samples, true) : undefined
  const colorView = color?.createView()
  const manyView = many?.createView()
  const colors: GPURenderPassColorAttachment[] = colorView
    ? [{
      view: manyView ?? colorView,
      ...(manyView && { resolveTarget: colorView }),
      clearValue: clear,
      loadOp: "clear",
      storeOp: manyView ? "discard" : "store"
    }]
    : []
  return {
    size,
    color,
    colorView,
    depth: deep,
    pass: {
      colorAttachments: colors,
      ...(deep && {
        depthStencilAttachment: {
          view: deep.createView(),
          depthClearValue: 1,
          depthLoadOp: "clear" as const,
          depthStoreOp: "store" as const
        }
      })
    },
    sign: {
      colorFormats: format ? [format] : [],
      ...(depth && { depthStencilFormat: "depth32float" as const }),
      sampleCount: samples
    },
    destroy() {
      color?.destroy()
      many?.destroy()
      deep?.destroy()
    }
  }
}
