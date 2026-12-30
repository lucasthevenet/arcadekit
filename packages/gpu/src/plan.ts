import type { Wgsl } from "./types.js"
import {
  behindIn, type BlurNode, cast, type EyeNode, type GivenNode, isShifting, isSmooth, lookIn, type MadeNode, motionIn, numberIn,
  type PaintNode, type PictureNode, rowHandles, rowIn, rowsIn, type Sees, shiftIn, type SourceNode, type ThingNode
} from "./declare.js"
import { cellOf, isWhole, kinds, layoutOf } from "./kinds.js"
import type { Paper } from "./memory.js"
import { Binds, cover, emit, group, type Piece, type Place, Program, type Shader, side } from "./wgsl.js"

/** A shader with all that it reads. */
export interface Drawing {
  /** For errors. */
  readonly what: string
  readonly vertex: Shader
  /** A map of shadows needs none, unless a thing has holes. */
  readonly fragment: Shader | undefined
  readonly binds: Binds
}
export interface ThingDrawing extends Drawing {
  readonly thing: ThingNode
  /** Whether the card lists the rows of each mesh apart, and each draw says where its own begin. */
  readonly apart: boolean
}
export interface Making {
  readonly what: string
  readonly rows: MadeNode
  readonly shader: Shader
  readonly binds: Binds
}
/**
 * Things that an eye paints in one go. With `sorted`, their rows are painted far to near, whatever thing they belong to, and
 * otherwise one thing after the other.
 */
export interface Layer { readonly sorted: boolean; readonly draws: readonly ThingDrawing[] }
/** What has to be painted for a picture. */
export type Step =
  /** The first layer has all that lets nothing through. */
  | { readonly kind: "eye"; readonly eye: EyeNode; readonly paper: Paper; readonly layers: readonly Layer[] }
  /** `before` says whether it reads what it was in the last picture. */
  | { readonly kind: "paint"; readonly paint: PaintNode; readonly draw: Drawing; readonly before: boolean }
  | { readonly kind: "blur"; readonly blur: BlurNode }
/** A picture as the card has to do it, on whatever device. */
export interface Plan {
  readonly given: GivenNode
  /** Each comes after what it reads, and all rows are made before anything is painted. */
  readonly makes: readonly Making[]
  readonly steps: readonly Step[]
  readonly show: SourceNode
}

const body = (program: Program, write: (use: never) => Wgsl, use: object) => program.body(cast<Piece>(write(cast(use))))
const name = (text: string) => emit(() => text)
const list = (parts: readonly string[]) => parts.join(", ")

function turned(each: ThingNode["each"]) {
  const cell = (name: string) => each && cellOf(each.layout, name)
  const at = cell("at"), turn = cell("turn"), size = cell("size")
  const angle = `let c = cos(row_.${turn?.member}); let s = sin(row_.${turn?.member});
  return vec3f(p.x * c + p.z * s, p.y, p.z * c - p.x * s);`
  const quat = `let q = row_.${turn?.member};
  return p + 2. * cross(q.xyz, cross(q.xyz, p) + q.w * p);`
  return {
    /** A direction across the surface keeps its angle to it when the size is not the same along each side. */
    normal: (n: string) => size?.kind === "vec3f"
      ? `normalize(turn_(${n} * row_.${size.member}.yzx * row_.${size.member}.zxy))` : `turn_(${n})`,
    text: `fn turn_(p: vec3f) -> vec3f {
  ${!turn ? "return p;" : turn.kind === "angle" ? angle : quat}
}
fn place_(p: vec3f) -> vec3f { return turn_(p${size ? ` * row_.${size.member}` : ""})${at ? ` + row_.${at.member}` : ""}; }`
  }
}

/** The shader of one thing in one eye. Unless it is `colored`, it is for a map of shadows. */
function drawThing(thing: ThingNode, eye: EyeNode, colored: boolean, motion: boolean, apart: boolean, what: string): ThingDrawing {
  const { each, shape: { corners }, above, blend, sides } = thing
  // What only shines or darkens leaves the motion of what is behind it alone.
  const traced = motion && (!blend || blend === "over")
  const binds = new Binds(), vertex = new Program(binds, "vertex", traced), fragment = new Program(binds, "fragment")
  const mesh = layoutOf(corners), carry = layoutOf(thing.carry), normal = cellOf(mesh, "normal")
  const placing = turned(each)
  /** What a pixel reads of the mesh, which then has to come along from the corners. */
  const read = new Set<string>()
  let bends = false
  const handles = {
    each: each ? rowHandles(each, "row_") : {},
    carry: Object.fromEntries(carry.cells.map(cell => [cell.name, name(`carry_.${cell.member}`)])),
    eye: eye.at
  }
  const inPixel = {
    ...handles, normal: name("normal_"), at: name("at_"), way: name("way_"), away: name("away_"), uv: name("uv_"),
    mesh: Object.fromEntries(mesh.cells.map(cell => [cell.name, emit(() => {
      read.add(cell.member)
      return `mesh_.${cell.member}`
    })]))
  }
  const inCorner = {
    ...handles, place: name("place_"), turn: name("turn_"),
    normal: emit(() => { bends = true; return "normal_" }),
    mesh: Object.fromEntries(mesh.cells.map(cell => [cell.name, name(`mesh_.${cell.member}`)]))
  }
  const inColor = { ...inPixel, ...blend && { behind: emit(program => `${behindIn(program, eye)}(uv_, at_)`) } }
  const paints = [
    ...thing.holes ? [`fn holes_() -> bool { ${body(fragment, thing.holes, inPixel)} }`] : [],
    ...colored ? [`fn color_() -> ${blend ? "vec4f" : "vec3f"} { ${body(fragment, thing.color, inColor)} }`] : []
  ]
  const corner = thing.corner ? body(vertex, thing.corner, inCorner) : `return place_(mesh_.${cellOf(mesh, "position")!.member});`

  const wgsl = (cell: { readonly kind: keyof typeof kinds }) => kinds[cell.kind].wgsl
  const whole = (cell: { readonly kind: keyof typeof kinds }) => isWhole(cell.kind) ? "@interpolate(flat) " : ""
  const comes = mesh.cells.filter(cell => read.has(cell.member))
  const between = `struct Between_ { @builtin(position) clip: vec4f, ${list([
    "at: vec3f", ...normal || bends ? ["normal: vec3f"] : [], ...each ? ["@interpolate(flat) index: u32"] : [],
    ...comes.map(cell => `${whole(cell)}mesh_${cell.member}: ${wgsl(cell)}`),
    ...carry.cells.map(cell => `${whole(cell)}carry_${cell.member}: ${wgsl(cell)}`), ...traced ? ["now: vec4f", "was: vec4f"] : []
  ].map((member, i) => `@location(${i}) ${member}`))} }`
  const row = (program: Program, index: string) => {
    if (!each) return ["", ""]
    const [type, rows] = rowsIn(program, each)
    return [`var<private> row_: ${type};`, `row_ = ${program.past ? `${rowIn(program, each)}(${index})` : `${rows}[${index}]`};`]
  }
  const shared = `struct Mesh_ { ${mesh.text} }
struct Carry_ { ${carry.text} }
var<private> mesh_: Mesh_;
var<private> carry_: Carry_;
var<private> normal_: vec3f;
${between}`

  const seen = each && vertex.bind("seen_", "var<storage, read> $: array<u32>", { of: "own" })
  // The number of a copy begins at 0 in each draw, because not every card lets an order begin elsewhere.
  const copy = apart ? "first + copy" : "copy"
  const [vertexRow, vertexReads] = row(vertex, `${seen}[${copy}]`)
  const comesIn = [...mesh.cells.map((cell, i) => `@location(${i}) in_${i}: ${wgsl(cell)}`), ...apart ? [`@location(${mesh.cells.length}) first: u32`] : []]
  const starts = `${vertexReads}
  mesh_ = Mesh_(${list(mesh.cells.map((_, i) => `in_${i}`))});
  ${normal ? `normal_ = ${placing.normal(`mesh_.${normal.member}`)};` : traced ? "normal_ = vec3f();" : ""}`
  const clip = `${lookIn(vertex, eye)}.clip * vec4f(at, 1.)`
  // The past comes first, so whatever a corner leaves behind is what it is now. The mesh is the same both times: a new one
  // has corners of its own, and nobody knows which of the old ones they were.
  const before = `past_ = 1u; then_ = 1u;
  ${starts}
  var at = corner_();
  let was = ${clip};
  past_ = 0u; then_ = 0u;
  carry_ = Carry_();
  `
  const place = traced ? "now" : clip, shifts = colored && isShifting(eye)
  // Only what is painted is nearer or shifted. All that is worked out from a place stays exact.
  const near = colored && above ? `lift_(${place})` : place, shifted = shifts ? `shift_(${near})` : near
  const lift = colored && above
    ? [`fn lift_(at: vec4f) -> vec4f { return at + vec4f(0., 0., ${above}. * ${lookIn(vertex, eye)}.at.w, 0.); }`] : []
  const shift = shifts
    ? [`fn shift_(at: vec4f) -> vec4f { return vec4f(at.xy + ${shiftIn(vertex, eye)} * vec2f(2., -2.) * at.w, at.zw); }`] : []
  const vertexText = vertex.finish(shared, vertexRow!, placing.text, ...lift, ...shift, `fn corner_() -> vec3f { ${corner} }
@vertex fn main_(${list(comesIn)}, @builtin(instance_index) copy: u32) -> Between_ {
  ${traced ? before : ""}${starts}
  ${traced ? "" : "let "}at = corner_();${traced ? `\n  let now = ${clip};` : ""}
  return Between_(${list([
    shifted, "at", ...normal || bends ? ["normal_"] : [],
    ...each ? [`${seen}[${copy}]`] : [], ...comes.map(cell => `mesh_.${cell.member}`), ...carry.cells.map(cell => `carry_.${cell.member}`),
    ...traced ? ["now", "was"] : []
  ])});
}`)
  if (!paints.length) return { what, thing, apart, binds, vertex: vertexText, fragment: undefined }

  const [fragmentRow, fragmentReads] = row(fragment, "v.index")
  const look = lookIn(fragment, eye)
  // Across the image and down it, a triangle turns the same way for whoever looks at it.
  const facet = "normalize(cross(dpdy(v.at), dpdx(v.at)))"
  const smooth = sides === "both" ? "normalize(select(-v.normal, v.normal, front))" : "normalize(v.normal)"
  const result = blend === "multiply" ? "vec4f(mix(vec3f(1.), color.rgb, color.a), 1.)"
    : blend ? "vec4f(color.rgb * color.a, color.a)" : "vec4f(color, 1.)"
  const results = traced ? ["struct Painted_ { @location(0) color: vec4f, @location(1) motion: vec4f }"] : []
  const moved = traced && `vec4f(${motionIn(fragment, eye)}(v.now, v.was, v.clip.xy)${blend ? " * color.a, 0., color.a" : ", 0., 1."})`
  return {
    what, thing, apart, binds, vertex: vertexText,
    fragment: fragment.finish(shared, fragmentRow!, ...results, `var<private> at_: vec3f;
var<private> way_: vec3f;
var<private> away_: f32;
var<private> uv_: vec2f;`, ...paints, `
@fragment fn main_(v: Between_, @builtin(front_facing) front: bool)${traced ? " -> Painted_" : colored ? " -> @location(0) vec4f" : ""} {
  ${fragmentReads}
  ${comes.map(cell => `mesh_.${cell.member} = v.mesh_${cell.member};`).join(" ")}
  ${carry.cells.map(cell => `carry_.${cell.member} = v.carry_${cell.member};`).join(" ")}
  at_ = v.at;
  let way = v.at - ${look}.at.xyz;
  away_ = length(way);
  way_ = way / max(away_, 1e-6);
  uv_ = v.clip.xy / ${look}.size.xy;
  normal_ = ${normal ? smooth : facet};
  ${!normal && bends ? `if (any(v.normal != vec3f(0.))) { normal_ = ${smooth}; }` : ""}
  ${thing.holes ? "if (holes_()) { discard; }" : ""}
  ${colored ? `let color = color_();\n  return ${traced ? `Painted_(${result}, ${moved})` : result};` : ""}
}`)
  }
}

function drawPaint({ options, before }: PaintNode): Drawing {
  const binds = new Binds(), program = new Program(binds, "fragment")
  const color = body(program, options.color, { uv: name("uv_"), pixel: name("vec2u(pixel_)"), size: name("size_.xy"), before })
  program.bind("size_", "var<uniform> $: vec4f", { of: "own" })
  return {
    what: `The paint ${JSON.stringify(options.name)}`, binds, vertex: { code: cover, marks: [] },
    fragment: program.finish(`var<private> uv_: vec2f;
var<private> pixel_: vec2f;
fn color_() -> vec4f { ${color} }
@fragment fn main_(@builtin(position) at: vec4f) -> @location(0) vec4f {
  pixel_ = at.xy;
  uv_ = at.xy / size_.xy;
  return color_();
}`)
  }
}

function drawRows(rows: MadeNode): Making {
  const { layout, there, many, before, make, id } = rows
  const binds = new Binds(), program = new Program(binds, "compute"), what = `The rows ${JSON.stringify(rows.name)}`
  const cells = layout.cells.filter(cell => cell !== there), type = program.struct(`Row_${id}`, layout.text)
  const made = body(program, make, {
    index: name("index_"), row: Object.fromEntries(cells.map(({ name: field, member }) => [field, name(`row_.${member}`)])), before
  })
  const count = typeof many === "number" ? `${many}u` : numberIn(program, many)
  const all = program.bind("rows_", `var<storage, read_write> $: array<${type}>`, { of: "own" })
  return {
    what, rows, binds, shader: program.finish(`var<private> index_: u32;
var<private> row_: ${type};
fn make_() -> bool { ${made} }
@compute @workgroup_size(${group}) fn main_(@builtin(global_invocation_id) id: vec3u) {
  index_ = id.x + id.y * ${group * side}u;
  if (index_ >= ${count}) { return; }
  if (make_()) { row_.${there.member} = 1.; } else { row_ = ${type}(); }
  ${all}[index_] = row_;
}`)
  }
}

const reads = ({ binds }: Drawing, what: Place["of"]) => Array.from(binds.all.values()).some(({ place }) => place.of === what)
const drawings = (step: Step): readonly Drawing[] => step.kind === "eye" ? step.layers.flatMap(layer => layer.draws) : step.kind === "paint" ? [step.draw] : []
const places = (step: Step): readonly Place[] =>
  step.kind === "blur" ? [{ of: "source", source: step.blur.of }]
    : drawings(step).flatMap(({ binds }) => Array.from(binds.all.values(), bind => bind.place))

/**
 * What lets light through, in layers that are painted one after the other. Only the rows of a list that have a place can be
 * sorted. Whatever stands nowhere is a layer of its own, so it stays between what is listed before it and after it.
 */
function layersOf(sees: Sees): ThingNode[][] {
  const layers: ThingNode[][] = [[]]
  for (const one of sees) {
    if ("length" in one) {
      const inner = layersOf(one)
      if (inner.length) layers.push(...inner, [])
    } else if (one.blend) {
      if (one.each?.kind === "list" && cellOf(one.each.layout, "at")) layers.at(-1)!.push(one)
      else layers.push([one], [])
    }
  }
  return layers.filter(layer => layer.length)
}
/** Light that is only added comes out the same in any order, and so does shade. The card can then find out alone what is seen. */
const needsOrder = (layer: readonly ThingNode[]) => layer.some(({ blend }) => blend === "over" || blend !== layer[0]!.blend)

/** Write every shader of a picture and find the order in which its images are painted. */
export function planOf({ given, sees, show }: PictureNode): Plan {
  const steps = new Map<SourceNode, Step>()
  const begun = new Map<SourceNode, boolean>()
  /** Eyes of which somebody reads how far away things are, and how far they have moved. */
  const deep = new Set<EyeNode>(), moving = new Set<EyeNode>()
  const makes = new Map<MadeNode, Making>(), making = new Set<MadeNode>()
  const nameOf = (source: SourceNode) =>
    JSON.stringify(source.kind === "eye" ? source.name : source.kind === "paint" ? source.options.name : "glow")

  function writeEye(eye: EyeNode, map: boolean, motion: boolean): Step {
    const seen = sees[eye.name] ?? [], things = seen.flat()
    for (const { shape } of things) {
      if (shape.from === "given" && !given.names.has(shape.mesh)) throw foreign(`the mesh ${JSON.stringify(shape.name)}`)
    }
    const drawOf = (thing: ThingNode, sorted: boolean) => {
      const each = thing.each ? `for each of ${JSON.stringify(thing.each.name)}` : "of which there is one"
      return drawThing(thing, eye, !map, motion, !sorted && thing.shape.from === "row", `Thing ${things.indexOf(thing) + 1} that ${JSON.stringify(eye.name)} sees, ${each},`)
    }
    const layers = [things.filter(thing => !thing.blend), ...map ? [] : layersOf(seen)]
      .map((layer, i): Layer => {
        const sorted = i > 0 && needsOrder(layer)
        return { sorted, draws: layer.map(thing => drawOf(thing, sorted)) }
      })
    const behind = layers.some(({ draws }) => draws.some(draw => reads(draw, "behind")))
    const depth = map || deep.has(eye) ? "kept" : "thrown"
    return { kind: "eye", eye, layers, paper: { colors: !map, samples: !map && isSmooth(eye) ? 4 : 1, depth, behind, motion } }
  }
  function write(source: SourceNode, map: boolean): Step {
    switch (source.kind) {
      case "eye":
        return writeEye(source, map, false)
      case "paint": {
        const draw = drawPaint(source)
        return { kind: "paint", paint: source, draw, before: reads(draw, "before") }
      }
      case "blur":
        return { kind: "blur", blur: source }
      default: {
        const never: never = source
        throw new TypeError(`Unknown image ${JSON.stringify(never)}`)
      }
    }
  }
  function visit(source: SourceNode, map: boolean, of?: Place["of"]) {
    if (source.kind === "eye" && !given.names.has(source)) throw foreign(`the eye ${nameOf(source)}`)
    const before = begun.get(source)
    if (before !== undefined && before !== map) {
      throw new TypeError(`The eye ${nameOf(source)} is asked for light and also shown as an image. Declare two eyes`)
    }
    if (steps.has(source)) return
    if (before !== undefined) {
      const open = [...begun.keys()].filter(one => !steps.has(one))
      const circle = open.slice(open.indexOf(source)).map(nameOf)
      const says = circle.length > 1 ? `${circle.join(" and ")} read each other's image` : `${circle[0]} reads its own image`
      const hint = of === "depth" || of === "motion" ? ". What lets light through can ask with `behind` how far away the rest is" : ""
      throw new TypeError(`${says}. Declare two eyes, one that is read and one that reads${hint}`)
    }
    begun.set(source, map)
    const step = write(source, map)
    for (const place of places(step)) need(place, source)
    steps.set(source, step)
  }
  function make(rows: MadeNode) {
    if (makes.has(rows)) return
    if (making.has(rows)) {
      const open = [...making].filter(one => !makes.has(one)), circle = open.slice(open.indexOf(rows)).map(one => JSON.stringify(one.name))
      throw new TypeError(circle.length > 1 ? `The rows ${circle.join(" and ")} read each other, so none of them can be made first`
        : `The rows ${circle[0]} read themselves. What they were in the last picture is in \`before\``)
    }
    making.add(rows)
    const job = drawRows(rows)
    for (const { place } of job.binds.all.values()) need(place, rows)
    makes.set(rows, job)
  }
  /** See to it that what a shader reads is there before it runs. */
  function need(place: Place, by: SourceNode | MadeNode) {
    if (by.kind === "rows" && pictures.has(place.of)) {
      throw new TypeError(`The rows ${JSON.stringify(by.name)} read an image that this picture paints, and all rows are made before that. ` +
        "They can read what the page gives, and other rows")
    }
    switch (place.of) {
      case "world":
        if (place.given !== given) throw foreign("a number")
        break
      case "rows":
      case "past rows":
        if (place.list.kind === "list") {
          if (!given.names.has(place.list)) throw foreign(`the list ${JSON.stringify(place.list.name)}`)
        } else if (place.of === "rows" || by.kind !== "rows") make(place.list)
        else if (by !== place.list) {
          throw new TypeError(`Only the rows ${JSON.stringify(place.list.name)} themselves can read what they were before`)
        }
        break
      case "cells":
      case "images":
        if (!given.names.has(place.list)) throw foreign(`the list ${JSON.stringify(place.list.name)}`)
        break
      case "table":
      case "past table":
        if (!given.names.has(place.table)) throw foreign(`the table ${JSON.stringify(place.table.name)}`)
        break
      case "image":
        if (!given.names.has(place.image)) throw foreign("an image")
        break
      case "look":
      case "back":
        if (!given.names.has(place.eye)) throw foreign(`the eye ${JSON.stringify(place.eye.name)}`)
        break
      case "still":
      case "moving":
        visit(place.eye, true)
        break
      case "depth":
      case "motion":
        visit(place.eye, false, place.of)
        ;(place.of === "depth" ? deep : moving).add(place.eye)
        break
      case "source":
        visit(place.source, false)
        break
      case "before":
        if (place.source !== by) throw new TypeError(`Only ${nameOf(place.source)} itself can read what it was before`)
        break
      case "sampler":
      case "behind":
      case "own":
        break
      default: {
        const never: never = place
        throw new TypeError(`Unknown place ${JSON.stringify(never)}`)
      }
    }
  }
  visit(show, false)
  // Who reads an eye is written before it, but only when all are written is it known what of it has to be kept.
  const whole = Array.from(steps.values(), (step): Step => {
    if (step.kind !== "eye" || !(deep.has(step.eye) || moving.has(step.eye))) return step
    return writeEye(step.eye, !step.paper.colors, moving.has(step.eye))
  })
  return { given, makes: Array.from(makes.values()), steps: whole, show }
}
/** Where a shader finds what the renderer has painted. */
const pictures: ReadonlySet<Place["of"]> = new Set(["still", "moving", "depth", "motion", "behind", "source", "before"])
const foreign = (what: string) => new TypeError(`A picture uses ${what} of another \`given\` than its own`)
