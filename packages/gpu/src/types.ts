import type { Asset } from "arcadekit/assets"
import type { Mat4, Quat, Vec2, Vec3 } from "arcadekit/math"

declare const is: unique symbol
declare const hole: unique symbol
declare const declared: unique symbol
interface Is<K extends string> { readonly [is]: K }

// ---- What the page hands over

type Two = readonly [number, number] | Vec2.Vec2
export type Three = readonly [number, number, number] | Vec3.Vec3
type Four = readonly [number, number, number, number]
export type Size = readonly [width: number, height: number]

/** What a number is called here and in the shader, and what the page gives for it. */
export interface Kinds {
  readonly f32: number
  readonly i32: number
  readonly u32: number
  readonly vec2f: Two
  readonly vec3f: Three
  readonly vec4f: Four
  readonly vec2u: readonly [number, number]
  readonly vec4u: Four
  /** Column by column. */
  readonly mat4x4f: Mat4.Mat4 | Float32Array
  /** As in `0xffd166` or `"#ffd166"`. The shader gets a `vec3f` of linear light. */
  readonly color: number | `#${string}`
  /** Radians, an `f32` in the shader. */
  readonly angle: number
  /** A `vec4f` in the shader. */
  readonly quat: Quat.Quat | Four
}
export type Kind = keyof Kinds
export type Group = Readonly<Record<string, Kind>>

export interface Bitmap {
  readonly width: number
  readonly height: number
  /** Red, green, blue and alpha of every pixel. Another array is another image, so make a new one to change it. */
  readonly data: Uint8Array | Uint8ClampedArray
}
/** What there is to give as an image: what `Node.load(Asset.texture(url))` gives, or pixels that the game has made. */
export type Pixels = Asset.Texture | Bitmap

export interface ImageOptions {
  /** Hard pixels, for pixel art. Otherwise they blend, and smaller sizes are made and used from afar. */
  readonly pixels?: true
  /** Repeats beyond its rim. Otherwise the rim goes on. */
  readonly tiles?: true
  /** Heights, normals and other numbers, which are no colors. */
  readonly numbers?: true
}
export interface ImageField<Sized extends boolean = boolean> extends Is<"image"> { readonly sized: Sized }

/** Numbers in bulk, such as bones or heights: for each field one array with the numbers of all rows behind each other. */
export type TableData<F extends Group = Group> = { readonly [K in keyof F]: Float32Array | Uint32Array | Int32Array }
export interface TableField<F extends Group = Group> extends Is<"table"> { readonly fields: F }

export type Corners = Group & { readonly position: "vec3f" }
/**
 * The numbers of a mesh, corner by corner, and three `indices` for each triangle. Triangles go counterclockwise as seen
 * from the front.
 */
export type MeshData<C extends Corners = Corners> =
  & { readonly [K in keyof C]: Float32Array | Uint32Array }
  & { readonly indices: Uint16Array | Uint32Array }
export interface MeshField<C extends Corners = Corners> extends Is<"mesh"> { readonly corners: C }
export interface Mesh<C extends Corners = Corners> extends Is<"made mesh"> { readonly corners: C }
export type Usual = { readonly position: "vec3f"; readonly normal: "vec3f"; readonly uv: "vec2f" }

export type Field = Kind | ImageField<true> | MeshField
/**
 * What a row has. These names have a meaning:
 *
 * - `at` is where it stands.
 * - `turn` and `size` turn and scale it. An `angle` turns it around the upright.
 * - `reach` is how far around `at` it shines or works, for `sum`.
 */
export type Fields = Readonly<Record<string, Field>> & {
  readonly at?: "vec3f"
  readonly turn?: "angle" | "quat"
  readonly size?: "f32" | "vec3f"
  readonly reach?: "f32"
}
type FieldData<F> = F extends Kind ? Kinds[F]
  : F extends ImageField ? Pixels
  : F extends MeshField<infer C> ? MeshData<C> | null
  : never
export type Row<F extends Fields> = { readonly [K in keyof F]: FieldData<F[K]> }

export interface ListField<F extends Fields = Fields, T = never> extends Is<"list"> {
  readonly fields: F
  readonly from: (thing: T) => Row<F>
}

export interface EyeOptions {
  /** A share of the canvas's pixels along each side, or pixels. Defaults to 1. Give a sun pixels, as in `[2048, 2048]`. */
  readonly size?: number | Size
  /**
   * `"hard"` is for pixel art. `"shifting"` looks at another place inside of each pixel in every picture, for a paint that
   * makes smooth edges out of what it had `before`.
   */
  readonly edges?: "smooth" | "hard" | "shifting"
}
export interface EyeField extends Is<"eye"> {}
/**
 * A sun in the direction `sun`, whose map covers what lies `reach` around a place. The map follows that place in steps, so
 * its shadows do not crawl.
 */
export interface Sun {
  readonly sun: Three
  readonly around: Three
  readonly reach: number
}
/** How a camera sees. */
interface Seeing {
  readonly near: number
  readonly far: number
  /** What it sees from top to bottom: an angle in radians, or a `height` of the world. */
  readonly projection: { readonly kind: "perspective"; readonly fov: number } | { readonly kind: "orthographic"; readonly height: number }
}
/** A camera. How wide it sees comes from the shape of its image. */
export interface Camera extends Seeing {
  readonly eye: Three
  readonly target: Three
  /** Defaults to `[0, 1, 0]`. A camera that looks straight down has -z up there, and one that looks straight up has z. */
  readonly up?: Three
}
export type Look = Camera | Sun

export type Declared = Readonly<Record<string, Kind | Group | ListField<Fields, never> | ImageField | MeshField | TableField | EyeField>>
type DataOf<D> = D extends ListField<Fields, infer T> ? readonly T[] | null
  : D extends EyeField ? Look | null
  : D extends TableField<infer F> ? TableData<F> | null
  : D extends Field ? FieldData<D>
  : D extends ImageField ? Pixels
  : { readonly [K in keyof D]: D[K] extends Kind ? Kinds[D[K]] : never }
/** What there is of all that `given` has declared, as in `Data<typeof world>`. */
export type Data<G> = G extends { readonly [declared]: infer D } ? { readonly [K in keyof D]: DataOf<D[K]> } : never

// ---- What a shader can name

/** Whatever may stand between `${` and `}` in a shader. */
export interface Hole { readonly [hole]: true }
/** A number in a shader, by its kind. */
export interface Value<K extends Kind = Kind> extends Hole { readonly [declared]: K }
type Values<F> = { readonly [K in keyof F]: F[K] extends Kind ? Value<F[K]> : never }

/**
 * As in `${image}(uv)`, which gives a `vec4f`. `[0, 0]` is the upper left and `[1, 1]` the lower right. Read it before an
 * `if` and not inside, or a pixel at the edge of what the `if` lets through may get a color from too far away.
 */
export interface Image extends Hole {
  /** `(vec2u)`, one pixel as it is. */
  readonly pixel: Hole
  /** A `vec2f` in pixels. */
  readonly size: Value<"vec2f">
}
/**
 * What an eye has seen. The last number of its color is how much is covered, 0 where there is nothing, and the color is
 * already multiplied by it.
 */
export interface Eye extends Image {
  /** Where it looks from. */
  readonly at: Value<"vec3f">
  /** `(point) -> vec3f`, the way from a point to it, of length 1. To a sun it is the same from everywhere. */
  readonly toward: Hole
  /**
   * `(point) -> vec3f`, the place on the image where a point of the world is, and how far away. With `"shifting"` edges, add
   * `shift` to it to read the image there.
   */
  readonly project: Hole
  /** `(uv) -> f32`, how far away the first thing is there that has no `blend`, and very far where there is none. */
  readonly away: Hole
  /** `(uv) -> vec3f`, the place in the world of what `away` finds there. */
  readonly point: Hole
  /**
   * `(uv) -> vec2f`, how far what it sees there has moved over the image since the last picture, so that was at
   * `uv - moved`. The renderer knows it for the eye, a row, and the numbers, tables and made rows that `corner` reads. It does
   * not know it for a new mesh, or for an image or a `sum` in `corner`, and it leaves out what `"add"` or `"multiply"` paints.
   * A row that is new has moved only as the eye has.
   */
  readonly moved: Hole
  /** How far `"shifting"` edges have shifted the image in this picture, as a `uv`. */
  readonly shift: Value<"vec2f">
  /** `(point, normal) -> f32`, how much of what shines from here reaches a point, with a soft edge. 1 beyond its image. */
  readonly lit: Hole
}
export type RowHandle<F> = {
  readonly [K in keyof F as F[K] extends MeshField ? never : K]: F[K] extends Kind ? Value<F[K]>
    : F[K] extends ImageField ? Image
    : never
}
export interface List<F extends Fields = Fields> extends Is<"rows"> {
  readonly [declared]: F
  readonly count: Value<"u32">
}
/** For each field a function `(u32) -> value`, by the number of the row. */
type Reads<F> = { readonly [K in keyof F]: Hole }
export interface Table<F extends Group = Group> extends Is<"table rows"> {
  readonly count: Value<"u32">
  readonly read: Reads<F>
}
/** Rows that a shader makes. */
export interface Rows<F extends Fields = Fields> extends Is<"made rows"> {
  readonly [declared]: F
  readonly read: Reads<F>
}
export interface GivenMesh<C extends Corners = Corners> extends Is<"given mesh"> { readonly corners: C }
type HandleOf<D> = D extends Kind ? Value<D>
  : D extends ListField<infer F, never> ? List<F>
  : D extends EyeField ? Eye
  : D extends TableField<infer F> ? Table<F>
  : D extends ImageField ? Image
  : D extends MeshField<infer C> ? GivenMesh<C>
  : Values<D>
export type Given<D extends Declared = Declared> =
  { readonly [K in keyof D]: HandleOf<D[K]> } & { readonly [declared]: D }

export interface Wgsl extends Hole { readonly [declared]: "wgsl" }
export type Lights = Fields & { readonly at: "vec3f"; readonly reach: "f32" }
export type InSum<F, P> = { readonly each: RowHandle<F>; readonly at: Value<"vec3f"> } & Values<P>

// ---- Things

export type FieldsOf<L> = L extends { readonly [declared]: infer F extends Fields } ? F : {}
type MeshNames<F> = { [K in keyof F & string]: F[K] extends MeshField ? K : never }[keyof F & string]
export type Shapes<L> = Mesh | GivenMesh | MeshNames<FieldsOf<L>>
type CornersOf<L, S> = S extends { readonly corners: infer C } ? C
  : S extends keyof FieldsOf<L> ? FieldsOf<L>[S] extends MeshField<infer C> ? C : never
  : never

interface InShader<L, S, C> {
  readonly each: RowHandle<FieldsOf<L>>
  /** What this corner has. */
  readonly mesh: Values<CornersOf<L, S>>
  /**
   * Which way it faces in the world, of length 1: as the mesh says or else its triangles, until `corner` sets it. A corner
   * knows no triangle, so in `corner` it is 0 if the mesh has none.
   */
  readonly normal: Value<"vec3f">
  /** Where in the world the one is who looks, be it a camera or a sun. */
  readonly eye: Value<"vec3f">
  /** What `corner` hands to `color`. */
  readonly carry: Values<C>
}
export interface InCorner<L, S, C> extends InShader<L, S, C> {
  /** `(vec3f) -> vec3f`, puts a point of the mesh where its row stands, with its turn and size. */
  readonly place: Hole
  /** `(vec3f) -> vec3f`, turns a direction of the mesh the way its row is turned. */
  readonly turn: Hole
}
export interface InPixel<L, S, C> extends InShader<L, S, C> {
  /** Where in the world. */
  readonly at: Value<"vec3f">
  /** The way from the eye to it, of length 1, and how far that is. */
  readonly way: Value<"vec3f">
  readonly away: Value<"f32">
  /** Where on the image. */
  readonly uv: Value<"vec2f">
}

interface Behind {
  /** How far behind it the next thing is that lets nothing through. Smoke that fades with it has no edge where it meets a wall. */
  readonly behind: Value<"f32">
}

/** `"over"` covers, `"add"` shines and `"multiply"` darkens what is behind. */
export type Blend = "over" | "add" | "multiply"
/** Where its corners are, when that is not where the mesh and the row have them. */
type Placing<L, S, C> =
  | { readonly corner?: never; readonly moves?: never }
  | {
    /** Returns where the corner is in the world. It runs for a shadow too, so that fits what is seen. */
    readonly corner: (use: InCorner<L, S, C>) => Wgsl
    /**
     * How far `corner` takes it at most from where `place` puts it, if `size` is 1. A thing is left out by its real size and
     * this. `"anywhere"` is painted whether somebody sees it or not.
     */
    readonly moves: number | "anywhere"
  }
/** Rows that a shader makes cannot be sorted, because only the graphics card knows them. */
type Unsorted<L> = L extends Rows ? { readonly blend?: "add" | "multiply" } : {}
export type ThingOptions<L, S, C, B> = {
  /** Of what there is one for each row. Without it there is one. */
  readonly each?: L
  /** A mesh, or the name of the field in which each row has its own. */
  readonly shape: S
  readonly carry?: C
  /**
   * Lets what is behind it through, and throws no shadow. An eye paints the rows of all such things far to near, whatever
   * thing they belong to, by the `at` of each row. What has no `at` for that is painted where `sees` has it: a thing without
   * `each`, a list without `at`, and rows that a shader makes. `"over"` needs one mesh for all rows, and rows that the page
   * gives.
   */
  readonly blend?: B
  /**
   * For what lies on something else at the same place, such as a mark on the ground: what has more is seen, wherever the eye
   * is. A whole number of steps from 0 to 8, and 0 is the default. So give the ground nothing, its stripes 1 and the stains on
   * them 2.
   *
   * Only which one is seen changes, and not where a thing is, how it is sorted or what shadow it throws. It also shows
   * through what is in front of it by less than about so many pixels of the image, so give no more than it needs.
   */
  readonly above?: number
  /** For what is thin, like a leaf. Its `normal` faces the eye. Otherwise the backs of triangles are left out. */
  readonly sides?: "both"
  /** Returns a `bool`: whether there is a hole in it here, in its shadow too. */
  readonly holes?: (use: InPixel<L, S, C>) => Wgsl
  /** Returns a `vec3f` of light, and with `blend` a `vec4f` whose last number is how much it covers. */
  readonly color: (use: InPixel<L, S, C> & (B extends Blend ? Behind : {})) => Wgsl
} & Placing<L, S, C> & Unsorted<L>
export interface Thing extends Is<"thing"> {}

// ---- Images and the picture

export interface PaintOptions {
  /** For errors. */
  readonly name: string
  readonly size?: EyeOptions["size"]
  /** Returns a `vec4f`. */
  readonly color: (use: {
    readonly uv: Value<"vec2f">
    readonly pixel: Value<"vec2u">
    /** Of this image, a `vec2f` in pixels. */
    readonly size: Value<"vec2f">
    /** This image as it was in the last picture. All 0 in the first one, and after its size has changed. */
    readonly before: Image
  }) => Wgsl
}

export interface RowsOptions<F extends Fields & Group> {
  /** For errors. */
  readonly name: string
  readonly fields: F
  /** How often `make` runs. A number that the page gives may change, and the memory follows it. */
  readonly many: number | Value<"u32">
  /** Fills in the fields of `row` and returns a `bool`, whether there is one. It runs again when something that it reads changes. */
  readonly make: (use: {
    /** 0 for the first. The same number should be the same thing in the next picture, or `moved` and `before` mix them up. */
    readonly index: Value<"u32">
    /** To be written, as in `${row.at} = vec3f(1.);`. What is left out is 0. */
    readonly row: Values<F>
    /** All rows as they were in the last picture. A row that is new is all 0. */
    readonly before: Reads<F>
  }) => Wgsl
}

export interface PictureOptions<D extends Declared> {
  readonly given: Given<D>
  /**
   * Which things each eye sees. The order counts only for things with `blend`, and there only where depth does not decide: at
   * the same depth, and for what stands nowhere, see `blend`. All that is listed before such a thing is painted before it, and
   * all that is listed after it is painted later.
   *
   * Things in a list of their own are painted in one go like that, wherever they stand. So in `[[tracks], [stains], smoke,
   * panes]` the tracks come first and the stains next, and the smoke and the panes are sorted between each other. Things that
   * share an inner list are sorted between each other too, so give each its own to keep their order.
   */
  readonly sees: { readonly [K in keyof D as D[K] extends EyeField ? K : never]: readonly (Thing | readonly Thing[])[] }
  readonly show: Image
}
export interface Picture<G = Given> extends Is<"picture"> { readonly given: G }

/** A picture that is ready to be shown. Only `load` makes one. */
export interface Loaded<G = Given> extends Is<"loaded"> { readonly given: G }

// ---- What the nodes of a page say

/** Stands for the rows of a list, or for the look of an eye, when nodes give them with `Gpu.row` and `Gpu.look`. */
export interface FromNodes extends Is<"from nodes"> {}
/** What a picture is shown with: all that its `given` has declared. */
export type Gives<G> = G extends { readonly [declared]: infer D } ? {
  readonly [K in keyof D]: DataOf<D[K]> | (D[K] extends ListField<Fields, never> | EyeField ? FromNodes : never)
} : never

/**
 * What a node gives for its row. It stands where the node is, turned as the node is, so `at` and `turn` can be left out. If
 * they are there, they are as seen from the node.
 */
export type RowOf<F extends Fields> =
  & { readonly [K in Exclude<keyof F, "at" | "turn">]: FieldData<F[K]> }
  & { readonly [K in Extract<keyof F, "at" | "turn">]?: FieldData<F[K]> }

/** How a camera sees from its node. It looks along -z of the node, or at `target`, a point of the world. */
export interface CameraLens extends Seeing { readonly target?: Three }
/** A sun whose shadows are around its node. */
export type SunLens = Pick<Sun, "sun" | "reach">
export type Lens = CameraLens | SunLens
