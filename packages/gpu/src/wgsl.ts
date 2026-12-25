import type { EyeNode, GivenNode, ImageNode, ListNode, MadeNode, SourceNode, TableNode } from "./declare.js"

/** A part of a shader that knows what it needs, and tells the program that it stands in. */
export interface Emit { readonly emit: (program: Program) => string }
/** A part of a shader as its author wrote it. */
export interface Piece {
  readonly strings: readonly string[]
  readonly holes: readonly Spot[]
  /** Set for a function. */
  readonly name: string | undefined
  /** Whether it is statements and no expression. */
  readonly returns: boolean
  readonly site: Site | undefined
}
export type Spot = Emit | Piece
/** A place in the author's file. */
interface Site { readonly file: string; readonly line: number }

export const emit = (emit: Emit["emit"]): Emit => ({ emit })

const isSpot = (hole: unknown): hole is Spot =>
  typeof hole === "object" && hole !== null && ("emit" in hole || "strings" in hole)
const comment = String.raw`//[^\n]*\n|/\*(?:[^*]|\*(?!/))*\*/`
/** Where a function has its name. A mark may stand before it, see `Program`. */
const beginning = new RegExp(`^((?:\\s|\u0001\\d+\u0002|${comment})*fn\\s+)(\\w+)`)
const comments = new RegExp(comment, "g")

/** `stack` is the one of an error that the public function has made, so its second line is the author. */
export function piece(strings: readonly string[], holes: readonly unknown[], stack = ""): Piece {
  const [, file, line] = /(\S+?):(\d+):\d+\)?$/.exec(stack.split("\n").filter(l => /:\d+:\d+\)?$/.test(l))[1] ?? "") ?? []
  const spots = holes.map((hole, i) => {
    if (isSpot(hole)) return hole
    throw new TypeError(`Hole ${i + 1} of a shader is ${typeof hole === "object" ? "nothing that a shader can read" : JSON.stringify(hole)}`)
  })
  return {
    strings, holes: spots,
    name: beginning.exec(strings[0] ?? "")?.[2],
    returns: /\breturn\b/.test(`${strings.join("0")}\n`.replace(comments, "")),
    site: file && line ? { file: file.replace(/^\(|^[^@/]*@/, ""), line: Number(line) } : undefined
  }
}

const float = (n: number) => Number.isInteger(n) ? `${n}.` : `${n}`
export function constant(value: number | readonly number[]) {
  const numbers = typeof value === "number" ? [value] : value
  if (!(numbers.length > 0 && numbers.length <= 4 && numbers.every(Number.isFinite))) {
    throw new TypeError("A constant is one to four finite numbers")
  }
  return emit(() => numbers.length > 1 ? `vec${numbers.length}f(${numbers.map(float).join(", ")})` : `(${float(numbers[0]!)})`)
}

/** What a shader can read, wherever it is on the card. */
export type Place =
  | { readonly of: "world"; readonly given: GivenNode }
  | { readonly of: "rows" | "past rows"; readonly list: ListNode | MadeNode }
  | { readonly of: "cells"; readonly list: ListNode }
  | { readonly of: "table" | "past table"; readonly table: TableNode }
  | { readonly of: "look" | "back" | "still" | "moving" | "depth" | "motion"; readonly eye: EyeNode }
  /** The depth that an eye has of all that lets nothing through, for something that it sees itself. */
  | { readonly of: "behind"; readonly eye: EyeNode }
  /** An image that is painted, and as it was in the last picture. */
  | { readonly of: "source" | "before"; readonly source: SourceNode }
  | { readonly of: "image"; readonly image: ImageNode }
  | { readonly of: "images"; readonly list: ListNode; readonly field: string }
  | { readonly of: "sampler"; readonly how: Sampling }
  /** What each drawing has for itself: which rows an eye sees, the size of a painted image, or the rows that it makes. */
  | { readonly of: "own" }
export type Sampling = "soft" | "hard" | "soft tiles" | "hard tiles" | "compare"

/** `GPUShaderStage`, which only a browser defines. */
const stages = { vertex: 1, fragment: 2, compute: 4 }
export type Stage = keyof typeof stages

type Entry = Omit<GPUBindGroupLayoutEntry, "binding" | "visibility">
interface Bind { readonly place: Place; readonly entry: Entry; visibility: number }
/** What all stages of a shader read. They share one group, so a thing is bound once. */
export class Binds {
  readonly all = new Map<string, Bind>()
  /** The numbers of `given` that are read, by their cell. */
  readonly numbers = new Set<string>()
  /** Of these numbers and of the eyes, those that are also read as they were in the last picture. */
  readonly pastNumbers = new Set<string>()
  readonly pastEyes = new Set<EyeNode>()
  /** Eyes of which it is read how far their edges have shifted, which is another number in every picture. */
  readonly shifts = new Set<EyeNode>()

  get entries(): GPUBindGroupLayoutEntry[] {
    return Array.from(this.all.values(), ({ entry, visibility }, binding) => ({ binding, visibility, ...entry }))
  }
}

function entryOf(code: string): Entry {
  if (code.startsWith("var<uniform>")) return { buffer: { type: "uniform" } }
  if (code.startsWith("var<storage")) return { buffer: { type: code.includes("read_write") ? "storage" : "read-only-storage" } }
  if (code.includes("sampler")) return { sampler: { type: code.includes("comparison") ? "comparison" : "filtering" } }
  const multisampled = code.includes("multisampled")
  return {
    texture: {
      sampleType: code.includes("depth") ? "depth" : multisampled ? "unfilterable-float" : "float",
      viewDimension: code.includes("array") ? "2d-array" : "2d", ...multisampled && { multisampled }
    }
  }
}

/** The text of one stage, and which stretch of it comes from where in the author's file. */
export interface Shader {
  readonly code: string
  readonly marks: readonly { readonly at: number; readonly site: Site | undefined }[]
}

/** One stage of a shader while it is written. It collects what the holes ask for, each thing once. */
export class Program {
  private readonly structs = new Map<string, string>()
  private readonly helpers = new Map<unknown, { readonly name: string; text: string }>()
  /** How this stage declares what it binds. */
  private readonly bound = new Map<string, string>()
  private readonly sites: (Site | undefined)[] = []

  /**
   * With a `past`, it runs for the last picture and then for this one. The variable `past_` is 1 the first time and 0 the
   * second, and the eyes follow it. Rows, tables and numbers follow `then_`, which is the same, but 0 both times for a row
   * that is new. Images and sums are always those of this picture.
   */
  constructor(readonly binds: Binds, readonly stage: Stage, readonly past = false) {}

  /** The place in the author's file goes along in the text, between two characters that nobody writes. */
  private mark(site: Site | undefined) {
    return `\u0001${this.sites.push(site) - 1}\u0002`
  }

  say(spot: Spot): string {
    if ("emit" in spot) return spot.emit(this)
    if (!spot.name) {
      if (spot.returns) throw new TypeError(`A piece with a \`return\` stands inside another${at(spot.site)}. Begin it with \`fn\``)
      return `(${this.text(spot)}\n)`
    }
    return this.help(spot, spot.name, name => this.text(spot).replace(beginning, `$1${name}`))
  }

  private text({ strings, holes, site }: Piece) {
    let line = site?.line ?? 0
    const text = strings.map((part, i) => {
      const before = i ? this.say(holes[i - 1]!) : ""
      const marked = before + this.mark(site && { file: site.file, line }) + part
      line += part.split("\n").length - 1
      return marked
    })
    return text.join("") + this.mark(undefined)
  }

  /** The inside of a function: statements that return, or an expression to return. */
  body(piece: Piece) {
    if (piece.name) throw new TypeError(`The function ${piece.name}${at(piece.site)} is not called. Put it in the \`\${}\` of another piece`)
    return piece.returns ? this.text(piece) : `return ${this.text(piece)}\n;`
  }

  struct(name: string, text: string) {
    this.structs.set(name, text)
    return name
  }

  /** `code` declares it, with `$` where the name belongs. */
  bind(name: string, code: string, place: Place) {
    const known = this.binds.all.get(name) ?? { place, entry: entryOf(code), visibility: 0 }
    known.visibility |= stages[this.stage]
    this.binds.all.set(name, known)
    this.bound.set(name, code.replace("$", name))
    return name
  }

  /** A function or a variable of the whole shader, by whatever tells it from the others. */
  help(key: unknown, name: string, write: (name: string) => string) {
    const known = this.helpers.get(key)
    if (known) return known.name
    const helper = { name: `${name}_${this.helpers.size}`, text: "" }
    this.helpers.set(key, helper)
    helper.text = write(helper.name)
    return helper.name
  }

  finish(...parts: readonly string[]): Shader {
    const text = [
      // Otherwise an image that is read inside of an `if` is an error. `Image` says what to look out for.
      "diagnostic(off, derivative_uniformity);",
      ...Array.from(this.structs, ([name, text]) => `struct ${name} { ${text} }`),
      ...Array.from(this.binds.all.keys(), (name, i) => ({ code: this.bound.get(name), i }))
        .flatMap(({ code, i }) => code ? `@group(0) @binding(${i}) ${code};` : []),
      ...this.past ? ["var<private> past_: u32;", "var<private> then_: u32;"] : [],
      ...parts,
      ...Array.from(this.helpers.values(), helper => helper.text)
    ].join("\n")
    const marks: Shader["marks"][number][] = []
    let code = "", from = 0
    for (const found of text.matchAll(/\u0001(\d+)\u0002/g)) {
      code += text.slice(from, found.index)
      from = found.index + found[0].length
      marks.push({ at: code.length, site: this.sites[Number(found[1])] })
    }
    return { code: code + text.slice(from), marks }
  }
}

const at = (site: Site | undefined) => site ? ` at ${site.file}:${site.line}` : ""

/** Where in the author's file a place of the code comes from. What the renderer wrote around a piece counts to that piece. */
export function siteOf({ code, marks }: Shader, offset: number) {
  const before = marks.findLast(mark => mark.at <= offset)
  if (before?.site) return at({ ...before.site, line: before.site.line + code.slice(before.at, offset).split("\n").length - 1 })
  return at(marks.find(mark => mark.at > offset && mark.site)?.site)
}

/** Rows go through a compute shader in groups. They lie along two sides, because one is too short for many. */
export const group = 64, side = 65535
export function dispatch(pass: GPUComputePassEncoder, rows: number) {
  const groups = Math.ceil(rows / group)
  pass.dispatchWorkgroups(Math.min(groups, side), Math.ceil(groups / side))
}

/** One triangle over the whole image. */
export const cover = `struct Cover_ { @builtin(position) at: vec4f, @location(0) uv: vec2f }
@vertex fn main_(@builtin(vertex_index) i: u32) -> Cover_ {
  let uv = vec2f(f32(i & 1u), f32(i >> 1u)) * 2.;
  return Cover_(vec4f(uv * vec2f(2., -2.) + vec2f(-1., 1.), 0., 1.), uv);
}`
