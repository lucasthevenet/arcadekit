import type { EyeNode, ListNode, SourceNode } from "./declare.js"

/**
 * The one place where the phantom types of the public API meet the objects behind them. Everything a game hands over is
 * one of the shapes in this package; the public types only say what may stand where.
 */
export const cross = <A>(value: unknown): A => value as unknown as A

/** Whatever may stand in a `${}` of a shader. */
export type Spot = Emit | Piece | Constant
export interface Emit {
  readonly emit: (program: Program) => string
}
export interface Constant {
  readonly constant: number | readonly number[]
}
export interface Piece {
  readonly strings: readonly string[]
  readonly holes: readonly Spot[]
  /** Set when the piece is a whole function, so it goes in once and is called by name. */
  readonly name: string | undefined
  /** Where in the author's file it was written. */
  readonly site: string
}

export const emit = (emit: (program: Program) => string): Emit => ({ emit })
const isPiece = (spot: Spot): spot is Piece => "strings" in spot
const isConstant = (spot: Spot): spot is Constant => "constant" in spot

/** What WGSL would not take as a name, and what this renderer keeps for itself. */
const reserved = new Set([
  "alias", "array", "atomic", "bitcast", "bool", "break", "case", "const", "const_assert", "continue", "continuing",
  "default", "diagnostic", "discard", "else", "enable", "f16", "f32", "fallthrough", "false", "fn", "for", "i32", "if",
  "let", "loop", "mat2x2", "mat3x3", "mat4x4", "override", "ptr", "requires", "return", "sampler", "sampler_comparison",
  "struct", "switch", "texture_1d", "texture_2d", "texture_2d_array", "texture_3d", "texture_cube", "texture_depth_2d",
  "true", "u32", "var", "vec2", "vec3", "vec4", "while", "workgroup"
])

/** Names a game gives are written into the shader, so they have to be names there too. */
export function checked(name: string, what: string) {
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name) || name.endsWith("_")) {
    throw new TypeError(`${what} ${JSON.stringify(name)} is no name for a shader: letters, digits and _, not at the end`)
  }
  if (reserved.has(name) || /^(vec|mat)[0-9]/.test(name) || name.startsWith("texture_")) {
    throw new TypeError(`${what} ${JSON.stringify(name)} means something else in WGSL`)
  }
  return name
}

/** Where a shader reads something from, once the picture runs. */
export interface Resolve {
  readonly world: () => GPUBindingResource
  /** The rows of the list this shader draws. */
  readonly rows: () => GPUBindingResource
  /** Which rows this eye sees, in the order they are drawn. */
  readonly seen: () => GPUBindingResource
  readonly list: (list: ListNode) => GPUBindingResource
  readonly cells: (list: ListNode) => GPUBindingResource
  readonly look: (eye: EyeNode) => GPUBindingResource
  readonly shadow: (eye: EyeNode, part: "still" | "moving") => GPUBindingResource
  /** What an eye or a paint has made, read as an image. */
  readonly seenBy: (source: SourceNode) => GPUBindingResource
  /** A declared image, or the layers of a list's image field. */
  readonly image: (name: string) => GPUBindingResource
  readonly sampler: (kind: "soft" | "hard" | "compare") => GPUBindingResource
}

type Entry = Omit<GPUBindGroupLayoutEntry, "binding" | "visibility">
export interface Bound {
  /** The declaration, with `$` where the name goes. */
  readonly code: string
  readonly entry: Entry
  readonly resolve: (from: Resolve) => GPUBindingResource
}

export const uniform = (type: string): Pick<Bound, "code" | "entry"> =>
  ({ code: `var<uniform> $: ${type}`, entry: { buffer: { type: "uniform" } } })
export const reads = (type: string): Pick<Bound, "code" | "entry"> =>
  ({ code: `var<storage, read> $: ${type}`, entry: { buffer: { type: "read-only-storage" } } })
export const writes = (type: string): Pick<Bound, "code" | "entry"> =>
  ({ code: `var<storage, read_write> $: ${type}`, entry: { buffer: { type: "storage" } } })
export const picture = (type: "texture_2d<f32>" | "texture_2d_array<f32>" | "texture_depth_2d"): Pick<Bound, "code" | "entry"> =>
  ({ code: `var $: ${type}`, entry: { texture: { sampleType: type === "texture_depth_2d" ? "depth" : "float", ...(type.includes("array") && { viewDimension: "2d-array" as const }) } } })
export const brush = (compare: boolean): Pick<Bound, "code" | "entry"> => ({
  code: `var $: ${compare ? "sampler_comparison" : "sampler"}`,
  entry: { sampler: { type: compare ? "comparison" : "filtering" } }
})

interface Helper {
  readonly name: string
  text: string
  readonly site?: string | undefined
}
/** A span of the finished text, and the piece of the author's file it was written in. */
export interface Line {
  readonly from: number
  readonly site: string | undefined
}

const number = (n: number) => Number.isInteger(n) ? `${n}.` : `${n}`
const constant = ({ constant: value }: Constant) =>
  typeof value === "number" ? number(value) : `vec${value.length}f(${value.map(number).join(", ")})`

/** One shader as it is written: what it says, what it binds, and which part of the author's file each line comes from. */
export class Program {
  readonly binds = new Map<string, Bound>()
  readonly structs = new Map<string, string>()
  readonly helpers = new Map<unknown, Helper>()
  /** Fields of `given` that this shader reads, by their flat name. */
  readonly uses = new Set<string>()
  readonly lists = new Set<ListNode>()
  /** Eyes and paints whose picture this shader reads. */
  readonly images = new Set<SourceNode>()
  /** Eyes this shader asks for light or direction. */
  readonly wants = new Set<EyeNode>()
  readonly lines: Line[] = []

  say(spot: Spot): string {
    if (isConstant(spot)) return constant(spot)
    if (!isPiece(spot)) return spot.emit(this)
    if (!spot.name) return `(${this.text(spot)})`
    const known = this.helpers.get(spot)
    if (known) return known.name
    let name = spot.name
    for (let i = 2; [...this.helpers.values()].some(other => other.name === name); i++) name = `${spot.name}${i}`
    const helper: Helper = { name, text: "", site: spot.site }
    this.helpers.set(spot, helper)
    helper.text = this.text(spot).replace(/^\s*fn \w+/, `fn ${name}`)
    return name
  }

  text(piece: Piece): string {
    return piece.strings.reduce((whole, part, i) => whole + this.say(piece.holes[i - 1]!) + part)
  }

  /** Statements that return, or an expression to return. */
  body(piece: Piece): string {
    const text = this.text(piece)
    return /\breturn\b/.test(text) ? text : `return ${text.trim()};`
  }

  bind(name: string, bound: Bound): string {
    this.binds.set(name, bound)
    return name
  }

  help(name: string, text: string): string {
    if (!this.helpers.has(name)) this.helpers.set(name, { name, text })
    return name
  }

  /** Put the whole text together and remember which part of the author's file each line came from. */
  finish(parts: readonly { readonly text: string; readonly site?: string | undefined }[]): string {
    const all = [
      ...[...this.structs].map(([name, members]) => ({ text: `struct ${name} { ${members} }` })),
      ...[...this.binds].map(([name, { code }], i) => ({ text: `@group(0) @binding(${i}) ${code.replace("$", name)};` })),
      ...parts,
      ...this.helpers.values()
    ]
    let at = 1
    for (const part of all) {
      this.lines.push({ from: at, site: part.site })
      at += part.text.split("\n").length
    }
    return all.map(part => part.text).join("\n")
  }

  /** The bind group layout entries, in the order the bindings were made. */
  entries(visibility: number): GPUBindGroupLayoutEntry[] {
    return [...this.binds.values()].map(({ entry }, binding) => ({ binding, visibility, ...entry }))
  }

  group(device: GPUDevice, layout: GPUBindGroupLayout, from: Resolve): GPUBindGroup {
    return device.createBindGroup({
      layout,
      entries: [...this.binds.values()].map(({ resolve }, binding) => ({ binding, resource: resolve(from) }))
    })
  }
}
