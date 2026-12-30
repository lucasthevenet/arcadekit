/**
 * The shaders of a game. Each makes a new picture out of the one of a sprite, on one hidden canvas. So a renderer draws a
 * picture like any other, and knows nothing of shaders.
 */
import * as Data from "effect/Data"
import type { Image } from "../../browser/Canvas.js"
import type { Kinds, Shaded as Opaque, ShaderOptions, Uniforms } from "../../browser/Draw2D.js"
import { changes, here, sizeOf } from "../../browser/pictures.js"
import type { Sprite } from "../../browser/sprites.js"
import { still } from "../still.js"

/** A shader does not compile. It has the lines that its author wrote. */
export class ShaderError extends Data.TaggedError("ShaderError")<{
  /** The `name` of the shader. */
  readonly shader: string
  /** What the browser says about it. */
  readonly log: string
}> {
  override get message() { return `The shader ${this.shader} does not compile\n${this.log}` }
}

// ---------------------------------------------------------------------------------------------------------------------
// What a game writes
// ---------------------------------------------------------------------------------------------------------------------

/** What is defined. */
interface Source {
  readonly name: string
  readonly uniforms: readonly (readonly [name: string, kind: keyof Kinds])[]
  readonly reach: number
  readonly fragment: string
  /** What is compiled. Two shaders with the same text are one, also after a hot reload. */
  readonly text: string
}
/** A source, and the numbers of all its uniforms in a row. */
interface Shaded {
  readonly source: Source
  readonly numbers: Float32Array
}
const kinds = {
  float: { length: 1, set: "uniform1fv" }, vec2: { length: 2, set: "uniform2fv" },
  vec3: { length: 3, set: "uniform3fv" }, vec4: { length: 4, set: "uniform4fv" }
} as const satisfies Record<keyof Kinds, { readonly length: number; readonly set: keyof WebGL2RenderingContext }>

/** Every text that was defined, and whether the page has heard that it is wrong. */
const defined = new Map<string, { readonly source: Source; told: boolean }>()

/** Names that the text around a fragment takes. */
const taken = /^(size|picture|shade|main|gl_.*|arcade_.*)$/
export function define({ name, uniforms: asked = {}, reach = 0, fragment }: ShaderOptions<Uniforms>): Source {
  const uniforms = Object.entries(asked)
  for (const [uniform, kind] of uniforms) {
    if (!Object.hasOwn(kinds, kind)) throw new TypeError(`Invalid kind ${kind} of ${uniform} in the shader ${name}`)
    if (!/^[a-z]\w*$/i.test(uniform) || taken.test(uniform)) throw new TypeError(`Invalid uniform ${uniform} in the shader ${name}`)
  }
  if (!(Number.isSafeInteger(reach) && reach >= 0)) throw new RangeError(`Invalid reach ${reach} of the shader ${name}`)
  if (!/\bvec4\s+shade\s*\(/.test(fragment)) throw new TypeError(`The shader ${name} has no vec4 shade(vec2 at)`)
  const text = textOf(uniforms, fragment), source = { name, uniforms, reach, fragment, text }
  if (!defined.has(text)) defined.set(text, { source, told: false })
  return source
}

/** Give a shader its numbers. They are copied, so a page may write into its own again. */
export function given(source: Source, numbers: Readonly<Record<string, Kinds[keyof Kinds]>>): Opaque {
  const row = source.uniforms.flatMap(([name, kind]) => {
    const value = numbers[name], all = [value].flat() as readonly number[]
    if (all.length === kinds[kind].length && all.every(Number.isFinite)) return all
    throw new RangeError(`Invalid ${name} ${String(value)} for the shader ${source.name}`)
  })
  return { source, numbers: Float32Array.from(row) } satisfies Shaded as unknown as Opaque
}

/** Whether it draws beyond the sides of its sprite. */
export const beyond = (shader: Opaque | undefined): boolean => shader !== undefined && (shader as unknown as Shaded).source.reach > 0

// ---------------------------------------------------------------------------------------------------------------------
// What is compiled
// ---------------------------------------------------------------------------------------------------------------------

// `arcade_cell` is the width and the height of a cell and its reach. A cell has one pixel more on each side.
const vertex = `#version 300 es
uniform vec3 arcade_cell;
out vec2 arcade_at;
void main() {
  vec2 uv = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  arcade_at = uv * arcade_cell.xy - arcade_cell.z - 1.;
  gl_Position = vec4(uv.x * 2. - 1., 1. - uv.y * 2., 0., 1.);
}`
// The author's lines are those of source 1, so a mistake in them is told from one in a name of a uniform.
const textOf = (uniforms: Source["uniforms"], fragment: string) => `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D arcade_picture;
uniform vec3 arcade_cell;
uniform ivec2 arcade_corner;
uniform vec2 size;
in vec2 arcade_at;
out vec4 arcade_color;
vec4 picture(vec2 at) {
  ivec2 own = ivec2(floor(at)), all = own + arcade_corner;
  if (any(lessThan(own, ivec2(0))) || any(greaterThanEqual(own, ivec2(size)))) return vec4(0.);
  if (any(lessThan(all, ivec2(0))) || any(greaterThanEqual(all, textureSize(arcade_picture, 0)))) return vec4(0.);
  return texelFetch(arcade_picture, all, 0);
}
${uniforms.map(([name, kind]) => `uniform ${kind} ${name};`).join("\n")}
#line 1 1
${fragment}
void main() {
  // The pixel around a cell repeats its rim, so that a renderer can mix the two.
  vec4 c = clamp(shade(clamp(arcade_at, vec2(.5 - arcade_cell.z), size + arcade_cell.z - .5)), 0., 1.);
  arcade_color = vec4(min(c.rgb, c.a), c.a);
}`

interface Program {
  readonly program: WebGLProgram
  readonly cell: WebGLUniformLocation | null
  readonly corner: WebGLUniformLocation | null
  readonly size: WebGLUniformLocation | null
  readonly uniforms: readonly (WebGLUniformLocation | null)[]
}
/** The hidden canvas of the window, for all of its surfaces. */
interface Lab {
  readonly canvas: OffscreenCanvas
  readonly gl: WebGL2RenderingContext
  /** The most pixels that one side of a picture has. A device of WebGPU takes 8192, unless it is asked for more. */
  readonly most: number
  /** What came of each text. */
  readonly made: Map<string, Program | ShaderError>
  /** Each goes with its picture. */
  readonly pictures: WeakMap<object, WebGLTexture>
  /** Pictures that are too large, of which the console has said so. */
  readonly large: WeakSet<object>
}

/** Null when the browser gave none at the last try. */
let lab: Lab | null | undefined
function open(): Lab | null {
  if (lab && !lab.gl.isContextLost()) return lab
  const canvas = typeof OffscreenCanvas === "undefined" ? undefined : new OffscreenCanvas(1, 1)
  const gl = canvas?.getContext("webgl2", { antialias: false, depth: false })
  if (!canvas || !gl || gl.isContextLost()) {
    if (lab !== null) console.warn("This browser has no WebGL 2 now, so sprites are drawn without their shaders")
    return lab = null
  }
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
  const most = Math.min(8192, gl.getParameter(gl.MAX_TEXTURE_SIZE) as number)
  return lab = { canvas, gl, most, made: new Map(), pictures: new WeakMap(), large: new WeakSet() }
}

function compile(gl: WebGL2RenderingContext, { name, uniforms, fragment, text }: Source): Program | ShaderError {
  const program = gl.createProgram()
  const part = (kind: GLenum, code: string) => {
    const shader = gl.createShader(kind)!
    gl.shaderSource(shader, code)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
    return shader
  }
  part(gl.VERTEX_SHADER, vertex)
  const own = part(gl.FRAGMENT_SHADER, text)
  gl.linkProgram(program)
  // A lost context answers no to everything.
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
    const log = gl.getShaderParameter(own, gl.COMPILE_STATUS) ? gl.getProgramInfoLog(program) : gl.getShaderInfoLog(own)
    return new ShaderError({ shader: name, log: quoting(log ?? "", fragment) })
  }
  const at = (uniform: string) => gl.getUniformLocation(program, uniform)
  return { program, cell: at("arcade_cell"), corner: at("arcade_corner"), size: at("size"), uniforms: uniforms.map(([name]) => at(name)) }
}
/** Put the lines of the author below what a browser says of them. */
function quoting(log: string, fragment: string) {
  const lines = fragment.split("\n")
  return log.replaceAll("\0", "").trim().replace(/^ERROR: 1:(\d+): (.*)$/gm, (_, number: string, what: string) => {
    const line = lines[Number(number) - 1]
    return `line ${number}: ${what}${line === undefined ? "" : `\n    ${line.trim()}`}`
  })
}
function compiled({ gl, made }: Lab, source: Source) {
  let one = made.get(source.text)
  if (!one) made.set(source.text, one = compile(gl, source))
  return one
}

/** Compile what was defined since the last time. A page hears of a wrong one here once, and after that when a sprite uses it. */
function prepare(): Lab | null {
  if (defined.size === 0) return null
  const lab = open()
  if (!lab || lab.made.size === defined.size) return lab
  for (const one of defined.values()) {
    const made = compiled(lab, one.source)
    if (!(made instanceof ShaderError) || one.told) continue
    one.told = true
    throw made
  }
  return lab
}

// ---------------------------------------------------------------------------------------------------------------------
// What is drawn
// ---------------------------------------------------------------------------------------------------------------------

/** One shaded picture in a sheet. */
interface Cell {
  readonly shaded: Shaded
  readonly program: Program
  readonly image: Exclude<CanvasImageSource, SVGImageElement>
  /** The pixels of the image that it is made of. */
  readonly from: Box
  /** Where it is in its sheet, with the pixel around it. */
  readonly to: Box
}
type Box = readonly [x: number, y: number, width: number, height: number]
const same = (a: Cell, b: Cell) => a.shaded.source === b.shaded.source && a.image === b.image &&
  a.from.every((n, i) => n === b.from[i]) && a.to.every((n, i) => n === b.to[i]) &&
  a.shaded.numbers.every((n, i) => n === b.shaded.numbers[i])

/** Finds room for boxes in rows, from the top. */
class Rows {
  private x = 0
  private y = 0
  private row = 0
  constructor(private readonly width: number, private readonly height: number) {}
  /** Down to where it is full. */
  get end() { return this.y + this.row }
  /** Nothing when there is no more room. */
  take(width: number, height: number): Box | undefined {
    if (this.x + width > this.width) {
      this.x = 0
      this.y = this.end
      this.row = 0
    }
    if (width > this.width || this.y + height > this.height) return undefined
    const { x, y } = this
    this.x += width
    this.row = Math.max(this.row, height)
    return [x, y, width, height]
  }
}

/** A canvas with many shaded pictures of one surface, which a renderer draws parts of. */
class Sheet {
  readonly canvas = document.createElement("canvas")
  private readonly out = this.canvas.getContext("bitmaprenderer")!
  /** What the canvas shows. */
  shown: readonly Cell[] = []
  /** What the nodes ask for in this frame, or asked for in the last one. */
  cells: Cell[] = []
  rows: Rows
  constructor(readonly width: number, readonly height: number) {
    this.canvas.width = width
    this.canvas.height = height
    this.rows = new Rows(width, height)
  }
  clear() {
    this.cells = []
    this.rows = new Rows(this.width, this.height)
  }
  show(picture: ImageBitmap) {
    this.out.transferFromImageBitmap(picture)
    this.shown = this.cells
  }
  /** Give back its memory now. It can be large, and nobody draws it again. */
  close() {
    this.canvas.width = this.canvas.height = 1
    this.out.transferFromImageBitmap(null)
  }
}
const double = (n: number) => 2 ** Math.ceil(Math.log2(n))
/** One sheet for all of these, with little room to spare. Nothing when it would be too large. */
function fitting(cells: readonly Cell[], most: number) {
  let area = 0, widest = 128
  for (const { to: [, , width, height] } of cells) {
    area += width * height
    widest = Math.max(widest, width)
  }
  const side = Math.min(most, double(Math.max(widest, Math.sqrt(area)))), rows = new Rows(side, most)
  if (!cells.every(({ to: [, , width, height] }) => rows.take(width, height))) return undefined
  return { width: side, height: Math.ceil(rows.end / 32) * 32 }
}

/** The shaded pictures of one surface. No other surface draws in its sheets. */
export class Shading {
  private lab: Lab | null = null
  private sheets: Sheet[] = []
  /** The sheet that has room. Those before it are full. */
  private filling = 0

  /** Run what asks the nodes what they draw. The pictures that they shade are ready when it returns. */
  during<A>(what: () => A): A {
    const lab = prepare()
    // What a lost context has made is gone with it, also from the sheets.
    if (lab !== this.lab) this.close()
    this.lab = lab
    if (lab) this.begin(lab)
    const outer = current
    current = this
    let made: A
    try { made = what() } finally { current = outer }
    if (lab) this.develop(lab)
    return made
  }

  /** Give the shaded picture a cell, and tell a renderer to draw that. Nothing when the picture is drawn as it is. */
  add(shaded: Shaded, { image, region, x, y, width, height }: Shadeable): Sprite | undefined {
    const { lab } = this, { source, source: { name, reach } } = shaded
    if (!lab) return undefined
    if (!here(image)) {
      // An `<img>` that loads again comes back with another picture.
      lab.pictures.delete(image)
      return undefined
    }
    const [across, down] = sizeOf(image), [left, top, w, h] = region ?? [0, 0, across, down]
    if (!(across > 0 && down > 0 && w > 0 && h > 0)) return undefined
    const program = compiled(lab, source)
    if (program instanceof ShaderError) throw program
    // A cell has whole pixels, also those that a region has a part of. Only that part is drawn.
    const u = Math.floor(left), v = Math.floor(top), from: Box = [u, v, Math.ceil(left + w) - u, Math.ceil(top + h) - v]
    const wide = from[2] + 2 * reach + 2, high = from[3] + 2 * reach + 2
    if (Math.max(across, down, wide, high) > lab.most) {
      // How much there is depends on the player's browser, and a game should not end there.
      if (!lab.large.has(image)) {
        console.warn(`A picture of ${across} by ${down} pixels is too large for the shader ${name}, so it is drawn without it. A side has ${lab.most} at most here`)
      }
      lab.large.add(image)
      return undefined
    }
    const { sheet, to } = this.room(wide, high, lab.most)
    sheet.cells.push({ shaded, program, image, from, to })
    // A width below zero reaches to the left, and does not mirror a picture.
    const sx = Math.abs(width) / w, sy = Math.abs(height) / h
    return {
      image: sheet.canvas, region: [to[0] + 1 + left - u, to[1] + 1 + top - v, w + 2 * reach, h + 2 * reach],
      x: Math.min(x, x + width) - reach * sx, y: Math.min(y, y + height) - reach * sy,
      width: (w + 2 * reach) * sx, height: (h + 2 * reach) * sy
    }
  }

  /** Let go of all sheets. The next frame begins with none. */
  close() {
    for (const sheet of this.sheets) sheet.close()
    this.sheets = []
  }

  /** Clear the sheets for the next frame. Many small ones become a single one, and one that is mostly empty a smaller one. */
  private begin({ most }: Lab) {
    const last = this.sheets.flatMap(({ cells }) => cells), fit = last.length > 0 ? fitting(last, most) : undefined
    const area = this.sheets.reduce((all, { width, height }) => all + width * height, 0)
    if (fit && (this.sheets.length > 1 || area > 1.5 * fit.width * fit.height)) {
      this.close()
      this.sheets = [new Sheet(fit.width, fit.height)]
    }
    for (const sheet of this.sheets) sheet.clear()
    this.filling = 0
  }

  private room(width: number, height: number, most: number): { readonly sheet: Sheet; readonly to: Box } {
    for (;; this.filling++) {
      let sheet = this.sheets[this.filling]
      if (!sheet) {
        const side = Math.min(most, double(Math.max(256, width, height, 2 * (this.sheets.at(-1)?.width ?? 0))))
        this.sheets.push(sheet = new Sheet(side, side))
      }
      const to = sheet.rows.take(width, height)
      if (to) return { sheet, to }
    }
  }

  /** Draw each sheet that has to show something else than it does. */
  private develop({ gl, canvas, pictures }: Lab) {
    const uploaded = new Set<unknown>()
    for (const sheet of this.sheets) {
      const { cells, shown } = sheet
      if (cells.length === 0) {
        sheet.shown = cells
        continue
      }
      if (cells.length === shown.length && cells.every((cell, i) => same(cell, shown[i]!) && !changes(cell.image))) {
        still.add(sheet.canvas)
        continue
      }
      still.delete(sheet.canvas)
      if (canvas.width !== sheet.width) canvas.width = sheet.width
      if (canvas.height !== sheet.height) canvas.height = sheet.height
      gl.clear(gl.COLOR_BUFFER_BIT)
      let using: Program | undefined, bound: unknown
      for (const { shaded: { source, numbers }, program, image, from, to: [x, y, width, height] } of cells) {
        if (using !== program) gl.useProgram((using = program).program)
        if (bound !== image) {
          bound = image
          const known = pictures.get(image), texture = known ?? gl.createTexture()
          gl.bindTexture(gl.TEXTURE_2D, texture)
          if (!known || changes(image) && !uploaded.has(image)) {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
            pictures.set(image, texture)
            uploaded.add(image)
          }
        }
        gl.uniform3f(program.cell, width, height, source.reach)
        gl.uniform2i(program.corner, from[0], from[1])
        gl.uniform2f(program.size, from[2], from[3])
        let next = 0
        for (const [i, [, kind]] of source.uniforms.entries()) {
          const { length, set } = kinds[kind]
          gl[set](program.uniforms[i]!, numbers, next, length)
          next += length
        }
        gl.viewport(x, sheet.height - y - height, width, height)
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      }
      // The next frame has another context, and draws all of it there.
      if (gl.isContextLost()) return
      sheet.show(canvas.transferToImageBitmap())
    }
  }
}

/** The surface whose nodes are asked now. */
let current: Shading | undefined
/** A picture, or a part of one. */
interface Shadeable extends Image { readonly region?: Sprite["region"] }
/** What to draw in place of a picture that has a shader. Nothing when it is drawn as it is, as in a test without a surface. */
export const shaded = (by: Opaque | undefined, picture: Shadeable): Sprite | undefined =>
  by && current?.add(by as unknown as Shaded, picture)
