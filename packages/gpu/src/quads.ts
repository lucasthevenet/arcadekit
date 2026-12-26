import { Pictures } from "arcadekit/browser"
import type { Size } from "./types.js"
import { corner, type Flat, type Placed } from "./flat.js"
import { imageOf, premultiplied, Room, type Store, usage } from "./memory.js"

const { changes, here, painter, sizeOf, stepOf } = Pictures
type Image = Pictures.Image

/** What a square is, as bits. Without any it is a plain one. */
const picture = 1, disc = 2, adds = 4

// Everything is premultiplied, so a clear pixel does not darken the one beside it. A plain square and a disc cover a pixel as
// much as they lie in it. Pictures end at the pixel, so that tiles have no gaps between them.
const code = `struct Screen { size: vec2f, ratio: f32 }
@group(0) @binding(0) var<uniform> screen: Screen;
@group(0) @binding(1) var image: texture_2d<f32>;
@group(0) @binding(2) var reads: sampler;
struct Corner {
  @builtin(position) clip: vec4f, @location(0) at: vec2f, @location(1) texel: vec2f, @location(2) tint: vec4f,
  @location(3) @interpolate(flat) reach: vec2f, @location(4) @interpolate(flat) kind: u32
}
@vertex fn corner(
  @builtin(vertex_index) i: u32, @location(0) middle: vec2f, @location(1) reach: vec2f, @location(2) turn: vec2f,
  @location(3) region: vec4f, @location(4) tint: vec4f, @location(5) kind: u32
) -> Corner {
  let side = vec2f(f32(i & 1u), f32(i >> 1u)) * 2. - 1.;
  let at = side * (reach + select(.5 / screen.ratio, 0., (kind & ${picture}u) != 0u));
  let p = (middle + vec2f(at.x * turn.x - at.y * turn.y, at.x * turn.y + at.y * turn.x)) / screen.size * 2. - 1.;
  return Corner(
    vec4f(p.x, -p.y, 0., 1.), at * screen.ratio, region.xy + (side * .5 + .5) * region.zw, vec4f(tint.rgb * tint.a, tint.a),
    reach * screen.ratio, kind
  );
}
@fragment fn color(v: Corner) -> @location(0) vec4f {
  var color = v.tint;
  if ((v.kind & ${picture}u) != 0u) {
    color *= textureSampleLevel(image, reads, v.texel / vec2f(textureDimensions(image)), 0.);
  } else if ((v.kind & ${disc}u) != 0u) {
    let r = v.reach.x;
    color *= saturate(.5 + r - length(v.at)) * min(1., 4. * r * r);
  } else {
    let covers = max(min(v.at + .5, v.reach) - max(v.at - .5, -v.reach), vec2f(0.));
    color *= covers.x * covers.y;
  }
  return select(color, vec4f(color.rgb, 0.), (v.kind & ${adds}u) != 0u);
}`

/** One row for each square, as `corner` reads it. */
const wide = 12
const rows: GPUVertexBufferLayout = {
  arrayStride: wide * 4, stepMode: "instance",
  attributes: ([[0, "float32x2"], [2, "float32x2"], [4, "float32x2"], [6, "float32x4"], [10, "unorm8x4"], [11, "uint32"]] as const)
    .map(([at, format], shaderLocation) => ({ shaderLocation, offset: at * 4, format }))
}

/** A picture on the card. A text without any ink has no texture. */
interface Print {
  readonly texture?: GPUTexture
  /** Where a text is from where it is written, and how large. */
  readonly box?: Omit<Pictures.Raster, "canvas">
}
const nothing: Print = {}

/** What a device needs to draw shapes, and the pictures that its canvases share. */
export class Squares {
  private readonly shared = new Map<unknown, { readonly print: Print; users: number }>()
  private constructor(readonly layout: GPUBindGroupLayout, readonly pipeline: GPURenderPipeline) {}

  static async on(store: Store, format: GPUTextureFormat) {
    const { device } = store, label = "shapes"
    const layout = device.createBindGroupLayout({
      label, entries: [{ binding: 0, visibility: 3, buffer: {} }, { binding: 1, visibility: 2, texture: {} }, { binding: 2, visibility: 2, sampler: {} }]
    })
    const module = device.createShaderModule({ label, code })
    const pipeline = await device.createRenderPipelineAsync({
      label, layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }), primitive: { topology: "triangle-strip" },
      vertex: { module, entryPoint: "corner", buffers: [rows] },
      fragment: { module, entryPoint: "color", targets: [{ format, blend: premultiplied }] }
    })
    return new Squares(layout, pipeline)
  }
  take(key: unknown, make: () => Print) {
    let one = this.shared.get(key)
    if (!one) this.shared.set(key, one = { print: make(), users: 0 })
    one.users++
    return one.print
  }
  /** Returns whether nobody has it any more. */
  drop(key: unknown) {
    const one = this.shared.get(key)!
    if (--one.users) return false
    return this.shared.delete(key)
  }
}

const textureFor = (store: Store, what: string, size: Size) => imageOf(store, what, size, 1, { numbers: true, pixels: true })
function upload(store: Store, texture: GPUTexture, image: Image) {
  // A texture of the assets is the `ImageBitmap` of the browser.
  store.device.queue.copyExternalImageToTexture({ source: image as ImageBitmap }, { texture, premultipliedAlpha: true }, [texture.width, texture.height])
}

/** A picture as one canvas draws it. */
interface Sheet {
  readonly print: Print
  /** Missing for one that can change, which every canvas has for itself. */
  readonly shared: boolean
  readonly group: GPUBindGroup | undefined
  used: boolean
}
/** Squares behind each other that are drawn at once. Plain ones go along with any picture. */
interface Run { group: GPUBindGroup | undefined; readonly first: number }
interface Drawn { floats: Float32Array; words: Uint32Array; count: number; runs: Run[] }
const empty = (): Drawn => {
  const floats = new Float32Array(16 * wide)
  return { floats, words: new Uint32Array(floats.buffer), count: 0, runs: [] }
}

/** The shapes of one canvas. */
export class Plane {
  private readonly sheets = new Map<Image | string, Sheet>()
  private readonly room: Room
  private readonly screen: GPUBuffer
  /** What plain squares are drawn with that no picture is near. */
  private readonly blank: GPUTexture
  private readonly plain: GPUBindGroup
  private readonly tools = painter("srgb")
  private readonly scratch = { x: 0, y: 0, width: 1, height: 1, rotation: 0, tint: 0xffffff, alpha: 1 }
  private extent = ""
  private ratio = 1
  private next = empty()
  /** What the card has. */
  private shown = empty()
  private live = false

  constructor(private readonly store: Store, private readonly squares: Squares, private readonly pixels: boolean, private readonly typefaces: Pictures.Typefaces) {
    const { device } = store
    this.room = new Room(store, "The shapes of a canvas", usage.corners)
    this.screen = device.createBuffer({ label: "shapes", size: 16, usage: usage.settings })
    this.blank = textureFor(store, "shapes", [1, 1])
    this.plain = this.bind(this.blank, "hard")
  }
  private bind(texture: GPUTexture, how: "hard" | "soft") {
    const { store, squares, screen } = this
    return store.device.createBindGroup({
      layout: squares.layout,
      entries: [{ binding: 0, resource: { buffer: screen } }, { binding: 1, resource: texture.createView() }, { binding: 2, resource: store.sampler(how) }]
    })
  }

  get any() { return this.shown.count > 0 }

  /**
   * Take what the nodes draw, on a surface of this logical size. Returns whether it looks different now. `ratio` is what
   * the size in pixels was rounded from, so that a surface that is dragged larger keeps its texts.
   */
  prepare(shapes: readonly Flat[], size: Size, [width]: Size, ratio: number) {
    const { sheets, store } = this, extent = `${size} ${width}`, other = extent !== this.extent
    this.ratio = ratio
    this.live = false
    this.next.count = 0
    this.next.runs = []
    for (const sheet of sheets.values()) sheet.used = false
    this.visit(shapes, corner, 1)
    for (const [key, sheet] of sheets) if (!sheet.used) this.release(key, sheet)
    if (other) {
      this.extent = extent
      store.device.queue.writeBuffer(this.screen, 0, new Float32Array([...size, width / size[0], 0]))
    }
    const { next, shown } = this
    if (same(next, shown)) return this.live || other && next.count > 0
    this.shown = next
    this.next = shown
    this.room.fit(next.count * wide * 4)
    this.room.write(next.words, 0, next.count * wide)
    return true
  }
  draw(pass: GPURenderPassEncoder) {
    const { squares, room, plain, shown: { runs, count } } = this
    pass.setPipeline(squares.pipeline)
    pass.setVertexBuffer(0, room.buffer)
    for (const [i, { group, first }] of runs.entries()) {
      pass.setBindGroup(0, group ?? plain)
      pass.draw(4, (runs[i + 1]?.first ?? count) - first, 0, first)
    }
  }
  rest() { if (this.room.rest()) this.room.write(this.shown.words, 0, this.shown.count * wide) }
  destroy() {
    for (const [key, sheet] of this.sheets) this.release(key, sheet)
    this.room.destroy()
    this.blank.destroy()
    this.screen.destroy()
  }

  private visit(shapes: readonly Flat[], at: Placed, opacity: number) {
    for (const shape of shapes) {
      switch (shape._tag) {
        case "Group": {
          const { at: own } = shape, c = Math.cos(at.angle) * at.scale, s = Math.sin(at.angle) * at.scale
          const inner = { x: at.x + c * own.x - s * own.y, y: at.y + s * own.x + c * own.y, angle: at.angle + own.angle, scale: at.scale * own.scale }
          this.visit(shape.shapes, inner, opacity * shape.opacity)
          break
        }
        case "Rect": {
          const { x, y, width, height, fill } = shape.props
          const { rgb, alpha } = this.ink(fill)
          this.push(undefined, 0, at, x, y, width, height, rgb, alpha * opacity)
          break
        }
        case "Circle": {
          const { x, y, radius: r, fill } = shape.props, { rgb, alpha } = this.ink(fill)
          if (r > 0) this.push(undefined, disc, at, x - r, y - r, 2 * r, 2 * r, rgb, alpha * opacity)
          break
        }
        case "Text": {
          const { x, y } = shape.props, sheet = this.written(shape.props, at.scale), { box } = sheet.print
          if (box) this.push(sheet, picture, at, x + box.x, y + box.y, box.width, box.height, white, opacity)
          break
        }
        case "Picture": {
          const { x, y, width, height, image, region } = shape.props, sheet = this.sheetOf(image)
          if (sheet) this.push(sheet, picture, at, x, y, width, height, white, opacity, 0, region)
          break
        }
        case "Quads": {
          const { image, blend, count, write } = shape.props, sheet = image && count > 0 ? this.sheetOf(image) : undefined
          if (image && !sheet) break
          const kind = (sheet ? picture : 0) | (blend === "add" ? adds : 0), { scratch } = this
          for (let i = 0; i < count; i++) {
            write(scratch, i)
            this.push(sheet, kind, at, scratch.x, scratch.y, scratch.width, scratch.height, scratch.tint, opacity * scratch.alpha, scratch.rotation)
          }
          break
        }
        default: {
          const never: never = shape
          throw new TypeError(`Unknown shape ${JSON.stringify(never)}`)
        }
      }
    }
  }

  /** A width below zero reaches to the left, and does not mirror a picture. */
  private push(
    sheet: Sheet | undefined, kind: number, { x: left, y: top, angle, scale }: Placed, x: number, y: number, width: number, height: number,
    rgb: number, alpha: number, rotation = 0, region?: readonly [number, number, number, number]
  ) {
    if (!(alpha > 0 && width && height)) return
    const { next } = this, i = next.count++ * wide
    if (i + wide > next.floats.length) {
      const { floats } = next
      next.floats = new Float32Array(floats.length * 2)
      next.floats.set(floats)
      next.words = new Uint32Array(next.floats.buffer)
    }
    const { floats, words, runs } = next, run = runs.at(-1)
    if (!run || sheet && run.group && run.group !== sheet.group) runs.push({ group: sheet?.group, first: next.count - 1 })
    else if (sheet) run.group = sheet.group
    const c = Math.cos(angle) * scale, s = Math.sin(angle) * scale, middle = x + width / 2, center = y + height / 2
    floats[i] = left + c * middle - s * center
    floats[i + 1] = top + s * middle + c * center
    floats[i + 2] = Math.abs(scale * width) / 2
    floats[i + 3] = Math.abs(scale * height) / 2
    floats[i + 4] = Math.cos(angle + rotation)
    floats[i + 5] = Math.sin(angle + rotation)
    const texture = sheet?.print.texture
    floats[i + 6] = region?.[0] ?? 0
    floats[i + 7] = region?.[1] ?? 0
    floats[i + 8] = region?.[2] ?? texture?.width ?? 0
    floats[i + 9] = region?.[3] ?? texture?.height ?? 0
    words[i + 10] = rgb >>> 16 & 255 | rgb & 0xff00 | (rgb & 255) << 16 | Math.round(Math.min(1, alpha) * 255) << 24
    words[i + 11] = kind
  }

  private ink(fill: number | string) { return typeof fill === "string" ? this.tools.ink(fill) : { rgb: fill, alpha: 1 } }

  private keep(key: Image | string, print: Print, shared: boolean, how: "hard" | "soft") {
    const sheet: Sheet = { print, shared, group: print.texture && this.bind(print.texture, how), used: true }
    this.sheets.set(key, sheet)
    return sheet
  }
  private release(key: Image | string, { print: { texture }, shared }: Sheet) {
    this.sheets.delete(key)
    if ((!shared || this.squares.drop(key)) && texture) this.store.later(texture)
  }

  /** Nothing for a picture that is still loading or has no pixels. */
  private sheetOf(image: CanvasImageSource): Sheet | undefined {
    if (!here(image)) return undefined
    const { store, squares, sheets } = this, known = sheets.get(image), live = changes(image)
    if (known && (!live || known.used)) {
      known.used = true
      return known
    }
    const size = sizeOf(image)
    if (!(size[0] > 0 && size[1] > 0)) return undefined
    const make = (): Print => {
      const texture = textureFor(store, "An image", size)
      upload(store, texture, image)
      return { texture }
    }
    const how = this.pixels ? "hard" : "soft"
    if (!live) return this.keep(image, squares.take(image, make), true, how)
    this.live = true
    const texture = known?.print.texture
    if (known && texture?.width === size[0] && texture.height === size[1]) {
      upload(store, texture, image)
      known.used = true
      return known
    }
    if (known) this.release(image, known)
    return this.keep(image, make(), false, how)
  }

  /** The picture of a text, for the size it is seen at. */
  private written({ value, font, fill }: Pictures.Text, scale: number): Sheet {
    const { store, squares, sheets, tools, ratio } = this, step = stepOf(scale)
    const css = typeof fill === "string" ? fill : `#${(fill & 0xffffff).toString(16).padStart(6, "0")}`
    const key = [this.typefaces.state, step, ratio, font, css, value].join("\0"), known = sheets.get(key)
    if (known) {
      known.used = true
      return known
    }
    // It is made larger than it is seen, so it is always soft.
    return this.keep(key, squares.take(key, () => {
      // A canvas keeps the color it had when it cannot read the next one, so read it first.
      tools.ink(css)
      const made = tools.write({ value, font, fill: css }, step, ratio, store.device.limits.maxTextureDimension2D)
      if (!made) return nothing
      const { canvas, ...box } = made, texture = textureFor(store, "A text", [canvas.width, canvas.height])
      upload(store, texture, canvas)
      return { texture, box }
    }), true, "soft")
  }
}
const white = 0xffffff

function same(a: Drawn, b: Drawn) {
  if (a.count !== b.count || a.runs.length !== b.runs.length) return false
  if (!a.runs.every(({ group, first }, i) => group === b.runs[i]!.group && first === b.runs[i]!.first)) return false
  for (let i = 0; i < a.count * wide; i++) if (a.words[i] !== b.words[i]) return false
  return true
}
