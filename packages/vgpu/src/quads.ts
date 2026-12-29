import * as V from "vgpu"
import { Pictures, type Renderer } from "arcadekit/browser"
import type { Box, Instance, Node, Placed } from "./nodes.js"
import type { Holder, Store } from "./resources.js"
import shader from "./shader.js"

const { changes, painter, sizeOf, stepOf } = Pictures
type Color = Pictures.Color
type Image = Pictures.Image
type Raster = Pictures.Raster
type Text = Pictures.Text

/** A shape, its place on the surface, and the keys of the groups around it. */
export interface Leaf {
  readonly node: Exclude<Node, { readonly _tag: "Group" }>
  readonly at: Placed
  readonly path: string
  readonly opacity: number
  readonly clip: Clip | undefined
}
/** Only what lies in the box is shown, and in the one around it. */
export interface Clip {
  readonly box: Box
  readonly at: Placed
  readonly outer: Clip | undefined
}
type Shape = Exclude<Leaf["node"], { readonly _tag: "Effect" | "Draw" | "Frame" }>
/** An image, or one white pixel for `null`. A text is named by all that it is made of. */
type Source = Image | string | null
interface Picture {
  /** Missing for a text without any ink. */
  readonly texture?: V.Texture
  /** Where a text is from where it is written. */
  readonly raster?: Omit<Raster, "canvas">
}
interface Sheet {
  readonly held: Holder
  readonly picture: Picture
  readonly width: number
  readonly height: number
  draw?: V.Draw
  used: boolean
}

/** How a quad is drawn, as bits. What is above them is the number of its clip. */
const adds = 1, soft = 2, disc = 4, boxed = 8, clips = 16
// One row per clip, as the shader reads it. The first stands for none.
const wide = 8
/** What covers less than this cannot be seen, and the shader cannot divide by it. */
const least = 1e-12

// One row per quad. Attribute order matches vs_main in quads.wgsl.
const floats = 16
const stride = floats * Float32Array.BYTES_PER_ELEMENT
const layout: GPUVertexBufferLayout = {
  arrayStride: stride, stepMode: "instance",
  attributes: [0, 1, 2, 3].map(shaderLocation => ({ shaderLocation, offset: shaderLocation * 16, format: "float32x4" }))
}

function upload(gpu: V.Gpu, image: Image | null, [width, height]: readonly [number, number], colorSpace: PredefinedColorSpace) {
  const texture = V.texture(gpu, {
    kind: "2d", size: [width, height], format: "rgba8unorm", usage: ["copy_dst", "texture_binding", "render_attachment"]
  })
  try {
    if (image) copy(gpu, image, texture, [width, height], colorSpace)
    else gpu.gpu.queue.writeTexture({ texture: texture.gpu }, new Uint8Array([255, 255, 255, 255]), {}, [1, 1])
    return texture
  } catch (cause) {
    texture.destroy()
    throw cause
  }
}

function copy(gpu: V.Gpu, image: Image, texture: V.Texture, size: readonly [number, number], colorSpace: PredefinedColorSpace) {
  // Asset.texture is structurally typed so the headless core has no DOM dependency.
  const source = image as ImageBitmap
  gpu.gpu.queue.copyExternalImageToTexture({ source }, { texture: texture.gpu, colorSpace, premultipliedAlpha: true }, size)
}

/**
 * One growing instance buffer for the entire mount. Adjacent rows with the same image share a draw. The textures are in
 * the store, so canvases that draw one image upload it once.
 */
export function quads(
  gpu: V.Gpu, resources: Store, typefaces: Pictures.Typefaces, filter: "nearest" | "linear",
  colorSpace: PredefinedColorSpace, smooth: boolean
) {
  const sheets = new Map<Source, Sheet>()
  const row: Instance = { x: 0, y: 0, width: 1, height: 1, tint: 0xffffff, alpha: 1, rotation: 0 }
  const { ink, write: letter } = painter(colorSpace)
  let data = new Float32Array(0)
  let buffer: V.Buffer | undefined
  let cuts = new Float32Array(wide)
  let cutting: V.Buffer | undefined, cuttable = 0
  const cut = new Map<Clip | undefined, number>()
  let viewport: Renderer.Size
  let ratio = 1
  let source: Source = null
  let sheet: Sheet | undefined
  let count = 0
  let first = 0

  function begin(size: Renderer.Size, pixels: number, leaves: readonly Leaf[]) {
    let required = 0
    for (const { node } of leaves) {
      if (node._tag === "Effect" || node._tag === "Draw" || node._tag === "Frame") continue
      required += node._tag === "Batch" ? node.count : 1
    }
    const max = Math.floor(gpu.device.limits.maxBufferSize / stride)
    if (required > max) throw new RangeError("Quad batch exceeds WebGPU buffer limit")
    if (required * floats > data.length) {
      const capacity = Math.min(max, Math.max(required, 64, 2 * data.length / floats))
      data = new Float32Array(capacity * floats)
      for (const sheet of sheets.values()) {
        sheet.draw?.dispose()
        delete sheet.draw
      }
      buffer?.destroy()
      buffer = gpu.device.createBuffer({ size: data.byteLength, usage: ["copy_dst", "vertex"] })
    }
    cut.clear()
    cut.set(undefined, 0)
    for (const { clip } of leaves) trim(clip)
    if (!cutting || cuttable < cuts.length) {
      for (const sheet of sheets.values()) {
        sheet.draw?.dispose()
        delete sheet.draw
      }
      cutting?.destroy()
      cutting = gpu.device.createBuffer({ size: cuts.byteLength, usage: ["copy_dst", "storage"] })
      cuttable = cuts.length
    }
    cutting.write(cuts)
    viewport = size
    ratio = pixels
    first = count = 0
    sheet = undefined
    for (const sheet of sheets.values()) sheet.used = false
  }

  /** Give the number of a clip, whose row is there from then on. */
  function trim(clip: Clip | undefined): number {
    const known = cut.get(clip)
    if (known !== undefined) return known
    const { box: { x, y, width, height }, at, outer } = clip!, around = trim(outer), index = cut.size
    cut.set(clip, index)
    if ((index + 1) * wide > cuts.length) {
      const more = new Float32Array(cuts.length * 2)
      more.set(cuts)
      cuts = more
    }
    const [a, b, , c, d] = at.matrix, middle = x + width / 2, center = y + height / 2
    // The way back from the surface, which one without any size does not have.
    const across = (a * d - b * c) * width / 2, down = (a * d - b * c) * height / 2, shut = !(Math.abs(across * height) > least)
    cuts.set([
      at.x + a * middle + c * center, at.y + b * middle + d * center,
      ...shut ? [0, 0, 0, 0] : [d / across, -c / across, -b / down, a / down], around, shut ? 1 : 0
    ], index * wide)
    return index
  }

  /** Give where its row begins, or nothing when it has no size. */
  function write({ at: { matrix: [a, b, , d, e, , left, top] }, opacity, clip }: Leaf, x: number, y: number, width: number, height: number,
    color: Color, alpha = 1, rotation = 0, kind = 0, frame?: readonly [number, number, number, number]) {
    const half = width / 2, high = height / 2
    if (!(Math.abs((a * e - b * d) * half * high) > least)) return undefined
    const i = count++ * floats
    const { rgb, alpha: own } = typeof color === "string" ? ink(color) : { rgb: color, alpha: 1 }
    const c = Math.cos(rotation), s = Math.sin(rotation), middle = x + half, center = y + high
    data[i] = left + a * middle + d * center
    data[i + 1] = top + b * middle + e * center
    data[i + 2] = half * (a * c + d * s)
    data[i + 3] = half * (b * c + e * s)
    data[i + 4] = frame ? frame[0] / sheet!.width : 0
    data[i + 5] = frame ? frame[1] / sheet!.height : 0
    data[i + 6] = frame ? frame[2] / sheet!.width : 1
    data[i + 7] = frame ? frame[3] / sheet!.height : 1
    data[i + 8] = ((rgb >>> 16) & 255) / 255
    data[i + 9] = ((rgb >>> 8) & 255) / 255
    data[i + 10] = (rgb & 255) / 255
    data[i + 11] = opacity * alpha * own
    const down = data[i + 12] = high * (d * c - a * s), rise = data[i + 13] = high * (e * c - b * s)
    // How much wider than high it is made. Its corners and its line go with that.
    data[i + 14] = Math.hypot(data[i + 2]!, data[i + 3]!) / Math.hypot(down, rise) * Math.abs(high / half)
    data[i + 15] = kind | (smooth ? soft : 0) | cut.get(clip)! * clips
    return i
  }

  function flush(pass: V.FramePass) {
    if (count === first) return
    const { picture, used, draw } = sheet!
    const program = draw ?? (sheet!.draw = V.draw(gpu, {
      shader, vertices: 6, blend: "premultiplied",
      geometry: { vertexBuffers: [buffer!.gpu], vertexBufferLayouts: [layout] },
      set: { image: picture.texture, filtering: sampling(picture), clips: cutting! }
    }))
    if (!used) program.set({ screen: [...viewport, ratio] })
    sheet!.used = true
    pass.draw(program, { firstInstance: first, instances: count - first })
    first = count
  }
  /** A text is made larger than it is seen, so it is always smoothed. */
  function sampling({ raster }: Picture) {
    const how = raster ? "linear" : filter
    return V.sampler(gpu, { minFilter: how, magFilter: how })
  }

  function open(key: Source, make: () => Picture, [width, height]: readonly [number, number], shared: boolean): Sheet {
    const held = resources.holder()
    // What can change is uploaded for each canvas that draws it, at the size it has then.
    const picture = held.take(shared ? key : {}, { make, release: ({ texture }: Picture) => { texture?.destroy() } })
    const sheet = { held, picture, width, height, used: false }
    sheets.set(key, sheet)
    return sheet
  }
  function select(pass: V.FramePass, next: Image | null) {
    if (sheet && source === next) return
    flush(pass)
    source = next
    let known = sheets.get(next)
    const live = next !== null && changes(next)
    if (known && (!live || known.used)) {
      sheet = known
      return
    }
    const size = next ? sizeOf(next) : [1, 1] as const
    if (known && live) {
      if (known.width === size[0] && known.height === size[1]) copy(gpu, next, known.picture.texture!, size, colorSpace)
      else {
        release(next, known)
        known = undefined
      }
    }
    sheet = known ?? open(next, () => ({ texture: upload(gpu, next, size, colorSpace) }), size, !live)
  }
  /** Give the picture of a text, for the size it is seen at. */
  function written(pass: V.FramePass, { value, font, fill }: Text, scale: number) {
    const step = stepOf(scale), color = typeof fill === "string" ? fill : `#${(fill & 0xffffff).toString(16).padStart(6, "0")}`
    const key = `${typefaces.state}\0${ratio * step}\0${ratio}\0${font}\0${color}\0${value}`
    if (!sheet || source !== key) {
      flush(pass)
      source = key
      sheet = sheets.get(key) ?? open(key, () => {
        // A canvas keeps the color it had when it cannot read the next one, so read it first.
        ink(color)
        const made = letter({ value, font, fill: color }, step, ratio, gpu.device.limits.maxTextureDimension2D)
        if (!made) return {}
        const { canvas, ...raster } = made
        return { texture: upload(gpu, canvas, [canvas.width, canvas.height], colorSpace), raster }
      }, [1, 1], true)
    }
    sheet.used ||= !sheet.picture.texture
    return sheet.picture.raster
  }

  function push(pass: V.FramePass, node: Shape, leaf: Leaf) {
    switch (node._tag) {
      case "Rect": {
        const { x, y, width, height, fill, alpha = 1, rotation, radius = 0, stroke } = node.props
        select(pass, null)
        if (!(radius > 0 || stroke && stroke.width > 0)) {
          write(leaf, x, y, width, height, fill, alpha, rotation)
          break
        }
        const half = Math.min(width, height) / 2
        // It has no picture, so what would be the part of that is how it looks.
        const i = write(leaf, x, y, width, height, fill, alpha, rotation, boxed)
        if (i === undefined) break
        const { rgb, alpha: own } = typeof stroke?.color === "string" ? ink(stroke.color) : { rgb: stroke?.color ?? 0, alpha: 1 }
        const unit = Math.hypot(data[i + 12]!, data[i + 13]!) / Math.abs(height / 2)
        data[i + 4] = unit * Math.min(half, Math.max(0, radius))
        data[i + 5] = unit * Math.min(half, Math.max(0, stroke?.width ?? 0))
        data[i + 6] = rgb
        data[i + 7] = leaf.opacity * alpha * own
        break
      }
      case "Circle": {
        const { x, y, radius, fill, alpha } = node.props
        select(pass, null)
        write(leaf, x - radius, y - radius, 2 * radius, 2 * radius, fill, alpha, 0, disc)
        break
      }
      case "Sprite": {
        const { x, y, width, height, frame, tint = 0xffffff, alpha, rotation } = node.props
        select(pass, node.image)
        write(leaf, x, y, width ?? frame?.[2] ?? sheet!.width, height ?? frame?.[3] ?? sheet!.height,
          tint, alpha, rotation, 0, frame)
        break
      }
      case "Text": {
        const { x, y, alpha } = node.props, [a, b, , c, d] = leaf.at.matrix
        const raster = written(pass, node.props, Math.max(Math.hypot(a, b), Math.hypot(c, d)))
        // Its picture has the color.
        if (raster) write(leaf, x + raster.x, y + raster.y, raster.width, raster.height, 0xffffff, alpha)
        break
      }
      case "Batch":
        if (!node.count) break
        select(pass, node.image)
        for (let i = 0; i < node.count; i++) {
          row.x = row.y = row.rotation = 0
          row.width = sheet!.width
          row.height = sheet!.height
          row.tint = 0xffffff
          row.alpha = 1
          node.write(row, i)
          write(leaf, row.x, row.y, row.width, row.height, row.tint, row.alpha, row.rotation, node.blend === "add" ? adds : 0)
        }
        break
      default: {
        const never: never = node
        throw new TypeError(`Unknown shape ${JSON.stringify(never)}`)
      }
    }
  }

  function release(key: Source, sheet: Sheet) {
    sheets.delete(key)
    sheet.draw?.dispose()
    sheet.held.drop()
  }
  return {
    begin, push, flush,
    end() {
      if (count) buffer!.write(data.subarray(0, count * floats))
      for (const [key, sheet] of sheets) if (!sheet.used) release(key, sheet)
    },
    destroy() {
      for (const [key, sheet] of sheets) release(key, sheet)
      buffer?.destroy()
      cutting?.destroy()
    }
  }
}
