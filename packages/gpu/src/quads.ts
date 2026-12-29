import { Pictures } from "arcadekit/browser"
import type { Size } from "./types.js"
import { corner, type Flat, type Placed } from "./flat.js"
import { imageOf, premultiplied, Room, type Store, usage } from "./memory.js"

const { changes, here, painter, sizeOf, stepOf } = Pictures
type Image = Pictures.Image

/** What a square is, as bits. Without any it is a plain one. What is above them is the number of its clip. */
const picture = 1, disc = 2, adds = 4, boxed = 8, clips = 16

// Everything is premultiplied, so a clear pixel does not darken the one beside it. A plain square and a disc cover a pixel as
// much as they lie in it. Pictures end at the pixel, so that tiles have no gaps between them.
// A square can lean over, so it is known by the way from its middle to its right side and to its lower one. `at` counts in
// those, from -1 to 1. `slope` is how fast it changes from pixel to pixel: across in `xy`, and down in `zw`.
const code = `struct Screen { size: vec2f, ratio: f32 }
struct Clip { middle: vec2f, across: vec2f, down: vec2f, outer: u32 }
@group(0) @binding(0) var<uniform> screen: Screen;
@group(0) @binding(1) var image: texture_2d<f32>;
@group(0) @binding(2) var reads: sampler;
@group(1) @binding(0) var<storage, read> clips: array<Clip>;
struct Corner {
  @builtin(position) clip: vec4f, @location(0) at: vec2f, @location(1) texel: vec2f, @location(2) tint: vec4f,
  @location(3) @interpolate(flat) slope: vec4f, @location(4) @interpolate(flat) kind: u32, @location(5) place: vec2f,
  @location(6) @interpolate(flat) look: vec4f, @location(7) @interpolate(flat) half: vec2f
}
@vertex fn corner(
  @builtin(vertex_index) i: u32, @location(0) middle: vec2f, @location(1) across: vec2f, @location(2) down: vec2f,
  @location(3) region: vec4f, @location(4) tint: vec4f, @location(5) kind: u32, @location(6) stretch: f32
) -> Corner {
  let side = vec2f(f32(i & 1u), f32(i >> 1u)) * 2. - 1.;
  let slope = vec4f(down.y, -down.x, -across.y, across.x) / (across.x * down.y - across.y * down.x) / screen.ratio;
  let at = side * (1. + select(.5, 0., (kind & ${picture}u) != 0u) / reaches(slope));
  let place = middle + at.x * across + at.y * down;
  let p = place / screen.size * 2. - 1.;
  return Corner(
    vec4f(p.x, -p.y, 0., 1.), at, region.xy + (side * .5 + .5) * region.zw, vec4f(tint.rgb * tint.a, tint.a),
    slope, kind, place, region, vec2f(length(across) / stretch, length(down))
  );
}
// How many pixels the sides are away from the middle, straight on.
fn reaches(slope: vec4f) -> vec2f { return 1. / vec2f(length(slope.xy), length(slope.zw)); }
// How much of a pixel lies in a box. \`at\` is from the middle of it, and all of it is in pixels.
fn covers(at: vec2f, reach: vec2f) -> f32 {
  let covered = max(min(at + .5, reach) - max(at - .5, -reach), vec2f(0.));
  return covered.x * covered.y;
}
@fragment fn color(v: Corner) -> @location(0) vec4f {
  var color = v.tint;
  if ((v.kind & ${picture}u) != 0u) {
    color *= textureSampleLevel(image, reads, v.texel / vec2f(textureDimensions(image)), 0.);
  } else if ((v.kind & ${disc}u) != 0u) {
    let away = length(v.at);
    let out = v.at / max(away, 1e-6);
    let near = length(out.x * v.slope.xy + out.y * v.slope.zw);
    let thin = min(vec2f(1.), 2. * reaches(v.slope));
    // In the middle there is no way out, and it is as far from the edge as it gets.
    color *= select(1., saturate(.5 + (1. - away) / near), away > 1e-6) * thin.x * thin.y;
  } else if ((v.kind & ${boxed}u) != 0u) {
    // It has no picture, so what would be the part of that is how round it is, how wide its line, and the color of that.
    // All of that is measured as if the box had not been made wider than high, and then in pixels on the way out.
    let round = v.look.x;
    let away = abs(v.at) * v.half - v.half + round;
    let bend = length(max(away, vec2f(0.)));
    let deep = round - bend - min(max(away.x, away.y), 0.);
    let way = select(select(vec2f(0., 1.), vec2f(1., 0.), away.x > away.y), away / max(bend, 1e-6), min(away.x, away.y) > 0.);
    let out = way * sign(v.at) * v.half;
    let near = max(length(out.x * v.slope.xy + out.y * v.slope.zw), 1e-6);
    let reach = reaches(v.slope);
    let all = select(covers(v.at * reach, reach), saturate(.5 + deep / near), round > 0.);
    let fill = min(all, select(1., saturate(.5 + (deep - v.look.y) / near), v.look.y > 0.));
    let line = vec3f((vec3u(u32(v.look.z)) >> vec3u(16u, 8u, 0u)) & vec3u(255u)) / 255.;
    color = color * fill + vec4f(line * v.look.w, v.look.w) * (all - fill);
  } else {
    let reach = reaches(v.slope);
    color *= covers(v.at * reach, reach);
  }
  for (var i = v.kind / ${clips}u; i != 0u;) {
    let clip = clips[i];
    let away = v.place - clip.middle;
    let reach = reaches(vec4f(clip.across, clip.down)) * screen.ratio;
    color *= covers(vec2f(dot(away, clip.across), dot(away, clip.down)) * reach, reach);
    i = clip.outer;
  }
  return select(color, vec4f(color.rgb, 0.), (v.kind & ${adds}u) != 0u);
}`

/** How many numbers the row of a clip has. */
const trim = 8
/** One row for each square, as `corner` reads it. */
const wide = 13
const rows: GPUVertexBufferLayout = {
  arrayStride: wide * 4, stepMode: "instance",
  attributes: ([[0, "float32x2"], [2, "float32x2"], [4, "float32x2"], [6, "float32x4"], [10, "unorm8x4"], [11, "uint32"], [12, "float32"]] as const)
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
  private constructor(readonly layout: GPUBindGroupLayout, readonly clips: GPUBindGroupLayout, readonly pipeline: GPURenderPipeline) {}

  static async on(store: Store, format: GPUTextureFormat) {
    const { device } = store, label = "shapes"
    const layout = device.createBindGroupLayout({
      label, entries: [{ binding: 0, visibility: 3, buffer: {} }, { binding: 1, visibility: 2, texture: {} }, { binding: 2, visibility: 2, sampler: {} }]
    })
    const clips = device.createBindGroupLayout({ label, entries: [{ binding: 0, visibility: 2, buffer: { type: "read-only-storage" } }] })
    const module = device.createShaderModule({ label, code })
    const pipeline = await device.createRenderPipelineAsync({
      label, layout: device.createPipelineLayout({ bindGroupLayouts: [layout, clips] }), primitive: { topology: "triangle-strip" },
      vertex: { module, entryPoint: "corner", buffers: [rows] },
      fragment: { module, entryPoint: "color", targets: [{ format, blend: premultiplied }] }
    })
    return new Squares(layout, clips, pipeline)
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
interface Drawn { readonly squares: Rows; readonly clips: Rows; runs: Run[] }
const empty = (): Drawn => ({ squares: new Rows(wide), clips: new Rows(trim), runs: [] })

/** Rows of so many numbers each, which can be read both as numbers and as what they are made of. */
class Rows {
  count = 0
  floats: Float32Array
  words: Uint32Array
  constructor(private readonly each: number) {
    this.floats = new Float32Array(16 * each)
    this.words = new Uint32Array(this.floats.buffer)
  }
  get size() { return this.count * this.each }
  /** Returns where the next row starts. */
  add() {
    const at = this.size
    if (at + this.each > this.floats.length) {
      const { floats } = this
      this.floats = new Float32Array(floats.length * 2)
      this.floats.set(floats)
      this.words = new Uint32Array(this.floats.buffer)
    }
    this.count++
    return at
  }
  same(other: Rows) {
    if (this.count !== other.count) return false
    for (let i = 0; i < this.size; i++) if (this.words[i] !== other.words[i]) return false
    return true
  }
}

/** The shapes of one canvas. */
export class Plane {
  private readonly sheets = new Map<Image | string, Sheet>()
  private readonly room: Room
  private readonly trims: Room
  private trimmed: { readonly buffer: GPUBuffer; readonly group: GPUBindGroup } | undefined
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
    this.trims = new Room(store, "The clips of a canvas", usage.rows)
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

  get any() { return this.shown.squares.count > 0 }

  /**
   * Take what the nodes draw, on a surface of this logical size. Returns whether it looks different now. `ratio` is what
   * the size in pixels was rounded from, so that a surface that is dragged larger keeps its texts.
   */
  prepare(shapes: readonly Flat[], size: Size, [width]: Size, ratio: number) {
    const { sheets, store } = this, extent = `${size} ${width}`, other = extent !== this.extent
    this.ratio = ratio
    this.live = false
    this.next.squares.count = this.next.clips.count = 0
    this.next.runs = []
    // The first one stands for none.
    this.next.clips.add()
    for (const sheet of sheets.values()) sheet.used = false
    this.visit(shapes, corner, 1, 0)
    for (const [key, sheet] of sheets) if (!sheet.used) this.release(key, sheet)
    if (other) {
      this.extent = extent
      store.device.queue.writeBuffer(this.screen, 0, new Float32Array([...size, width / size[0], 0]))
    }
    const { next, shown } = this
    if (same(next, shown)) return this.live || other && this.any
    this.shown = next
    this.next = shown
    for (const [room, { size, words }] of [[this.room, next.squares], [this.trims, next.clips]] as const) {
      room.fit(size * 4)
      room.write(words, 0, size)
    }
    return true
  }
  draw(pass: GPURenderPassEncoder) {
    const { squares, room, plain, trims: { buffer }, store, shown: { runs, squares: { count } } } = this
    if (this.trimmed?.buffer !== buffer) {
      this.trimmed = { buffer, group: store.device.createBindGroup({ layout: squares.clips, entries: [{ binding: 0, resource: { buffer } }] }) }
    }
    pass.setPipeline(squares.pipeline)
    pass.setVertexBuffer(0, room.buffer)
    pass.setBindGroup(1, this.trimmed.group)
    for (const [i, { group, first }] of runs.entries()) {
      pass.setBindGroup(0, group ?? plain)
      pass.draw(4, (runs[i + 1]?.first ?? count) - first, 0, first)
    }
  }
  rest() {
    const { room, trims, shown: { squares, clips } } = this
    if (room.rest()) room.write(squares.words, 0, squares.size)
    if (trims.rest()) trims.write(clips.words, 0, clips.size)
  }
  destroy() {
    for (const [key, sheet] of this.sheets) this.release(key, sheet)
    this.room.destroy()
    this.trims.destroy()
    this.blank.destroy()
    this.screen.destroy()
  }

  private visit(shapes: readonly Flat[], at: Placed, opacity: number, clip: number) {
    for (const shape of shapes) {
      switch (shape._tag) {
        case "Group": {
          const { at: own } = shape, [x, y] = to(at, own.x, own.y)
          const inner = { x: at.x + x, y: at.y + y, across: to(at, ...own.across), down: to(at, ...own.down) }
          const cut = shape.clip ? this.cut(shape.clip, inner, clip) : clip
          if (cut !== undefined) this.visit(shape.shapes, inner, opacity * shape.opacity, cut)
          break
        }
        case "Rect": {
          const { x, y, width, height, fill, radius = 0, stroke } = shape.props, { rgb, alpha } = this.ink(fill)
          if (!(radius > 0 || stroke && stroke.width > 0)) {
            this.push(undefined, clip, at, x, y, width, height, rgb, alpha * opacity)
            break
          }
          const high = Math.hypot(...at.down), line = this.ink(stroke?.color ?? 0), half = Math.min(Math.abs(width), Math.abs(height)) / 2
          // Its line may be seen where the fill is not.
          this.push(undefined, boxed | clip, at, x, y, width, height, rgb, alpha * opacity, 0, [
            high * Math.min(half, Math.max(0, radius)), high * Math.min(half, Math.max(0, stroke?.width ?? 0)), line.rgb, line.alpha * opacity
          ])
          break
        }
        case "Circle": {
          const { x, y, radius: r, fill } = shape.props, { rgb, alpha } = this.ink(fill)
          if (r > 0) this.push(undefined, disc | clip, at, x - r, y - r, 2 * r, 2 * r, rgb, alpha * opacity)
          break
        }
        case "Text": {
          const { x, y } = shape.props, sheet = this.written(shape.props, Math.max(Math.hypot(...at.across), Math.hypot(...at.down))), { box } = sheet.print
          if (box) this.push(sheet, picture | clip, at, x + box.x, y + box.y, box.width, box.height, white, opacity)
          break
        }
        case "Picture": {
          const { x, y, width, height, image, region } = shape.props, sheet = this.sheetOf(image)
          if (sheet) this.push(sheet, picture | clip, at, x, y, width, height, white, opacity, 0, region)
          break
        }
        case "Quads": {
          const { image, blend, count, write } = shape.props, sheet = image && count > 0 ? this.sheetOf(image) : undefined
          if (image && !sheet) break
          const kind = (sheet ? picture : 0) | (blend === "add" ? adds : 0) | clip, { scratch } = this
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

  /** Take a clip in another one. Gives its number, where the bits of a kind leave room for it, or nothing when it shows nothing. */
  private cut({ x, y, width, height }: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }, at: Placed, outer: number) {
    const [middle, center] = to(at, x + width / 2, y + height / 2), across = to(at, width / 2, 0), down = to(at, 0, height / 2), area = areaOf(across, down)
    if (!(Math.abs(area) > least)) return undefined
    const { clips: rows } = this.next, number = rows.count, i = rows.add(), { floats, words } = rows
    floats[i] = at.x + middle
    floats[i + 1] = at.y + center
    // The way back, as the shader needs it.
    floats[i + 2] = down[1] / area
    floats[i + 3] = -down[0] / area
    floats[i + 4] = -across[1] / area
    floats[i + 5] = across[0] / area
    words[i + 6] = outer / clips
    words[i + 7] = 0
    return number * clips
  }

  /** A width below zero reaches to the left, and does not mirror a picture. */
  private push(
    sheet: Sheet | undefined, kind: number, at: Placed, x: number, y: number, width: number, height: number,
    rgb: number, alpha: number, rotation = 0, region?: readonly [number, number, number, number]
  ) {
    if (!(alpha > 0 || kind & boxed)) return
    // A batch comes here for each of its rows, so nothing is made on the way.
    const { across: [a, b], down: [d, e] } = at, half = Math.abs(width) / 2, high = Math.abs(height) / 2
    if (!(Math.abs(a * e - b * d) * half * high > least)) return
    const c = rotation ? Math.cos(rotation) : 1, s = rotation ? Math.sin(rotation) : 0, middle = x + width / 2, center = y + height / 2
    const { runs, squares } = this.next, i = squares.add(), { floats, words } = squares, run = runs.at(-1)
    if (!run || sheet && run.group && run.group !== sheet.group) runs.push({ group: sheet?.group, first: squares.count - 1 })
    else if (sheet) run.group = sheet.group
    floats[i] = at.x + a * middle + d * center
    floats[i + 1] = at.y + b * middle + e * center
    floats[i + 2] = half * (a * c + d * s)
    floats[i + 3] = half * (b * c + e * s)
    floats[i + 4] = high * (d * c - a * s)
    floats[i + 5] = high * (e * c - b * s)
    const texture = sheet?.print.texture
    floats[i + 6] = region?.[0] ?? 0
    floats[i + 7] = region?.[1] ?? 0
    floats[i + 8] = region?.[2] ?? texture?.width ?? 0
    floats[i + 9] = region?.[3] ?? texture?.height ?? 0
    words[i + 10] = rgb >>> 16 & 255 | rgb & 0xff00 | (rgb & 255) << 16 | Math.round(Math.min(1, alpha) * 255) << 24
    words[i + 11] = kind
    // How much wider than high it is made. Its corners and its line go with that.
    floats[i + 12] = Math.hypot(a, b) / Math.hypot(d, e)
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
/** What covers less than this cannot be seen, and the card cannot divide by it. */
const least = 1e-12
const areaOf = (across: readonly [number, number], down: readonly [number, number]) => across[0] * down[1] - across[1] * down[0]
/** Where so much across and down leads from the origin of something. */
const to = ({ across, down }: Placed, x: number, y: number): readonly [x: number, y: number] =>
  [across[0] * x + down[0] * y, across[1] * x + down[1] * y]

function same(a: Drawn, b: Drawn) {
  if (!a.squares.same(b.squares) || !a.clips.same(b.clips) || a.runs.length !== b.runs.length) return false
  return a.runs.every(({ group, first }, i) => group === b.runs[i]!.group && first === b.runs[i]!.first)
}
