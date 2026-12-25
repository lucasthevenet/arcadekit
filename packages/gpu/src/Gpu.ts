import type * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import type { Renderer } from "arcadekit/browser"
import type {
  Blend, Corners, Declared, Draw, EyeField, EyeOptions, Fields, Given, Group, Hole, Image, ImageField,
  ImageOptions, InSum, Lights, List, ListField, Loaded, Mesh, MeshData, MeshField, Node, PaintOptions, Picture,
  PictureOptions, Row, Rows, RowsOptions, Shapes, Size, TableField, Thing, ThingOptions, Three, Usual, Wgsl
} from "./types.js"
import * as Declare from "./declare.js"
import { builder } from "./panel.js"
import * as Made from "./shapes.js"
import * as Shader from "./wgsl.js"

const { cast } = Declare

export type {
  Bitmap, Data, Declared, Draw, Eye, Field, Fields, Given, Hole, Image, Kind, Kinds, List, Loaded, Look, Mesh, MeshData,
  Moment, Node, Picture, Pixels, Row, Rows, Shot, Size, Sun, Table, TableData, Thing, Value, Wgsl
} from "./types.js"

/**
 * Declare all that the view hands over: numbers, lists, images, meshes and eyes. Nothing else of the game can get into a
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
 * @since 1.0.0-alpha.2
 */
export function given<const D extends Declared>(declared: D): Given<D> { return cast(Declare.given(declared)) }

/**
 * Rows, one for each thing of the game. The view gives the things as the model has them, and `from` turns one into a
 * row. It runs when a thing is another object than before, so it may use nothing but that thing. A thing with an `id` is
 * known by it, and any other by its place in the list.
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
 * numbers here and it never changes, or leave them for the view or a row.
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
  /** What the graphics card refuses while a game runs. Defaults to `console.error`. */
  readonly onError?: (error: Error) => void
}

export interface Builder extends Renderer.Builder<Draw, Node> {
  /**
   * Compile every shader that the picture can need, so the first picture is as fast as any other. It fails for a shader
   * that the browser refuses, with the line in your file.
   */
  readonly load: <G>(picture: Picture<G>) => Effect.Effect<Loaded<G>, Renderer.Unavailable, Scope.Scope>
}

/**
 * Create builders with shared settings. All panels and pictures of one builder share a device, so call this once per game.
 *
 * @example
 * ```ts
 * import { Gpu } from "@arcadekit/gpu"
 *
 * export const renderer = Gpu.configure({ background: 0x101820 })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.2
 */
export function configure(settings: Settings = {}): Builder { return builder(settings) }

const defaults = configure()
/**
 * Start a view for a scene with the default settings. Call `make` to supply the screen size, input bindings and view.
 *
 * @category Constructors
 * @since 1.0.0-alpha.2
 */
export const scene: Builder["scene"] = defaults.scene
/** Get a picture ready with the default settings. */
export const load: Builder["load"] = defaults.load
