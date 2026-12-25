import type {
  Blend, Corners, Declared, EyeOptions, Fields, Group, Hole, ImageOptions, Kind, MeshData, PaintOptions, Size, Wgsl
} from "./types.js"
import { type Layout, layoutOf } from "./kinds.js"
import { brush, checked, cross, type Emit, emit, type Piece, picture, type Program, reads, uniform } from "./wgsl.js"

// ---- What a declaration is, behind its phantom type

export interface ListNode {
  readonly kind: "list"
  readonly fields: Fields
  readonly from: (thing: never) => { readonly [name: string]: unknown }
  /** The name it has in `given`, which it takes when the world is declared. */
  name: string
}
export interface ImageNode {
  readonly kind: "image"
  readonly options: ImageOptions
  readonly size: Size | undefined
}
export interface MeshNode {
  readonly kind: "mesh"
  readonly corners: Corners
  /** Set when the game gave the numbers once and for all. */
  readonly data: MeshData | undefined
}
export interface EyeNode extends Emit {
  readonly kind: "eye"
  readonly options: EyeOptions
  name: string
  readonly at: Emit
  readonly toward: Emit
  readonly project: Emit
  readonly lit: Emit
}
export interface PaintNode extends Emit {
  readonly kind: "paint"
  readonly options: PaintOptions
}
export interface GlowNode extends Emit {
  readonly kind: "glow"
  readonly source: SourceNode
  readonly strength: number
}
/** Anything with a picture of its own: an eye, a painted image, or a glowing one. */
export type SourceNode = EyeNode | PaintNode | GlowNode
/** A list as a shader sees it. */
export interface RowsNode {
  readonly kind: "rows"
  readonly list: ListNode
}

/** Where a thing's mesh comes from: itself, a field of every row, or one the view gives. */
export type Shape =
  | { readonly kind: "own"; readonly mesh: MeshNode }
  | { readonly kind: "field"; readonly name: string; readonly corners: Corners }
  | { readonly kind: "given"; readonly name: string; readonly corners: Corners }

export interface ThingNode {
  readonly kind: "thing"
  readonly each: ListNode | undefined
  readonly shape: Shape
  readonly carry: Group
  readonly blend: Blend | undefined
  readonly sides: "both" | undefined
  readonly moves: number | "anywhere"
  readonly corner: ((use: never) => Wgsl) | undefined
  readonly holes: ((use: never) => Wgsl) | undefined
  readonly color: (use: never) => Wgsl
}

/** One number of the world struct, and where the view's data has it. */
export type Number_ =
  | { readonly kind: "value"; readonly name: string; readonly of: string }
  | { readonly kind: "part"; readonly name: string; readonly of: string; readonly key: string }
  | { readonly kind: "count"; readonly name: string; readonly of: string }

/** What `given` holds: every declaration by name, all its numbers in one struct, and its lists. */
export interface GivenNode {
  readonly declared: Declared
  readonly layout: Layout
  readonly lists: readonly { readonly name: string; readonly list: ListNode }[]
  readonly eyes: readonly EyeNode[]
  /** Images declared on their own, not in a list. */
  readonly images: readonly { readonly name: string; readonly image: ImageNode }[]
  /** Meshes whose numbers the view gives. */
  readonly meshes: readonly { readonly name: string; readonly mesh: MeshNode }[]
  readonly numbers: readonly Number_[]
}
export interface PictureNode {
  readonly given: GivenNode
  readonly sees: { readonly [eye: string]: readonly ThingNode[] }
  readonly show: SourceNode
}

export const givenOf = (given: unknown): GivenNode => cross<{ readonly given_: GivenNode }>(given).given_

const isKind = (value: Declared[string]): value is Kind => typeof value === "string"
const isGroup = (value: Declared[string]): value is Group => !("kind" in value)

// ---- The pieces a shader is written from

export function wgsl(code: TemplateStringsArray, holes: readonly Hole[]): Piece {
  // The first line of the stack that is not this function itself is the place in the author's file.
  const site = (new Error().stack?.split("\n").slice(1) ?? []).find(line => !/\bwgsl\b/.test(line))?.trim() ?? ""
  return {
    strings: code.raw,
    holes: holes.map(hole => cross(hole)),
    name: /^\s*fn (\w+)/.exec(code[0] ?? "")?.[1],
    site
  }
}

export function constant(value: number | readonly number[]) {
  if (typeof value !== "number" && !Array.isArray(value)) throw new TypeError("A constant is one to four numbers")
  return { constant: value }
}

const soft = (program: Program) => program.bind("soft_", { ...brush(false), resolve: from => from.sampler("soft") })

/** The three holes every image answers: itself for a sample, one pixel, and how large it is. */
function imageHoles(texture: (program: Program) => string, sample: (program: Program) => string) {
  return Object.assign(emit(sample), {
    pixel: emit(program => {
      const name = texture(program)
      return program.help(`${name}_at`, `fn ${name}_at(p: vec2u) -> vec4f { return textureLoad(${name}, p, 0); }`)
    }),
    size: emit(program => `vec2f(textureDimensions(${texture(program)}))`)
  })
}

/** An eye or a paint, read as the picture it made. */
function seenImage(name: string, node: () => SourceNode) {
  const texture = (program: Program) => {
    program.images.add(node())
    return program.bind(`${name}_seen`, { ...picture("texture_2d<f32>"), resolve: from => from.seenBy(node()) })
  }
  return imageHoles(texture, program => {
    const image = texture(program)
    return program.help(
      `${name}_look`,
      `fn ${name}_look(uv: vec2f) -> vec4f { return textureSampleLevel(${image}, ${soft(program)}, uv, 0.); }`
    )
  })
}

const eyeStruct = "clip: mat4x4f, at: vec4f, toward: vec4f"
function eyeUniform(program: Program, eye: EyeNode) {
  program.structs.set("Eye_", eyeStruct)
  program.wants.add(eye)
  return program.bind(`${eye.name}_eye`, { ...uniform("Eye_"), resolve: from => from.look(eye) })
}

// ---- The constructors

export function given(declared: Declared): GivenNode & { readonly handles: { readonly [name: string]: unknown } } {
  const numbers: Number_[] = []
  const fields: Record<string, Kind> = {}
  const lists: { name: string; list: ListNode }[] = []
  const eyes: EyeNode[] = []
  const images: { name: string; image: ImageNode }[] = []
  const meshes: { name: string; mesh: MeshNode }[] = []
  const handles: Record<string, unknown> = {}
  const add = (number: Number_, kind: Kind) => {
    if (number.name in fields) throw new TypeError(`Two numbers are both called ${JSON.stringify(number.name)}`)
    fields[number.name] = kind
    numbers.push(number)
  }
  const value = (name: string): Emit => emit(program => {
    program.structs.set("World_", layout.text)
    program.uses.add(name)
    program.bind("world_", { ...reads("World_"), resolve: from => from.world() })
    return `world_.${name}`
  })

  for (const [name, declaration] of Object.entries(declared)) {
    checked(name, "A name in `given`,")
    if (isKind(declaration)) {
      add({ kind: "value", name, of: name }, declaration)
      handles[name] = value(name)
    } else if (isGroup(declaration)) {
      for (const [key, kind] of Object.entries(declaration)) {
        checked(key, "A name in `given`,")
        add({ kind: "part", name: `${name}_${key}`, of: name, key }, kind)
      }
      handles[name] = Object.fromEntries(Object.keys(declaration).map(key => [key, value(`${name}_${key}`)]))
    } else if (declaration.kind === "list") {
      const list = cross<ListNode>(declaration)
      if (!list.name) list.name = name
      lists.push({ name, list })
      add({ kind: "count", name: `${name}_count`, of: name }, "u32")
      handles[name] = { kind: "rows", list } satisfies RowsNode
      Object.assign(handles[name], { count: value(`${name}_count`) })
    } else if (declaration.kind === "image") {
      images.push({ name, image: cross<ImageNode>(declaration) })
      const texture = (program: Program) =>
        program.bind(`${name}_image`, { ...picture("texture_2d<f32>"), resolve: from => from.image(name) })
      handles[name] = imageHoles(texture, program => {
        const image = texture(program)
        return program.help(
          `${name}_look`,
          `fn ${name}_look(uv: vec2f) -> vec4f { return textureSample(${image}, ${soft(program)}, uv); }`
        )
      })
    } else if (declaration.kind === "mesh") {
      meshes.push({ name, mesh: cross<MeshNode>(declaration) })
      handles[name] = { kind: "given mesh", name, corners: cross<MeshNode>(declaration).corners }
    } else {
      const eye = eyeNode(cross<{ readonly options: EyeOptions }>(declaration).options, name)
      eyes.push(eye)
      handles[name] = eye
    }
  }
  const layout = layoutOf(fields)
  return { declared, layout, lists, eyes, images, meshes, numbers, handles }
}

/** Everything an eye answers in a shader: its picture, where it is, which way it shines, and how much light it lets by. */
function eyeNode(options: EyeOptions, name: string): EyeNode {
  const map = (program: Program, part: "still" | "moving") => {
    program.wants.add(eye)
    return program.bind(`${name}_${part}`, {
      ...picture("texture_depth_2d"),
      resolve: from => from.shadow(eye, part)
    })
  }
  const eye: EyeNode = Object.assign(seenImage(name, () => eye), {
    kind: "eye" as const,
    options,
    name,
    at: emit(program => `${eyeUniform(program, eye)}.at.xyz`),
    toward: emit(program => {
      const look = eyeUniform(program, eye)
      return program.help(`${name}_toward`, `fn ${name}_toward(p: vec3f) -> vec3f {
  return select(normalize(${look}.at.xyz - p), ${look}.toward.xyz, ${look}.toward.w > 0.);
}`)
    }),
    project: emit(program => {
      const look = eyeUniform(program, eye)
      return program.help(`${name}_project`, `fn ${name}_project(p: vec3f) -> vec3f {
  let q = ${look}.clip * vec4f(p, 1.);
  return vec3f(q.xy / q.w * vec2f(.5, -.5) + .5, q.w);
}`)
    }),
    // Two maps, gathered together before they are smoothed, so keeping what stands still apart costs nothing.
    lit: emit(program => {
      const look = eyeUniform(program, eye)
      const still = map(program, "still")
      const moving = map(program, "moving")
      const compare = program.bind("compare_", { ...brush(true), resolve: from => from.sampler("compare") })
      return program.help(`${name}_lit`, `fn ${name}_lit(p: vec3f, n: vec3f) -> f32 {
  let wide = 2. / (length(vec3f(${look}.clip[0].x, ${look}.clip[1].x, ${look}.clip[2].x)) * f32(textureDimensions(${still}).x));
  let q = ${look}.clip * vec4f(p + n * wide * 1.5, 1.);
  let uv = q.xy / q.w * vec2f(.5, -.5) + .5;
  let deep = q.z / q.w - .0005;
  let near = min(textureGatherCompare(${still}, ${compare}, uv, deep), textureGatherCompare(${moving}, ${compare}, uv, deep));
  let part = fract(uv * vec2f(textureDimensions(${still})) - .5);
  let gather = mix(mix(near.w, near.z, part.x), mix(near.x, near.y, part.x), part.y);
  return select(gather, 1., any(uv != saturate(uv)));
}`)
    })
  })
  return eye
}

export const eye = (options: EyeOptions): { readonly kind: "eye"; readonly options: EyeOptions } =>
  ({ kind: "eye", options })

export function list(fields: Fields, from?: (thing: never) => { readonly [name: string]: unknown }): ListNode {
  for (const [name, field] of Object.entries(fields)) {
    checked(name, "A field of a list,")
    if (typeof field === "object" && field.kind === "image" && !cross<ImageNode>(field).size) {
      throw new TypeError(`The image ${JSON.stringify(name)} of a list needs a size`)
    }
  }
  return { kind: "list", fields, from: from ?? (thing => thing), name: "" }
}

export function image(options: ImageOptions & { readonly size?: Size }): ImageNode {
  const { size, ...rest } = options
  return { kind: "image", options: rest, size }
}

export function mesh(corners: Corners, data?: MeshData): MeshNode {
  for (const name of Object.keys(corners)) checked(name, "A corner of a mesh,")
  if (!("position" in corners)) throw new TypeError("A mesh has a position")
  return { kind: "mesh", corners, data }
}

export function paint(options: PaintOptions): PaintNode {
  checked(options.name, "The name of a paint,")
  const node: PaintNode = Object.assign(seenImage(options.name, () => node), { kind: "paint" as const, options })
  return node
}

let glows = 0
export function glow(source: SourceNode, strength: number): GlowNode {
  const node: GlowNode = Object.assign(
    seenImage(`glow${++glows}`, () => node),
    { kind: "glow" as const, source, strength }
  )
  return node
}

let sums = 0
export function sum(list: ListNode, takes: Group, body: (use: never) => Wgsl): Emit {
  const id = ++sums
  return emit(program => writeSum(program, id, list, takes, body))
}

const typeOf = (kind: Kind) => kind === "color" ? "vec3f" : kind === "angle" ? "f32" : kind === "quat" ? "vec4f" : kind

function writeSum(program: Program, id: number, list: ListNode, takes: Group, body: (use: never) => Wgsl) {
  const row = layoutOf(numbersOf(list))
  const type = `Row_${list.name}`
  program.structs.set(type, row.text)
  program.lists.add(list)
  const rows = program.bind(`${list.name}_rows`, { ...reads(`array<${type}>`), resolve: from => from.list(list) })
  const cells = program.bind(`${list.name}_cells`, { ...reads("array<u32>"), resolve: from => from.cells(list) })
  const names = Object.keys(takes)
  const sign = names.map(name => `, ${name}_: ${typeOf(takes[name]!)}`).join("")
  const pass = names.map(name => `, ${name}_`).join("")
  const use = {
    each: Object.fromEntries(Object.keys(row.fields).map(name => [name, emit(() => `one.${name}`)])),
    at: emit(() => "at_"),
    ...Object.fromEntries(names.map(name => [name, emit(() => `${name}_`)]))
  }
  program.help(
    `sum${id}_one`,
    `fn sum${id}_one(one: ${type}, at_: vec3f${sign}) -> vec3f { ${program.body(cross<Piece>(body(cross(use))))} }`
  )
  // The cells say where the grid begins, how wide one is and how many there are, then which rows reach into each.
  return program.help(`sum${id}_`, `fn sum${id}_(at_: vec3f${sign}) -> vec3f {
  var total = vec3f(0.);
  let low = bitcast<vec3f>(vec3u(${cells}[0], ${cells}[1], ${cells}[2]));
  let wide = bitcast<vec3f>(vec3u(${cells}[3], ${cells}[4], ${cells}[5]));
  let many = vec3i(vec3u(${cells}[6], ${cells}[7], ${cells}[8]));
  let cell = vec3i(floor((at_ - low) / wide));
  if (any(cell < vec3i(0)) || any(cell >= many)) { return total; }
  let k = u32(cell.x + many.x * (cell.y + many.y * cell.z)) + 9u;
  for (var i = ${cells}[k]; i < ${cells}[k + 1u]; i++) {
    let one = ${rows}[${cells}[i]];
    if (distance(at_, one.at) < one.reach) { total += sum${id}_one(one, at_${pass}); }
  }
  return total;
}`)
}

/** The plain numbers of a list, which are what its rows hold beside the layer of each image. */
export function numbersOf(list: ListNode): Group {
  const fields: Record<string, Kind> = {}
  for (const [name, field] of Object.entries(list.fields)) {
    if (typeof field === "string") fields[name] = field
    else if (field.kind === "image") fields[name] = "u32"
  }
  return fields
}

function shapeOf(shape: unknown, each: ListNode | undefined): Shape {
  if (typeof shape === "string") {
    const field = each?.fields[shape]
    if (!field || typeof field === "string" || field.kind !== "mesh") {
      throw new TypeError(`The rows have no mesh called ${JSON.stringify(shape)}`)
    }
    return { kind: "field", name: shape, corners: cross<MeshNode>(field).corners }
  }
  const node = cross<{ readonly kind: string; readonly name?: string; readonly corners: Corners }>(shape)
  if (node.kind === "given mesh") return { kind: "given", name: node.name!, corners: node.corners }
  const mesh = cross<MeshNode>(shape)
  if (mesh.kind !== "mesh" || !mesh.data) throw new TypeError("A mesh of a thing needs its numbers")
  return { kind: "own", mesh }
}

export interface ThingOptions {
  readonly each?: unknown
  readonly shape: unknown
  readonly carry?: Group
  readonly blend?: Blend
  readonly sides?: "both"
  readonly moves?: number | "anywhere"
  readonly corner?: (use: never) => Wgsl
  readonly holes?: (use: never) => Wgsl
  readonly color: (use: never) => Wgsl
}

export function thing(options: ThingOptions): ThingNode {
  const each = options.each === undefined ? undefined : cross<RowsNode>(options.each).list
  const shape = shapeOf(options.shape, each)
  for (const name of Object.keys(options.carry ?? {})) checked(name, "What a thing carries,")
  // Rows that let what is behind them through are sorted, which only works when they are one draw.
  if (options.blend === "over" && shape.kind === "field") {
    throw new TypeError("A thing with `blend: \"over\"` needs one mesh for all its rows")
  }
  return {
    kind: "thing",
    each,
    shape,
    carry: options.carry ?? {},
    blend: options.blend,
    sides: options.sides,
    moves: options.moves ?? 0,
    corner: options.corner,
    holes: options.holes,
    color: options.color
  }
}

export function picture(options: {
  readonly given: unknown
  readonly sees: { readonly [eye: string]: readonly unknown[] }
  readonly show: unknown
}): PictureNode {
  const given = givenOf(options.given)
  const sees = Object.fromEntries(
    Object.entries(options.sees).map(([name, things]) => [name, things.map(thing => cross<ThingNode>(thing))])
  )
  for (const eye of given.eyes) {
    if (!(eye.name in sees)) throw new TypeError(`The eye ${JSON.stringify(eye.name)} is not told what it sees`)
  }
  return { given, sees, show: cross<SourceNode>(options.show) }
}
