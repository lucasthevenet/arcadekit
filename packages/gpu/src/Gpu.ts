import type * as Effect from "effect/Effect"
import type * as Layer from "effect/Layer"
import type * as Scope from "effect/Scope"
import type { Node, Node3D } from "arcadekit"
import { type Draw2D, Renderer } from "arcadekit/browser"
import { Quat } from "arcadekit/math"
import { Particles3D } from "arcadekit/particles"
import type {
  Blend, Corners, Declared, Eye, EyeField, EyeOptions, Fields, FromNodes, Given, Gives, Group, Hole, Image,
  ImageField, ImageOptions, InSum, Lens, Lights, List, ListField, Loaded, Mesh, MeshData, MeshField,
  PaintOptions, Picture, PictureOptions, Row, RowOf, Rows, RowsOptions, Shapes, Size, TableField, Thing,
  ThingOptions, Three, Usual, Wgsl
} from "./types.js"
import * as Declare from "./declare.js"
import { cloud, fromNodes as marker, type Said } from "./nodes.js"
import { builder, Gpu3D } from "./panel.js"
import * as Made from "./shapes.js"
import * as Shader from "./wgsl.js"

const { cast } = Declare

export type {
  Bitmap, Camera, CameraLens, Data, Declared, Eye, Field, Fields, FromNodes, Given, Gives, Hole, Image, Kind,
  Kinds, Lens, List, Loaded, Look, Mesh, MeshData, Picture, Pixels, Row, RowOf, Rows, Size, Sun, SunLens, Table,
  TableData, Thing, Value, Wgsl
} from "./types.js"
export { Gpu3D } from "./panel.js"

/**
 * Declare all that the page hands over: numbers, lists, images, meshes and eyes. Nothing else of the game can get into a
 * shader.
 *
 * @example
 * ```ts
 * import { Gpu } from "@arcadekit/gpu"
 *
 * const world = Gpu.given({
 *   camera: Gpu.eye(),
 *   sun: Gpu.eye({ size: [2048, 2048] }),
 *   cubes: Gpu.list({ at: "vec3f", turn: "angle", color: "color" })
 * })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function given<const D extends Declared>(declared: D): Given<D> { return cast(Declare.given(declared)) }

/**
 * Rows, one for each thing of the game. The page gives the things as the game has them, and `from` turns one into a
 * row. It runs when a thing is another object than before, so it may use nothing but that thing. A thing with an `id` is
 * known by it, and any other by its place in the list. What a node gives with {@link row} is a row already, without `from`.
 */
export function list<const F extends Fields>(fields: F): ListField<F, Row<F> & { readonly id?: string | number }>
export function list<const F extends Fields, T>(fields: F, from: (thing: T) => Row<NoInfer<F>>): ListField<F, T>
export function list(fields: Fields, from?: (thing: never) => Row<Fields>): ListField {
  return cast(Declare.list(fields, from))
}

/**
 * Numbers in bulk that a shader reads by their place, such as bones. Past its end everything is 0. The renderer knows each
 * field by its array, so make a new array to change it. What `color` takes is one number each, as in `0xffd166`.
 */
export function table<const F extends Group>(fields: F): TableField<F> { return cast({ kind: "table", fields }) }

/**
 * Rows that the graphics card makes, for more things than a game wants to keep, or for what each picture works out anew:
 * grass around the camera, sparks, the skin of a body. A thing can have one for `each`, and every shader can `read` them.
 */
export function rows<const F extends Fields & Group>(options: RowsOptions<F>): Rows<F> { return cast(Declare.rows(cast(options))) }

/** Who looks. What an eye sees is an image. One that something asks for light with `lit` is a map of shadows instead. */
export function eye(options: EyeOptions = {}): EyeField { return cast({ kind: "eye", options }) }

/** An image. In a list every row has its own, and one of another size is scaled to `size`. */
export function image(options?: ImageOptions): ImageField<false>
export function image(options: ImageOptions & { readonly size: Size }): ImageField<true>
export function image(options: ImageOptions & { readonly size?: Size } = {}): ImageField {
  return cast({ kind: "image", options, size: options.size })
}

/**
 * A mesh by what each corner has, at least a `position`, from which the renderer also knows how large it is. Give its
 * numbers here and it never changes, or leave them for the page or a row.
 */
export function mesh<const C extends Corners>(corners: C): MeshField<C>
export function mesh<const C extends Corners>(corners: C, data: MeshData<NoInfer<C>>): Mesh<C>
export function mesh(corners: Corners, data?: object): MeshField | Mesh {
  return cast(Declare.mesh(corners, cast(data)))
}

export function box(size: number | Three = 1): Mesh<Usual> { return cast(Made.box(size)) }
export function ball(radius = 0.5): Mesh<Usual> { return cast(Made.ball(radius)) }
/** One by one, upright around the middle, and cut into `columns` and `rows`. */
export function square(columns = 1, rows = 1): Mesh<Usual> { return cast(Made.square(columns, rows)) }

/**
 * A piece of a shader in WGSL: an expression, or statements that end in a `return`. What comes from TypeScript stands in
 * `${}`, and with it comes everything that it needs, so nothing is bound, laid out or looked up by a name in a string.
 *
 * A piece that starts with `fn` is a function. Put it in the `${}` of another piece to call it. What differs from thing
 * to thing belongs into a field.
 */
export function wgsl(code: TemplateStringsArray, ...holes: readonly Hole[]): Wgsl {
  return cast(Shader.piece(code.raw, holes, new Error().stack))
}

/**
 * A number, or two to four, that stays as it is for as long as the picture is loaded. A plain number in `${}` is refused,
 * because a number of the game would be read once and never again. That one belongs into `given`.
 */
export function constant(
  value: number | readonly [number, number] | readonly [number, number, number] | readonly [number, number, number, number]
): Hole { return cast(Shader.constant(value)) }

/**
 * Add up what `body` gives, a `vec3f`, for every row whose `reach` covers a point. It looks only at rows nearby, so a
 * thousand lamps cost about what the few cost that shine there. Call it as `${light}(point)`, with what `takes` names after
 * it.
 */
export function sum<F extends Lights>(list: List<F>, body: (use: InSum<F, {}>) => Wgsl): Hole
export function sum<F extends Lights, const P extends Group>(
  list: List<F>, takes: P & { readonly each?: never; readonly at?: never }, body: (use: InSum<F, P>) => Wgsl
): Hole
export function sum(list: List, takes: Group | Body, body?: Body): Hole {
  return cast(typeof takes === "function" ? Declare.sum(cast(list), {}, takes) : Declare.sum(cast(list), takes, body!))
}
type Body = (use: never) => Wgsl

/**
 * What the rows of a list look like. The renderer puts the mesh where `at`, `turn` and `size` say, leaves out what an eye
 * does not see, and paints everything of one thing at once.
 */
export function thing<
  L extends List | Rows | undefined = undefined, const S extends Shapes<L> = Mesh, const C extends Group = {},
  const B extends Blend | undefined = undefined
>(options: ThingOptions<L, S, C, B>): Thing { return cast(Declare.thing(cast(options))) }

/** An image out of a shader that runs for each pixel. Fog, a sky, a lens, or a whole world. */
export function paint(options: PaintOptions): Image { return cast(Declare.paint(options)) }

/** Soft light around whatever is brighter than 1, and all of it brought down to what a screen can show. */
export function glow(image: Image, strength = 1): Image { return cast(Declare.glow(cast(image), strength)) }

/** Say which eye sees which things, and which image goes to the screen. */
export function picture<const D extends Declared>(options: PictureOptions<D>): Picture<Given<D>> {
  return cast(Declare.picture(cast(options)))
}

export interface Settings extends Renderer.Resolution {
  /** What shows where a picture covers nothing. Defaults to black. */
  readonly background?: number
  /** Hard pixels in the images and sprites of `Draw2D`, for pixel art. Otherwise they blend. */
  readonly pixels?: boolean
  /** What the graphics card refuses while a game runs. Defaults to `console.error`. */
  readonly onError?: (error: Error) => void
  /**
   * Hears after each painted canvas how many milliseconds the processor took to paint it, or the graphics card for a
   * recent one if that took longer. `Gpu.configure(Quality.adaptive())` paints fewer pixels whenever that is too much. A
   * canvas on which nothing has changed is not counted, nor one where only `Draw2D` has changed over a world. When a page has several, give each a `configure` of its own.
   */
  readonly sample?: (cost: number) => void
}

export interface Configured {
  /** Paints what nodes {@link show} and the nodes of `Draw2D`, with these settings. */
  readonly layer: Layer.Layer<Gpu3D | Draw2D.Renderer2D>
  /**
   * Compile every shader that the picture can need, so the first picture is as fast as any other. It fails for a shader
   * that the browser refuses, with the line in your file.
   */
  readonly load: <G>(picture: Picture<G>) => Effect.Effect<Loaded<G>, Renderer.Unavailable, Scope.Scope>
}

/**
 * The renderer with other settings. All surfaces and pictures of one share a device, so call this once per game, and use
 * its `load` together with its `layer`.
 *
 * @example
 * ```ts
 * import { Gpu } from "@arcadekit/gpu"
 *
 * export const renderer = Gpu.configure({ background: 0x101820 })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function configure(settings: Settings = {}): Configured { return builder(settings) }

const defaults = configure()
/**
 * Paints what nodes {@link show} and the nodes of `Draw2D`. Provide it to the program that runs the page. `Gpu.configure` gives one with other
 * settings.
 *
 * @category Layers
 * @since 1.0.0-alpha.3
 */
export const layer = defaults.layer
/** Get a picture ready with the default settings. */
export const load: Configured["load"] = defaults.load

// ---- The nodes of a page

const nodes = Renderer.nodes(Gpu3D)
type Showing = Effect.Effect<void, never, Node.Making | Node.OnPage | Gpu3D>

/**
 * Show a picture for as long as this node is there, over the whole surface and on top of the pictures before it. `gives` has
 * all that its `given` declares. Each entry is a value, or an Effect that is asked for it before each displayed frame. A list
 * or an eye can be {@link fromNodes}.
 *
 * @example
 * ```ts
 * import { Context, Effect } from "effect"
 * import { Node, Node3D } from "arcadekit"
 * import { Gpu } from "@arcadekit/gpu"
 *
 * const world = Gpu.given({ camera: Gpu.eye(), buoys: Gpu.list({ at: "vec3f", color: "color" }) })
 * const buoys = Gpu.thing({ each: world.buoys, shape: Gpu.ball(), color: ({ each }) => Gpu.wgsl`${each.color}` })
 * const picture = Gpu.picture({ given: world, sees: { camera: [buoys] }, show: world.camera })
 * class Bay extends Context.Service<Bay>()("Bay", { make: Gpu.load(picture) }) {}
 *
 * class Buoy extends Node.Service<Buoy>()("Buoy", {
 *   make: Effect.fnUntraced(function*({ x }: { readonly x: number }) {
 *     yield* Node3D.place({ x, y: 0, z: 0 })
 *     yield* Gpu.row(world.buoys, { color: 0xeb796f })
 *   })
 * }) {}
 * class Eye extends Node.Service<Eye>()("Eye", {
 *   make: Effect.fnUntraced(function*() {
 *     yield* Node3D.place({ x: 0, y: 1, z: 6 })
 *     yield* Gpu.look(world.camera, { near: 0.1, far: 100, projection: { kind: "perspective", fov: 0.9 } })
 *   })
 * }) {}
 * export class Page extends Node.Service<Page>()("Page", {
 *   make: Effect.fnUntraced(function*() {
 *     yield* Gpu.show(yield* Bay, { camera: Gpu.fromNodes, buoys: Gpu.fromNodes })
 *     yield* Buoy.add("Left", { x: -1 })
 *     yield* Buoy.add("Right", { x: 1 })
 *     yield* Eye.add("Eye")
 *   })
 * }) {}
 * ```
 *
 * @category Nodes
 * @since 1.0.0-alpha.3
 */
export const show = <G>(loaded: Loaded<G>, gives: Renderer.Props<Gives<NoInfer<G>>>): Showing =>
  nodes.shape<object>((_, key, data): Said => ({ _tag: "Show", key, plan: cast(loaded), data: cast(data) }))(gives)

/**
 * Give a list a row for as long as this node is there. It stands where the node is. Each field is a value, or an Effect that is
 * asked for it before each displayed frame. The picture that has the list gives {@link fromNodes} for it.
 *
 * @category Nodes
 * @since 1.0.0-alpha.3
 */
export const row = <F extends Fields>(list: List<F>, gives: Renderer.Props<RowOf<NoInfer<F>>>): Showing =>
  nodes.shape<object>((_, key, now): Said => ({ _tag: "Row", key, list: cast(list), gives: cast(now) }))(gives)

export interface ParticlesProps<F extends Fields> extends Omit<Particles3D.Config, "rate"> {
  /** Mean births per tick. Bind it to let smoke come only while something burns. It is 0 unless this says otherwise. */
  readonly rate?: Renderer.Bound<number>
  /**
   * Turns a particle into a row, before each displayed frame. `x`, `y` and `z` are where it is in the world, so it can be
   * given to `at` as it is.
   */
  readonly row: (particle: Readonly<Particles3D.Billboard>) => Row<F>
}
/**
 * Emit sparks or smoke from where this node is, and give a list a row for each of them. They stay behind in the world while
 * the node moves on, take one step on each tick and are shown on their way between two. The picture that has the list
 * gives {@link fromNodes} for it.
 *
 * `burst` emits many at once. They end with the node, so give `drain` to `Node.ending` to wait for the last one.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Node3D } from "arcadekit"
 * import { Gpu } from "@arcadekit/gpu"
 *
 * const world = Gpu.given({ camera: Gpu.eye(), sparks: Gpu.list({ at: "vec3f", size: "f32", color: "color" }) })
 * export const sparks = Gpu.thing({
 *   each: world.sparks, shape: Gpu.ball(), blend: "add", color: ({ each }) => Gpu.wgsl`vec4f(${each.color}, 1.)`
 * })
 *
 * export class Torch extends Node.Service<Torch>()("Torch", {
 *   make: Effect.fnUntraced(function*() {
 *     yield* Node3D.place({ x: 0, y: 2, z: 0 })
 *     const flame = yield* Gpu.particles(world.sparks, {
 *       capacity: 200, rate: 4, lifetime: [15, 35], speed: [0.01, 0.04], spread: 0.7, size: [0.1, 0], colors: [0xffb23c],
 *       row: ({ size, tint, ...at }) => ({ at, size, color: tint })
 *     })
 *     yield* Node.ending(flame.drain)
 *   })
 * }) {}
 * ```
 *
 * @category Nodes
 * @since 1.0.0-alpha.3
 */
export const particles = <F extends Fields>(
  list: List<F>, props: ParticlesProps<NoInfer<F>>
): Effect.Effect<Renderer.Emitting<Node3D.At>, never, Node.Making | Node.OnPage | Gpu3D> =>
  nodes.particles<ParticlesProps<F>>()(
    Particles3D.make, ({ x, y, z, rotation = Quat.identity }: Node3D.At): Node3D.Pose => ({ x, y, z, rotation }),
    (_, key, emitter, { alpha, row }): Said => cloud(key, cast(list), emitter, alpha, row)
  )(props)

/**
 * Let an eye look from where this node is, so one in the node of a car goes with the car. If several nodes do that for one
 * eye, the first one is used, and the next one when that is gone. The picture gives {@link fromNodes} for the eye.
 *
 * @category Nodes
 * @since 1.0.0-alpha.3
 */
export const look = (eye: Eye, lens: Renderer.Props<Lens>): Showing =>
  nodes.shape<Lens>((_, __, now): Said => ({ _tag: "Look", eye: cast(eye), lens: now }))(lens)

/**
 * Says in {@link show} that nodes give a list its rows with {@link row}, or an eye its place with {@link look}.
 *
 * @category Nodes
 * @since 1.0.0-alpha.3
 */
export const fromNodes: FromNodes = cast(marker)

/**
 * Show every picture of a node of a page and of the nodes below it. The page shows it like any HTML view.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const surface: Renderer.Nodes<Gpu3D, Gpu3D["Service"]>["surface"] = nodes.surface
