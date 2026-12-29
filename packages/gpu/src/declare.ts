import type {
  Blend, Corners, Declared, EyeOptions, Fields, Group, ImageOptions, Kind, MeshData, PaintOptions, Row, RowsOptions, Size, TableData,
  Wgsl
} from "./types.js"
import { head } from "./cells.js"
import { type Cell, cellOf, kinds, type Layout, layoutOf, tidy } from "./kinds.js"
import { countOf } from "./tables.js"
import { constant, type Emit, emit, type Piece, piece, type Place, type Program, type Sampling } from "./wgsl.js"

/** A cast that nothing checks. The types of the public API say what may stand where, and the objects behind them do not. */
export const cast = <A>(value: unknown) => value as A

// ---- What a declaration is, behind its type

export interface ImageNode { readonly kind: "image"; readonly options: ImageOptions; readonly size?: Size | undefined }
export interface MeshNode { readonly kind: "mesh"; readonly corners: Corners; readonly data: MeshData | undefined }
export interface ListField { readonly kind: "list"; readonly fields: Fields; readonly from: (thing: never) => Row<Fields> }
export interface EyeField { readonly kind: "eye"; readonly options: EyeOptions }
export interface TableField { readonly kind: "table"; readonly fields: Group }
/** A list, with the name that `given` has for it. */
export interface ListNode extends ListField {
  readonly id: string
  readonly name: string
  /** The numbers of a row: its own, and which layer each of its images is. */
  readonly layout: Layout
  readonly count: Emit
}
export interface NumberNode extends Emit { readonly kind: "number"; readonly cell: Cell; readonly given: GivenNode }
/** Rows that a shader makes. */
export interface MadeNode {
  readonly kind: "rows"
  readonly id: string
  readonly name: string
  readonly fields: Group
  /** The numbers of a row, and behind them whether there is one, as 1 or 0. */
  readonly layout: Layout
  readonly there: Cell
  readonly many: number | NumberNode
  readonly make: Author
  readonly read: Readonly<Record<string, Emit>>
  readonly before: Readonly<Record<string, Emit>>
}
export interface TableNode extends TableField {
  readonly name: string
  /** Of a row. Its numbers do not lie together, see `tableNode`, so only the order and the size of its cells count. */
  readonly layout: Layout
  readonly count: NumberNode
  readonly read: Readonly<Record<string, Emit>>
}
export interface EyeNode extends EyeField, Emit {
  readonly id: string
  readonly name: string
  readonly at: Emit
  readonly size: Emit
  readonly toward: Emit
  readonly project: Emit
  readonly away: Emit
  readonly point: Emit
  readonly moved: Emit
  readonly shift: Emit
  readonly lit: Emit
}
export interface PaintNode extends Emit {
  readonly kind: "paint"
  readonly id: string
  readonly options: PaintOptions
  readonly before: Emit
}
/** The soft light around what is brighter than 1 in an image. */
export interface BlurNode extends Emit { readonly kind: "blur"; readonly id: string; readonly of: SourceNode }
/** Whatever the renderer paints an image of. */
export type SourceNode = EyeNode | PaintNode | BlurNode

/** One mesh for all rows, given once or by the page, or the name of the field in which each row has its own. */
export type Shape =
  | { readonly from: "code"; readonly corners: Corners; readonly data: MeshData }
  | { readonly from: "given"; readonly corners: Corners; readonly name: string; readonly mesh: GivenMesh }
  | { readonly from: "row"; readonly corners: Corners; readonly name: string }
interface GivenMesh { readonly kind: "given mesh"; readonly name: string; readonly corners: Corners }

type Author = (use: never) => Wgsl
export interface ThingNode {
  readonly each: ListNode | MadeNode | undefined
  readonly shape: Shape
  readonly carry: Group
  readonly blend: Blend | undefined
  readonly sides: "both" | undefined
  readonly above: number
  readonly moves: number | "anywhere"
  readonly corner: Author | undefined
  readonly holes: Author | undefined
  readonly color: Author
}

export interface GivenNode {
  readonly layout: Layout
  /** Where in the data of a picture each number is. */
  readonly numbers: readonly {
    readonly cell: Cell
    readonly of: string
    readonly key?: string
    /** Finds the number out of what the page gives, such as how many rows there are. */
    readonly counts?: (value: unknown) => number
  }[]
  readonly eyes: readonly EyeNode[]
  /** The lists, tables, images, meshes and eyes that were declared with it, each with its name. */
  readonly names: ReadonlyMap<unknown, string>
}
export type Sees = readonly (ThingNode | readonly ThingNode[])[]
export interface PictureNode {
  readonly given: GivenNode
  readonly sees: Readonly<Record<string, Sees>>
  readonly show: SourceNode
}

const world = Symbol("given")
let ids = 0
const idOf = (name: string) => tidy(name, ++ids)

// ---- What a shader reads

/** The three holes of an image: one place of it, one pixel, and how large it is. `layer` is the one in a list's images. */
function image(id: string, how: Sampling, place: Place, layer?: string) {
  const read = (program: Program) => program.bind(`${id}_`, `var $: ${layer ? "texture_2d_array" : "texture_2d"}<f32>`, place)
  const index = layer ? `, ${layer}` : "", key = `${id}${index}`
  return Object.assign(emit(program => {
    const texture = read(program)
    const sampler = program.bind(`${how.replace(" ", "_")}_`, "var $: sampler", { of: "sampler", how })
    // Only a pixel knows how far apart its neighbors are on the image, so only there the size that fits is chosen.
    const sample = program.stage === "fragment" && place.of !== "source" && place.of !== "before"
      ? `textureSample(${texture}, ${sampler}, uv${index})` : `textureSampleLevel(${texture}, ${sampler}, uv${index}, 0.)`
    return program.help(`${key} look`, id, name => `fn ${name}(uv: vec2f) -> vec4f { return ${sample}; }`)
  }), {
    pixel: emit(program => {
      const texture = read(program)
      return program.help(`${key} pixel`, id, name =>
        `fn ${name}(at: vec2u) -> vec4f { return textureLoad(${texture}, at${index}, 0); }`)
    }),
    size: emit(program => `vec2f(textureDimensions(${read(program)}))`)
  })
}
const sampling = ({ pixels, tiles }: ImageOptions): Sampling => `${pixels ? "hard" : "soft"}${tiles ? " tiles" : ""}`

/** What a shader calls the numbers and images of the row that it has in the variable `row`. */
export function rowHandles(list: ListNode | MadeNode, row: string) {
  return Object.fromEntries(list.layout.cells.map(({ name, member }) => {
    const field = cast<Kind | ImageNode>(list.fields[name])
    if (list.kind === "rows" || typeof field === "string") return [name, emit(() => `${row}.${member}`)]
    return [name, image(`${list.id}_${member}`, sampling(field.options), { of: "images", list, field: name }, `${row}.${member}`)]
  }))
}
/** The type of the rows of a list and the array that they are in. */
export function rowsIn(program: Program, list: ListNode | MadeNode) {
  const type = program.struct(`Row_${list.id}`, list.layout.text)
  return [type, program.bind(`${list.id}_rows`, `var<storage, read> $: array<${type}>`, { of: "rows", list })] as const
}

/** The rows as they were in the last picture. Behind each row of a list is whether there was one, which made rows know themselves. */
function pastRowsIn(program: Program, list: ListNode | MadeNode) {
  const row = program.struct(`Row_${list.id}`, list.layout.text)
  const type = list.kind === "rows" ? row : program.struct(`Past_${list.id}`, `row: ${row}, @size(${besides * 4}) there: u32`)
  return program.bind(`${list.id}_past`, `var<storage, read> $: array<${type}>`, { of: "past rows", list })
}
/** How many numbers `there` takes behind a row, so that the next row begins where a row can begin. */
export const besides = 4

/**
 * `(number of a row) -> row`, for a shader with a past. The past has each row at the number that it has now. One that is new is
 * what it is now, and so is all that it reads but the eye: before it was there, its numbers may make no sense, like an age
 * below 0.
 */
export const rowIn = (program: Program, list: ListNode | MadeNode) => program.help(`${list.id} row`, `${list.id}_row`, name => {
  const [type, rows] = rowsIn(program, list), past = pastRowsIn(program, list)
  const [known, was] = list.kind === "rows" ? [wasIn(past, list), `${past}[i]`] : [`${past}[i].there == 1u`, `${past}[i].row`]
  return `fn ${name}(i: u32) -> ${type} {
  if (past_ == 1u) { if (${known}) { return ${was}; } then_ = 0u; }
  return ${rows}[i];
}`
})
/** Whether there was a row `i` in the last picture. */
const wasIn = (past: string, { there }: MadeNode) => `i < arrayLength(&${past}) && ${past}[i].${there.member} > 0.`

/** What a number or an eye is read as in a shader with a past. With `either` it follows `then_` or `past_`, see `Program`. */
type When = "now" | "past" | "either"
const both = (program: Program, name: string, space: string, type: string, place: Place, when: When, either: "past_" | "then_") =>
  `${program.bind(name, `var<${space}> $: array<${type}, 2>`, place)}[${when === "now" ? 0 : when === "past" ? 1 : either}]`

export function numberIn(program: Program, { given, cell: { member } }: NumberNode, when: When = "either") {
  const place = { of: "world", given } as const
  program.binds.numbers.add(member)
  program.struct("World_", given.layout.text)
  if (!program.past) return `${program.bind("world_", "var<storage, read> $: World_", place)}.${member}`
  program.binds.pastNumbers.add(member)
  return `${both(program, "world_", "storage, read", "World_", place, when, "then_")}.${member}`
}

/** `toward` ends in 1 for a sun. `size` is in pixels, and behind it is the shift, see `shiftIn`. */
export function lookIn(program: Program, eye: EyeNode, when: When = "either") {
  const place = { of: "look", eye } as const, name = `${eye.id}_look`
  program.struct("Eye_", "clip: mat4x4f, at: vec4f, toward: vec4f, size: vec4f")
  if (!program.past) return program.bind(name, "var<uniform> $: Eye_", place)
  program.binds.pastEyes.add(eye)
  return both(program, name, "uniform", "Eye_", place, when, "past_")
}
/** How far the image of an eye is shifted in this picture, as a `uv`. What would be at `u` is at `u + shift`. */
export function shiftIn(program: Program, eye: EyeNode) {
  program.binds.shifts.add(eye)
  return `${lookIn(program, eye, "now")}.size.zw`
}
/** What `backOf` works out. */
function backIn(program: Program, eye: EyeNode) {
  program.struct("Back_", "way: mat4x4f, sky: mat3x3f")
  return program.bind(`${eye.id}_back`, "var<uniform> $: Back_", { of: "back", eye })
}

/** Whether an image has four places in each pixel. What it knows of a pixel besides the color is that of the first one. */
export const isSmooth = ({ options }: EyeField) => (options.edges ?? "smooth") === "smooth"

export const isShifting = ({ options }: EyeField) => options.edges === "shifting"

const textureOf = (program: Program, eye: EyeNode, of: "depth" | "behind" | "motion") => {
  const kind = isSmooth(eye) ? "multisampled_2d" : "2d"
  return program.bind(`${eye.id}_${of}`, `var $: ${of === "motion" ? `texture_${kind}<f32>` : `texture_depth_${kind}`}`, { of, eye })
}
/** `(uv) -> vec2f`, the middle of the pixel that it lies in. */
const middleIn = (program: Program, eye: EyeNode) => program.help(`${eye.id} middle`, `${eye.id}_middle`, name => {
  const look = lookIn(program, eye, "now")
  return `fn ${name}(uv: vec2f) -> vec2f { return clamp(floor(uv * ${look}.size.xy), vec2f(0.), ${look}.size.xy - 1.) + .5; }`
})
/** `(middle of a pixel) -> vec2f`, the place in the lens that it shows. */
const lensIn = (program: Program, eye: EyeNode) => program.help(`${eye.id} lens`, `${eye.id}_lens`, name => {
  const uv = `middle / ${lookIn(program, eye, "now")}.size.xy${isShifting(eye) ? ` - ${shiftIn(program, eye)}` : ""}`
  return `fn ${name}(middle: vec2f) -> vec2f { return (${uv}) * vec2f(2., -2.) + vec2f(-1., 1.); }`
})
/**
 * `(middle of a pixel) -> vec3f`, the way from an eye to what it sees there. It is worked out around the eye, because far
 * from the origin a place in the world is too rough for that.
 */
const seenIn = (program: Program, eye: EyeNode, of: "depth" | "behind") => program.help(`${eye.id} ${of}`, `${eye.id}_seen`, name => {
  const way = `${backIn(program, eye)}.way`
  return `fn ${name}(middle: vec2f) -> vec3f {
  let lens = ${lensIn(program, eye)}(middle); let depth = textureLoad(${textureOf(program, eye, of)}, vec2i(middle), 0);
  if (depth > 0.) { let q = ${way} * vec4f(lens, depth, 1.); return q.xyz / q.w; }
  let near = ${way} * vec4f(lens, 1., 1.); let far = ${way} * vec4f(lens, 0., 1.);
  return near.xyz / near.w + 1e9 * normalize(far.xyz * near.w - near.xyz * far.w);
}`
})
/** `(uv, point) -> f32`, how far behind a point the eye sees the next thing that lets nothing through. */
export const behindIn = (program: Program, eye: EyeNode) => program.help(`${eye.id} how far behind`, `${eye.id}_far`, name =>
  `fn ${name}(uv: vec2f, p: vec3f) -> f32 {
  return distance(${seenIn(program, eye, "behind")}(${middleIn(program, eye)}(uv)), p - ${lookIn(program, eye, "now")}.at.xyz);
}`)

/** `(x, y and w in the lens now, and before) -> vec2f`, how far that is on the image. What was behind the eye has not moved. */
const wayIn = (program: Program) => program.help("moved", "moved", name => `fn ${name}(now: vec3f, was: vec3f) -> vec2f {
  return select((now.xy / now.z - was.xy / was.z) * vec2f(.5, -.5), vec2f(0.), was.z <= 0.);
}`)
/** `(middle of a pixel) -> vec2f`, how far something very far away has moved there. */
const skyIn = (program: Program, eye: EyeNode) => program.help(`${eye.id} sky`, `${eye.id}_sky`, name => `fn ${name}(middle: vec2f) -> vec2f {
  let lens = vec3f(${lensIn(program, eye)}(middle), 1.);
  return ${wayIn(program)}(lens, ${backIn(program, eye)}.sky * lens);
}`)
/**
 * `(clip now, clip before, middle of the pixel) -> vec2f`, what an image of motion holds: how much further a thing has moved
 * than what is very far away. So an image of nothing is all 0, and a thing with `"over"` can blend its own in.
 */
export const motionIn = (program: Program, eye: EyeNode) => program.help(`${eye.id} motion`, `${eye.id}_motion`, name =>
  `fn ${name}(now: vec4f, was: vec4f, middle: vec2f) -> vec2f { return ${wayIn(program)}(now.xyw, was.xyw) - ${skyIn(program, eye)}(middle); }`)

function eyeNode({ options }: EyeField, name: string): EyeNode {
  const id = idOf(name)
  const helper = (what: string, write: (look: string, program: Program) => string, when?: When) => emit(program =>
    program.help(`${id} ${what}`, `${id}_${what}`, name => `fn ${name}${write(lookIn(program, node, when), program)}`))
  const node: EyeNode = {
    kind: "eye", options, id, name,
    ...image(id, options.edges === "hard" ? "hard" : "soft", { of: "source", get source() { return node } }),
    size: emit(program => `${lookIn(program, node)}.size.xy`),
    toward: helper("toward", look => `(p: vec3f) -> vec3f {
  return select(normalize(${look}.at.xyz - p), ${look}.toward.xyz, ${look}.toward.w > 0.);
}`),
    project: helper("project", look => `(p: vec3f) -> vec3f {
  let q = ${look}.clip * vec4f(p, 1.);
  return vec3f(q.xy / q.w * vec2f(.5, -.5) + .5, distance(p, ${look}.at.xyz));
}`),
    // Images are those of this picture, also for a corner in the last one.
    away: helper("away", (_, program) =>
      `(uv: vec2f) -> f32 { return length(${seenIn(program, node, "depth")}(${middleIn(program, node)}(uv))); }`, "now"),
    point: helper("point", (look, program) =>
      `(uv: vec2f) -> vec3f { return ${look}.at.xyz + ${seenIn(program, node, "depth")}(${middleIn(program, node)}(uv)); }`, "now"),
    moved: helper("moved", (_, program) => `(uv: vec2f) -> vec2f {
  let middle = ${middleIn(program, node)}(uv);
  return textureLoad(${textureOf(program, node, "motion")}, vec2i(middle), 0).xy + ${skyIn(program, node)}(middle);
}`, "now"),
    shift: emit(program => shiftIn(program, node)),
    // What stands still and what moves are in two maps. Gathered before they are smoothed, they look like one.
    lit: helper("lit", (look, program) => {
      const [still, moving] = (["still", "moving"] as const).map(of =>
        program.bind(`${id}_${of}`, "var $: texture_depth_2d", { of, eye: node }))
      const compare = program.bind("compare_", "var $: sampler_comparison", { of: "sampler", how: "compare" })
      return `(p: vec3f, n: vec3f) -> f32 {
  let across = length(vec3f(${look}.clip[0].x, ${look}.clip[1].x, ${look}.clip[2].x));
  let texel = 2. * (${look}.clip * vec4f(p, 1.)).w / (across * ${look}.size.x);
  let q = ${look}.clip * vec4f(p + n * texel * 1.5, 1.);
  let at = vec3f(q.xy / q.w * vec2f(.5, -.5) + .5, q.z / q.w);
  if (q.w <= 0. || any(at != saturate(at))) { return 1.; }
  let near = min(
    textureGatherCompare(${still}, ${compare}, at.xy, at.z + .0005), textureGatherCompare(${moving}, ${compare}, at.xy, at.z + .0005)
  );
  let part = fract(at.xy * ${look}.size.xy - .5);
  return mix(mix(near.w, near.z, part.x), mix(near.x, near.y, part.x), part.y);
}`
    }, "now"),
    at: emit(program => `${lookIn(program, node)}.at.xyz`)
  }
  return node
}

/**
 * A stage may read only a few buffers, so a table is one, however many fields it has: all rows of the first field, then all of
 * the second. Where a field starts follows from how many rows there are.
 */
function tableNode({ fields }: TableField, name: string, count: NumberNode): TableNode {
  const id = idOf(name), layout = layoutOf(fields)
  let before = 0
  const read = Object.fromEntries(layout.cells.map(({ name, member, kind, size }) => {
    const { wgsl } = kinds[kind], start = before
    before += size
    return [name, emit(program => program.help(`${id} ${name}`, `${id}_${member}`, name => {
      const from = (when: "past" | "now") => {
        const of = when === "past" ? "past table" : "table"
        const numbers = program.bind(`${id}_${of.replace(" ", "_")}`, "var<storage, read> $: array<u32>", { of, table: node })
        const many = numberIn(program, count, when)
        const four = (from: number) =>
          Array.from({ length: Math.min(size, 4) }, (_, i) => `${numbers}[at + ${from + i}u]`).join(", ")
        const value = size === 1 ? `bitcast<${wgsl}>(${four(0)})` : size <= 4 ? `bitcast<${wgsl}>(vec${size}u(${four(0)}))`
          : `${wgsl}(${[0, 4, 8, 12].map(from => `bitcast<vec4f>(vec4u(${four(from)}))`).join(", ")})`
        return `if (i < ${many}) { let at = ${many} * ${start}u + i * ${size}u; return ${value}; }`
      }
      // A row that was not there has not moved.
      const past = program.past ? `if (then_ == 1u) { ${from("past")} }\n  ` : ""
      return `fn ${name}(i: u32) -> ${wgsl} {\n  ${past}${from("now")}\n  return ${wgsl}();\n}`
    }))]
  }))
  const node: TableNode = { kind: "table", fields, name, layout, count, read }
  return node
}

// ---- What the public functions make

const fieldKinds: ReadonlySet<unknown> = new Set(["list", "table", "image", "mesh", "eye"])
/** A group may have a number called `kind`, but its kind is none of these. */
const isGroup = (value: Declared[string]): value is Group =>
  typeof value === "object" && !fieldKinds.has(cast<{ readonly kind: unknown }>(value).kind)

export function given(declared: Declared) {
  const numbers: Omit<GivenNode["numbers"][number], "cell">[] = []
  const kindsOf: Record<string, Kind> = {}
  const names = new Map<unknown, string>()
  const eyes: EyeNode[] = []
  const number = (kind: Kind, from: typeof numbers[number]): NumberNode => {
    const key = `${numbers.push(from) - 1} ${from.of}${from.key === undefined ? "" : `_${from.key}`}`
    kindsOf[key] = kind
    const one: NumberNode = {
      kind: "number", get cell() { return cellOf(node.layout, key)! }, get given() { return node }, emit: program => numberIn(program, one)
    }
    return one
  }
  const handles = Object.entries(declared).map(([name, value]): [string, unknown] => {
    if (typeof value === "string") return [name, number(value, { of: name })]
    if (isGroup(value)) {
      return [name, Object.fromEntries(Object.entries(value).map(([key, kind]) => [key, number(kind, { of: name, key })]))]
    }
    const field = cast<ListField | TableField | ImageNode | MeshNode | EyeField>(value)
    switch (field.kind) {
      case "list": {
        const layout = layoutOf(Object.fromEntries(Object.entries(field.fields).flatMap(([key, one]) =>
          typeof one === "string" ? [[key, one]] : cast<ImageNode | MeshNode>(one).kind === "image" ? [[key, "u32"]] : [])))
        const counts = (things: unknown) => cast<readonly unknown[] | null>(things)?.length ?? 0
        const list: ListNode = { ...field, id: idOf(name), name, layout, count: number("u32", { of: name, counts }) }
        names.set(list, name)
        return [name, list]
      }
      case "table": {
        const counts = (data: unknown) => countOf(field, name, cast<TableData | null>(data))
        const table = tableNode(field, name, number("u32", { of: name, counts }))
        names.set(table, name)
        return [name, table]
      }
      case "image": {
        // The same declaration may stand in `given` twice, so each place gets a node of its own.
        const node: ImageNode = { ...field }
        names.set(node, name)
        return [name, image(idOf(name), sampling(field.options), { of: "image", image: node })]
      }
      case "mesh": {
        const node: GivenMesh = { kind: "given mesh", name, corners: field.corners }
        names.set(node, name)
        return [name, node]
      }
      case "eye": {
        const node = eyeNode(field, name)
        names.set(node, name)
        eyes.push(node)
        return [name, node]
      }
      default: {
        const never: never = field
        throw new TypeError(`${JSON.stringify(name)} is nothing to declare: ${JSON.stringify(never)}`)
      }
    }
  })
  const layout = layoutOf(kindsOf)
  const node: GivenNode = { layout, numbers: numbers.map((one, i) => ({ ...one, cell: layout.cells[i]! })), eyes, names }
  return { ...Object.fromEntries(handles), [world]: node }
}

export const list = (fields: Fields, from: ListField["from"] = thing => thing): ListField => ({ kind: "list", fields, from })

/** No field has this name. */
const hidden = "\0there"
/**
 * Behind the last row its buffer is all 0, and so is a row that is not there. So whoever reads one only has to look out for
 * the end of the buffer.
 */
export function rows({ name, fields, many, make }: RowsOptions<Fields & Group>): MadeNode {
  const count = cast<number | NumberNode>(many), what = `The rows ${JSON.stringify(name)}`
  if (typeof count === "number" ? !(Number.isInteger(count) && count >= 0) : count?.kind !== "number" || count.cell.kind !== "u32") {
    throw new TypeError(`${what} need a whole number for \`many\`, or a "u32" out of \`given\``)
  }
  const id = idOf(name), layout = layoutOf({ ...fields, [hidden]: "f32" }), cells = layout.cells.slice(0, -1)
  const reads = (what: string, write: (program: Program, member: string) => string) =>
    Object.fromEntries(cells.map(({ name, member, kind }) => {
      const { wgsl } = kinds[kind]
      return [name, emit(program => program.help(`${id} ${what} ${name}`, `${id}_${what}_${member}`, name =>
        `fn ${name}(i: u32) -> ${wgsl} { ${write(program, member)} return ${wgsl}(); }`))]
    }))
  const from = (rows: string, member: string) => `if (i < arrayLength(&${rows})) { return ${rows}[i].${member}; }`
  const node: MadeNode = {
    kind: "rows", id, name, fields, layout, there: cellOf(layout, hidden)!, many: count, make,
    read: reads("read", (program, member) => {
      const past = program.past && pastRowsIn(program, node), now = from(rowsIn(program, node)[1], member)
      return past ? `if (then_ == 1u && ${wasIn(past, node)}) { return ${past}[i].${member}; } ${now}` : now
    }),
    before: reads("before", (program, member) => from(pastRowsIn(program, node), member))
  }
  return node
}

export function mesh(corners: Corners, data?: MeshData): MeshNode {
  for (const [name, kind] of Object.entries(corners)) {
    if (!kinds[kind].vertex) throw new TypeError(`A corner has no room for a ${kind}, which ${JSON.stringify(name)} is`)
  }
  return { kind: "mesh", corners, data }
}

export function paint(options: PaintOptions): PaintNode {
  const id = idOf(options.name)
  const node: PaintNode = {
    kind: "paint", options, id, ...image(id, "soft", { of: "source", get source() { return node } }),
    before: image(`${id}_before`, "soft", { of: "before", get source() { return node } })
  }
  return node
}

const code = (text: string) => piece([text], [])
/** Leaves light alone up to .8, and bends what is brighter towards white, so that it ends below 1. */
const shown = code(`fn shown(light: vec3f) -> vec3f {
  let peak = max(light.r, max(light.g, light.b));
  if (peak < .8) { return light; }
  let less = 1. - .04 / (peak - .6);
  return mix(light * less / peak, vec3f(less), 1. - 1. / (.15 * (peak - less) + 1.));
}`)
export function glow(of: SourceNode, strength: number): PaintNode {
  const id = idOf("light")
  const light: BlurNode = { kind: "blur", id, of, ...image(id, "soft", { of: "source", get source() { return light } }) }
  return paint({
    name: "glow",
    color: ({ uv }) => cast(piece(
      ["\n  let seen = ", "(", ");\n  return vec4f(", "(max(seen.rgb, vec3f(0.)) + ", "(", ").rgb * ", "), seen.a);"],
      [of, uv, shown, light, uv, constant(strength)]
    ))
  })
}

export function sum(list: ListNode, takes: Group, body: (use: never) => Wgsl): Emit {
  const { cells } = layoutOf(takes)
  const at = cellOf(list.layout, "at")!.member, reach = cellOf(list.layout, "reach")!.member
  const key = {}
  // It adds up the rows of this picture, also for a corner in the last one. The rows of that one would need a second grid.
  return emit(program => program.help(key, `sum_${list.id}`, name => {
    const [type, rows] = rowsIn(program, list)
    const grid = program.bind(`${list.id}_cells`, "var<storage, read> $: array<u32>", { of: "cells", list })
    const takes = ["at: vec3f", ...cells.map(({ member, kind }) => `${member}: ${kinds[kind].wgsl}`)].join(", ")
    const has = program.struct(`Has_${name}`, takes)
    const use = {
      ...Object.fromEntries(cells.map(cell => [cell.name, emit(() => `${name}_has.${cell.member}`)])),
      each: rowHandles(list, `${name}_row`), at: emit(() => `${name}_has.at`)
    }
    const one = program.body(cast<Piece>(body(cast(use))))
    return `var<private> ${name}_row: ${type};
var<private> ${name}_has: ${has};
fn ${name}_one() -> vec3f { ${one} }
fn ${name}(${takes}) -> vec3f {
  var total = vec3f(0.);
  let low = bitcast<vec3f>(vec3u(${grid}[0], ${grid}[1], ${grid}[2]));
  let wide = bitcast<vec3f>(vec3u(${grid}[3], ${grid}[4], ${grid}[5]));
  let many = vec3i(vec3u(${grid}[6], ${grid}[7], ${grid}[8]));
  if (many.x == 0) { return total; }
  let cell = vec3i(clamp(floor((at - low) / wide), vec3f(0.), vec3f(many - 1)));
  let k = ${head} + cell.x + many.x * (cell.y + many.y * cell.z);
  ${name}_has = ${has}(${["at", ...cells.map(cell => cell.member)].join(", ")});
  for (var i = ${grid}[k]; i < ${grid}[k + 1]; i++) {
    ${name}_row = ${rows}[${grid}[i]];
    if (distance(at, ${name}_row.${at}) < ${name}_row.${reach}) { total += ${name}_one(); }
  }
  return total;
}`
  }))
}

export type ThingOptions = Partial<Omit<ThingNode, "shape" | "color">> & Pick<ThingNode, "color"> & {
  readonly shape: string | GivenMesh | MeshNode
}
function shapeOf(shape: ThingOptions["shape"], each: ThingNode["each"]): Shape {
  if (typeof shape === "string") {
    const { corners } = cast<MeshNode>(each?.fields[shape])
    return { from: "row", name: shape, corners }
  }
  if (shape.kind === "given mesh") return { from: "given", name: shape.name, corners: shape.corners, mesh: shape }
  if (!shape.data) throw new TypeError("The mesh of a thing has no numbers. Give them to `Gpu.mesh`, or declare it in `given`")
  return { from: "code", corners: shape.corners, data: shape.data }
}
export function thing({ each, shape, carry = {}, blend, sides, above = 0, moves = 0, corner, holes, color }: ThingOptions): ThingNode {
  if (blend === "over" && each?.kind === "rows") {
    throw new TypeError(`The rows ${JSON.stringify(each.name)} would have to be sorted far to near for "over". Use "add", or a list`)
  }
  if (blend === "over" && typeof shape === "string") {
    throw new TypeError("A thing with \"over\" is painted far to near in one go, so it needs one mesh for all rows")
  }
  if (!Number.isInteger(above) || above < 0 || above > 8) {
    throw new RangeError(`\`above\` counts steps, a whole number from 0 to 8, and this is ${above}. It is no length`)
  }
  return { each, shape: shapeOf(shape, each), carry, blend, sides, above, moves, corner, holes, color }
}

export const picture = (options: Omit<PictureNode, "given"> & { readonly given: object }): PictureNode =>
  ({ ...options, given: cast<{ readonly [world]: GivenNode }>(options.given)[world] })
