/**
 * A game says what there is, who looks at it, and what it looks like. How that gets onto the graphics card is not its
 * business.
 *
 * 1. `given` names everything that the view hands over: numbers, lists, images, meshes and eyes.
 * 2. `thing` says what the rows of a list look like. `paint` makes an image out of other images. `swarm` and `grid` are
 *    what lives on the graphics card and moves on with the ticks of the game.
 * 3. `picture` says which eye sees which things, and which image goes to the screen.
 * 4. `load` gets it ready, and `h.show` hands over what there is now.
 *
 * These rules hold everywhere:
 *
 * - Give everything that there is now, in every picture. What is the same object as last time costs nothing, what is no
 *   longer given is let go of, and after a lost device everything comes again by itself. Nothing has a size in advance.
 * - Something is painted when somebody reads it and something in it has changed. Otherwise it stays as it is.
 * - `null` switches off. A list has no rows then, an eye sees nothing and throws no shadow, and what reads any other `null`
 *   is left out.
 * - A shader sees the world in the units of the game, and colours as linear light. The renderer turns them into those of
 *   the screen once, at the very end.
 * - An image is a function from a place on it to a colour. `[0, 0]` is the upper left and `[1, 1]` the lower right.
 */
import type { Asset } from "arcadekit/assets"
import type { Renderer } from "arcadekit/browser"
import type { Camera2D, Camera3D } from "arcadekit/camera"
import type { Mat4, Quat, Vec2, Vec3 } from "arcadekit/math"
import type * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"

declare const is: unique symbol
declare const hole: unique symbol
declare const declared: unique symbol
interface Is<K extends string> { readonly [is]: K }

// ---- 1. What the view hands over

type Two = readonly [number, number] | Vec2.Vec2
type Three = readonly [number, number, number] | Vec3.Vec3
type Four = readonly [number, number, number, number]

/** What a number is called here and in the shader, and what the view gives for it. */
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
/** Any number of one kind. Numbers in a typed array are compared, so the same array may be filled again. */
type ManyOf<K extends Kind> = readonly Kinds[K][] | Float32Array | Uint32Array

type Bitmap = {
  readonly width: number
  readonly height: number
  /** Four for each pixel, or one. */
  readonly data: Uint8Array | Uint8ClampedArray | Float32Array
}
export interface Packed extends Is<"packed"> {}
/** What there is to give as an image: a file from `h.assets`, or pixels that the game has made. */
export type Pixels = Asset.Texture | Bitmap
/** A file that stays compressed on the graphics card, at a quarter of the memory. Every device reads one of the two. */
export declare function packed(files: { readonly bc: string; readonly astc: string }): Asset.Ref<Packed>

interface ImageOptions {
  /** Hard pixels, for pixel art. Otherwise they blend, and smaller sizes are made and used from afar. */
  readonly pixels?: true
  /** Repeats beyond its rim. Otherwise the rim goes on. */
  readonly tiles?: true
  /** Heights, normals and other numbers, which are no colours. */
  readonly numbers?: true
}
interface ImageField<Sized extends boolean = boolean, P = unknown> extends Is<"image"> {
  readonly sized: Sized
  readonly takes: P
}
/**
 * An image. In a list every row has its own. A file lies in the smallest `size` that it fits into, so an icon does not take
 * the memory of a poster, and one that is too large for all of them is made smaller.
 */
export declare function image(options?: ImageOptions): ImageField<false, Pixels>
export declare function image(options: ImageOptions & { readonly size: Size | readonly Size[] }): ImageField<true, Pixels>
/** The same for files that stay compressed. All of a list have exactly this size. */
export declare function image(options: ImageOptions & { readonly size: Size; readonly packed: true }): ImageField<true, Packed>

type Corners = Readonly<Record<string, Kind>> & { readonly position: "vec2f" | "vec3f" | "vec4f" | "vec4u" }
/**
 * Its numbers corner by corner. Any type of array will do, and the smallest that holds them is the best. Where the shader
 * has an `f32` or a `vec3f`, a small type counts as a share, so 255 in a `Uint8Array` is 1. A mesh has any number of corners.
 */
export type MeshData<C extends Corners = Corners> =
  & { readonly [K in keyof C]: Float32Array | Uint32Array | Int16Array | Uint16Array | Int8Array | Uint8Array }
  & { readonly indices: Uint16Array | Uint32Array }
interface MeshField<C extends Corners = Corners> extends Is<"mesh"> { readonly corners: C }
export interface Mesh<C extends Corners = Corners> extends Is<"made mesh"> { readonly corners: C }
/**
 * A mesh by what each corner has, at least a `position`, from which the renderer also knows how large it is. Give its
 * numbers here and it never changes, or leave them for the view or a row.
 */
export declare function mesh<const C extends Corners>(corners: C): MeshField<C>
export declare function mesh<const C extends Corners>(corners: C, data: MeshData<NoInfer<C>>): Mesh<C>

type Usual = { readonly position: "vec3f"; readonly normal: "vec3f"; readonly uv: "vec2f" }
export declare function box(size?: number | Three): Mesh<Usual>
export declare function ball(radius?: number): Mesh<Usual>
/** One by one, upright around the middle, and cut into `columns` and `rows`. */
export declare function square(columns?: number, rows?: number): Mesh<Usual>

type Field = Kind | readonly [Kind] | ImageField<true> | MeshField | OfField | EyeField
/**
 * What a row has. `["vec4f"]` stands for any number of them, and each row has as many as it likes. These names have a
 * meaning:
 *
 * - `at` is where it stands. Two numbers lie flat, and what lies flat is painted in the order in which it is given.
 * - `turn` and `size` turn and scale it. An `angle` turns it around the upright, and what lies flat on the image. What
 *   has the `size` 0 is not there.
 * - `reach` is how far around `at` it shines or works, for `sum`.
 * - `bones` bend a mesh whose corners have `joints` and `weights`, with a matrix for each bone from its rest to now.
 *
 * A row may have an `eye` of its own: a door what is seen through it, a lamp its shadows, a player a small map. So any
 * number of them come and go with their rows, and each shader reads that of its row, as in `${each.beyond}(${uv})`.
 * They are tiles of one image, painted again one by one. When a graphics card has no room for all, the tiles get smaller.
 */
export type Fields = Readonly<Record<string, Field>> & {
  readonly at?: "vec2f" | "vec3f"
  readonly turn?: "angle" | "quat"
  readonly size?: "f32" | "vec2f" | "vec3f"
  readonly reach?: "f32"
  readonly bones?: readonly ["mat4x4f"]
}
type FieldData<F> = F extends Kind ? Kinds[F]
  : F extends readonly [infer K extends Kind] ? ManyOf<K>
  : F extends ImageField<boolean, infer P> ? P | null
  : F extends MeshField<infer C> ? MeshData<C> | null
  : F extends OfField ? string | number | null
  : F extends EyeField ? Through | null
  : never
export type Row<F extends Fields> = { readonly [K in keyof F]: FieldData<F[K]> }

interface ListField<F extends Fields = Fields, T = never> extends Is<"list"> {
  readonly fields: F
  readonly from: (thing: T) => Row<F>
}
/**
 * Rows, one for each thing of the game. The view gives the things as the model has them, and `from` turns one into a
 * row. It runs when a thing is another object than before, so it may use nothing but that thing. A thing with an `id` is
 * known by it, and any other by its place in the list.
 */
export declare function list<const F extends Fields>(fields: F): ListField<F, Row<F>>
export declare function list<const F extends Fields, T>(fields: F, from: (thing: T) => Row<NoInfer<F>>): ListField<F, T>
interface OfField<F extends Fields = Fields> extends Is<"of"> { readonly fields: F }
/**
 * Belongs to a row of another list, by the `id` of that row: a building to its kind, or a sword to the hand that holds it.
 * A shader reads on, as in `${each.kind.skin}(${uv})`. While the other row is not there, neither is this one.
 */
export declare function of<F extends Fields>(list: ListField<F, never>): OfField<F>

export type Size = readonly [width: number, height: number]
type Extras = Readonly<Record<string, "f32" | "vec2f" | "vec4f">>
/** What the view may say anew in every picture, as for the quality in a menu. Nothing is compiled for it. */
interface Pace {
  /** A share of the screen's pixels along each side, or pixels. Defaults to 1. */
  readonly size?: number | Size
  /** 2 paints it in every second picture at most. Eyes with the same number take turns. */
  readonly every?: number
  /** 0.5 takes the meshes of twice the distance. */
  readonly detail?: number
}
interface EyeOptions<A extends Extras> extends Pace {
  /** `"settled"` lets edges settle over the last pictures, for grass and wires. `"hard"` is for pixel art, also enlarged. */
  readonly edges?: "smooth" | "settled" | "hard"
  /** What things may leave on it beside their colour. */
  readonly also?: A
}
interface EyeField<A extends Extras = Extras> extends Is<"eye"> { readonly also: A }
/**
 * Who looks. The view gives a camera, or one for each player, and then the `viewport` of each is its part of the screen.
 * Whatever reads such an image, `glow` too, stays within the part that its own pixel is in.
 *
 * What an eye sees may read what another eye or the eye itself sees, and gets it as it was in the last picture where it
 * must. An eye whose colours nobody reads is a map of shadows. What stands still in it is kept apart from what moves, so
 * one monster that walks does not paint a town again.
 */
export declare function eye(options?: EyeOptions<{}>): EyeField<{}>
export declare function eye<const A extends Extras>(options: EyeOptions<A> & { readonly also: A }): EyeField<A>
/**
 * A sun in the direction `sun`, whose map covers what lies `reach` around a place. The map follows that place in steps, so
 * its shadows do not crawl, and one that sees only what stands still is hardly ever painted again.
 */
export interface Sun {
  readonly sun: Three
  readonly around: Three
  readonly reach: number
}
/** A lamp that throws shadows to all sides. */
export interface Lamp {
  readonly lamp: Three
  readonly reach: number
}
export interface Lens extends Is<"lens"> {}
export type Look = Camera3D.Camera | Camera2D.Camera | Sun | Lamp | Lens
/** What the view gives for an eye. */
export type Through = Look | (Pace & { readonly look: Look })
interface Pose {
  readonly at: Three
  readonly turn: Quat.Quat
}
/** What somebody sees who looks through a door and out of another one. */
export declare function through(camera: Camera3D.Camera | Lens, door: Pose, exit: Pose): Lens

/**
 * A list between two ticks. With `h.between(m => m.cars, Gpu.glide)` a row goes up once for each tick, and the graphics
 * card blends in between: numbers in a line, `angle` and `quat` the short way, whole numbers not at all.
 */
export interface Glide<T> extends Is<"glide"> { readonly things: readonly T[] }
export declare function glide<T>(was: readonly T[], now: readonly T[], share: number): Glide<T>

type Group = Readonly<Record<string, Kind>>
export type Declared = Readonly<Record<
  string, Kind | readonly [Kind] | Group | ListField<Fields, never> | ImageField | MeshField | EyeField
>>
type DataOf<D> = D extends ListField<Fields, infer T> ? readonly T[] | Glide<T>
  : D extends EyeField ? Through | readonly Look[] | (Pace & { readonly look: readonly Look[] })
  : D extends Field ? FieldData<D>
  : D extends ImageField<boolean, infer P> ? P
  : { readonly [K in keyof D]: D[K] extends Kind ? Kinds[D[K]] : never }

// ---- 2. What a shader can name

/** Whatever may stand between `${` and `}` in a shader. */
export interface Hole { readonly [hole]: true }
/** A number in a shader, by its kind. */
export interface Value<K extends Kind = Kind> extends Hole { readonly [declared]: K }
type Values<F> = { readonly [K in keyof F]: F[K] extends Kind ? Value<F[K]> : never }
/** Any number of them, as in `${each.bones}(3)`. */
interface Many extends Hole { readonly count: Value<"u32"> }

/** As in `${image}(uv)`, which gives a `vec4f`. */
export interface Image extends Hole {
  /** `(uv, width)`, the mean of `width` pixels around it. */
  readonly blurred: Hole
  /** `(vec2u)`, one pixel as it is. */
  readonly pixel: Hole
  /** A `vec2f` in pixels. */
  readonly size: Value<"vec2f">
}
/**
 * What an eye has seen. The last number of its colour is how much is covered, 0 where there is nothing, and the colour is
 * already multiplied by it. Each of the parts below is only painted if a shader names it.
 */
export interface Seen extends Image {
  /** Where it looks from. With several players it is that of the player whose pixel is being painted. */
  readonly at: Value<"vec3f">
  /** `(point) -> vec3f`, the way from a point to it, of length 1. To a sun it is the same from everywhere. */
  readonly toward: Hole
  /** `(uv) -> f32`, how far away the nearest solid thing is, as `away` counts it, and `1e9` where there is none. */
  readonly distance: Hole
  /** `(uv) -> vec3f`, where in the world that is. */
  readonly point: Hole
  /** `(uv) -> vec3f`, which way it faces. */
  readonly normal: Hole
  /** `(uv) -> vec2f`, how far on the image it has moved since the last picture. */
  readonly motion: Hole
  /** `(point) -> vec3f`, the place on the image where a point of the world is, and how far away. */
  readonly project: Hole
  /** `(point, normal) -> f32`, how much of what shines from here reaches a point, with a soft edge. 1 beyond its image. */
  readonly lit: Hole
  /** `(point) -> bool`, whether the image reaches there. */
  readonly covers: Hole
}
export interface Eye<A extends Extras = Extras> extends Seen {
  /** For `color` of a thing, as in `${camera.set.wet} = .5;`. What sets nothing leaves 0. */
  readonly set: Values<A>
  /** `(uv)` */
  readonly also: { readonly [K in keyof A]: Hole }
}

type RowHandle<F> = {
  readonly [K in keyof F as F[K] extends MeshField ? never : K]: F[K] extends Kind ? Value<F[K]>
    : F[K] extends readonly [Kind] ? Many
    : F[K] extends ImageField ? Image
    : F[K] extends OfField<infer O> ? RowHandle<O>
    : F[K] extends EyeField<infer A> ? Eye<A>
    : never
}
export interface List<F extends Fields = Fields> extends Is<"rows"> {
  readonly [declared]: F
  readonly count: Value<"u32">
  /** By its place in the list that the view has given, as in `${list.row.color}(3)`, and an image as in `${list.row.skin}(3, uv)`. */
  readonly row: { readonly [K in keyof F as F[K] extends Kind | ImageField ? K : never]: Hole }
}
interface GivenMesh<C extends Corners = Corners> extends Is<"given mesh"> { readonly corners: C }
type HandleOf<D> = D extends Kind ? Value<D>
  : D extends readonly [Kind] ? Many
  : D extends ListField<infer F, never> ? List<F>
  : D extends EyeField<infer A> ? Eye<A>
  : D extends ImageField ? Image
  : D extends MeshField<infer C> ? GivenMesh<C>
  : Values<D>
export type Given<D extends Declared = Declared> =
  { readonly [K in keyof D]: HandleOf<D[K]> } & { readonly [declared]: D }
/** Declares all that the view hands over. Nothing else of the game can get into a shader. */
export declare function given<const D extends Declared>(declared: D): Given<D>
/** What the view returns for it, as in `Data<typeof world>`. */
export type Data<G> = G extends { readonly [declared]: infer D } ? { readonly [K in keyof D]: DataOf<D[K]> | null } : never

/** WGSL. */
export interface Wgsl extends Hole { readonly [declared]: "wgsl" }
/** A `.wgsl` file, for functions that several games share. */
export interface WgslFile { readonly code: string }
/**
 * A piece of a shader: an expression, or statements that end in a `return`. What comes from TypeScript stands in `${}`,
 * and with it comes everything that it needs, so nothing is bound, laid out or looked up by a name in a string.
 *
 * A piece that starts with `fn` is a function. Put it in the `${}` of another piece to call it. What differs from thing
 * to thing belongs into a field.
 */
export declare function wgsl(code: TemplateStringsArray, ...holes: readonly Hole[]): Wgsl
/**
 * A number, or two to four, that stays as it is for as long as the picture is loaded. A plain number in `${}` is refused,
 * because a number of the game would be read once and never again. That one belongs into `given`.
 */
export declare function constant(value: number | readonly [number, number] | readonly [number, number, number] | Four): Hole
/** Functions of a `.wgsl` file that need nothing but their parameters, by name. `load` refuses one that is not there. */
export declare function from<const N extends string>(file: WgslFile, ...names: readonly N[]): { readonly [K in N]: Wgsl }

/**
 * Adds up what `body` gives, a `vec3f`, for every row whose `reach` covers a point, and never looks at the others. So a
 * thousand lamps cost what the few cost that shine there. Call it as `${light}(point)`, with what `takes` names after it.
 * In the `step` of a swarm it may ask the swarm itself, as birds do that keep apart.
 */
export declare function sum<F extends Fields & { readonly at: "vec2f" | "vec3f"; readonly reach: "f32" }>(
  list: List<F> | Swarm<F>, body: (use: { readonly each: RowHandle<F>; readonly at: Value }) => Wgsl
): Hole
export declare function sum<
  F extends Fields & { readonly at: "vec2f" | "vec3f"; readonly reach: "f32" }, const P extends Group
>(
  list: List<F> | Swarm<F>, takes: P & { readonly each?: never; readonly at?: never },
  body: (use: { readonly each: RowHandle<F>; readonly at: Value } & Values<P>) => Wgsl
): Hole

// ---- 3. Things

type Rows = List | Swarm | Value<"u32"> | number | undefined
type FieldsOf<L> = L extends { readonly [declared]: infer F extends Fields } ? F : {}
type EachOf<L> = RowHandle<FieldsOf<L>>
/** Every mesh that a row has, also by what it belongs to, as in `"kind.mesh"`. */
type MeshNames<F> = {
  [K in keyof F & string]: F[K] extends MeshField ? K : F[K] extends OfField<infer O> ? `${K}.${MeshNames<O>}` : never
}[keyof F & string]
type MeshAt<F, N> = N extends keyof F ? F[N]
  : N extends `${infer K}.${infer Rest}` ? K extends keyof F ? F[K] extends OfField<infer O> ? MeshAt<O, Rest> : never : never
  : never
type Shapes<L> = Mesh | GivenMesh | MeshNames<FieldsOf<L>>
type CornersOf<L, S> = S extends { readonly corners: infer C } ? C
  : MeshAt<FieldsOf<L>, S> extends MeshField<infer C> ? C
  : never

interface InCorner<L, S, C> {
  readonly each: EachOf<L>
  /** Its place in the list that the view has given, wherever the renderer keeps it. */
  readonly index: Value<"u32">
  /** What this corner has, already bent by the `bones` of its row. */
  readonly mesh: Values<CornersOf<L, S>>
  /** `(vec3f) -> vec3f`, puts a point of the mesh where its row stands, with its turn and size. */
  readonly place: Hole
  /** `(vec3f) -> vec3f`, turns a direction of the mesh the way its row is turned. */
  readonly turn: Hole
  /** Which way it faces in the world, of length 1: as the mesh says or else its triangles, until `corner` sets it. */
  readonly normal: Value<"vec3f">
  /** Where in the world the one is who looks, be it a player, a portal or a sun. */
  readonly eye: Value<"vec3f">
  /** What it hands to `color`, to be set here. */
  readonly carry: Values<C>
}
interface InPixel<L, S, C> extends Omit<InCorner<L, S, C>, "place" | "turn"> {
  /** Where in the world. */
  readonly at: Value<"vec3f">
  /** The way from the eye to it, of length 1, and how far that is. */
  readonly way: Value<"vec3f">
  readonly away: Value<"f32">
  /** Where on the image. */
  readonly uv: Value<"vec2f">
}
/** For what lets light through: the solid things behind it, as in `${behind}(uv)` and `${behind.distance}(uv)`. */
interface Behind { readonly behind: Image & Pick<Seen, "distance" | "point" | "normal"> }

/** `"multiply"` darkens what is behind, as dirt does. */
export type Blend = "over" | "add" | "multiply"
/** Where its corners are, when that is not where the mesh and the row have them. */
type Placing<L, S, C> =
  | { readonly corner?: never; readonly moves?: never }
  | {
    /**
     * Returns where the corner is in the world, for this moment. The renderer runs it for the last one too, so whatever
     * moves here also has the right `motion`, and it throws the shadow that belongs to it.
     */
    readonly corner: (use: InCorner<L, S, C>) => Wgsl
    /**
     * How far `corner` takes it at most from where `place` puts it, if `size` is 1. A thing is left out by its real size and
     * this. `"anywhere"` is painted whether somebody sees it or not.
     */
    readonly moves: number | "anywhere"
  }

/**
 * What the rows of a list look like. The renderer puts the mesh where `at`, `turn` and `size` say, leaves out what an eye
 * does not see, and paints everything of one kind at once.
 */
export declare function thing<
  L extends Rows = undefined, const S extends Shapes<L> = Mesh, const C extends Group = {},
  const B extends Blend | undefined = undefined
>(options: {
  /** Of what there is one for each row, or how many. Without it there is one. */
  readonly each?: L
  /**
   * A mesh, or the name of the field in which each row has its own. Of several, each copy takes the finest whose
   * triangles are not too small to see in the image being painted, and one melts into the next.
   */
  readonly shape: S | readonly S[]
  readonly carry?: C
  /** Returns a `bool` for each row: whether it looks like this. So one list can have many looks. */
  readonly only?: (use: Pick<InCorner<L, S, C>, "each" | "index">) => Wgsl
  /** Lets what is behind it through. Things in space are painted far to near, whatever they are. */
  readonly blend?: B
  /** The mesh turns to whoever looks at it, like a puff of smoke. */
  readonly faces?: "eye"
  /** For what is thin, like a leaf. Its `normal` faces the eye. Otherwise the backs of triangles are left out. */
  readonly sides?: "both"
  /** Returns a `bool`: whether there is a hole in it here, in its shadow too. */
  readonly holes?: (use: InPixel<L, S, C>) => Wgsl
  /** Returns a `vec3f` of light, and with `blend` a `vec4f` whose last number is how much it covers. */
  readonly color: (use: InPixel<L, S, C> & (B extends string ? Behind : unknown)) => Wgsl
} & Placing<L, S, C>): Thing
export interface Thing extends Is<"thing"> {}
/** Fills what the things leave open. `way` is the direction in which one looks. Returns a `vec3f` of light. */
export declare function sky(color: (use: Pick<InPixel<undefined, never, {}>, "way" | "uv">) => Wgsl): Thing

export interface Swarm<F extends Fields = Fields> extends Is<"swarm"> {
  readonly [declared]: F
  /**
   * For whoever is painted for the owner: what the owner has here, by its number, as in `${cloth.mine.at}(i)`. A flag is one
   * mesh, and its `corner` asks the points of its cloth.
   */
  readonly mine: { readonly [K in keyof F as F[K] extends Kind ? K : never]: Hole }
}
interface InSwarm<L, F> {
  /** The row it belongs to. */
  readonly owner: EachOf<L>
  /** Which one of its owner it is. */
  readonly index: Value<"u32">
  /** Its own numbers, to be read and set. */
  readonly each: RowHandle<F>
}
/**
 * Many small things that live on the graphics card. Each row of a list owns as many as it says for as long as it is
 * there, so what a burst has thrown is gone with the burst. A swarm is an `each` like any list.
 */
export declare function swarm<L extends List, const F extends Fields>(options: {
  readonly of: L
  /** How many each row owns: a number, or the name of its field that says so. When that changes, the first of them stay. */
  readonly count: number | { [K in keyof FieldsOf<L>]: FieldsOf<L>[K] extends "u32" ? K : never }[keyof FieldsOf<L>]
  readonly fields: F
  /** Sets the numbers of a new one. */
  readonly start: (use: InSwarm<L, F>) => Wgsl
  /**
   * Runs once for each tick of the scene, however often it is drawn. In between, the picture blends. `before` has the
   * numbers of all that the owner owns as the last round left them, as in `${before.height}(3)`.
   */
  readonly step?: (use: InSwarm<L, F> & {
    readonly dt: Value<"f32">
    readonly before: { readonly [K in keyof F as F[K] extends Kind ? K : never]: Hole }
    /** Which round of this tick it is, from 0. */
    readonly round: Value<"u32">
  }) => Wgsl
  /** How often `step` runs in a tick, one round after the other, as cloth needs to become firm. Defaults to 1. */
  readonly rounds?: number
}): Swarm<F>

interface InGrid<F> {
  /** Which cell, and the middle of it as a place on the image. */
  readonly cell: Value<"vec2u">
  readonly uv: Value<"vec2f">
  /** The numbers of this cell, to be read and set. */
  readonly each: Values<F>
}
/**
 * An image that belongs to the game and not to the display: water with waves, tracks in snow, what has been explored. Its
 * cells move on once for each tick, however often it is drawn, and stay as they are while the game stands still. Each
 * number is an image that any shader can read. For what only has to look smooth over some pictures, `paint` has `before`.
 */
export declare function grid<const F extends Extras>(options: {
  /** For errors and timings. */
  readonly name: string
  readonly size: Size
  readonly fields: F
  /** Without it all numbers are 0 at first. */
  readonly start?: (use: InGrid<F>) => Wgsl
  readonly step: (use: InGrid<F> & {
    readonly dt: Value<"f32">
    /** `(vec2i)`, the numbers of any cell as the last round left them. Beyond the rim they are those of the rim. */
    readonly before: { readonly [K in keyof F]: Hole }
    readonly round: Value<"u32">
  }) => Wgsl
  readonly rounds?: number
}): { readonly [K in keyof F]: Image }

// ---- 4. Images

interface Spot<A> {
  readonly uv: Value<"vec2f">
  readonly pixel: Value<"vec2u">
  /** Of this image, a `vec2f` in pixels. */
  readonly size: Value<"vec2f">
  /** `(uv)`, this image as it was in the last picture, and black after a cut. What reads it is painted in every picture. */
  readonly before: Image
  /** For how many pictures nothing else that it reads has changed. An image that settles mixes in `1 / (1 + still)`. */
  readonly still: Value<"u32">
  /** The other images of `also`, to be set. */
  readonly set: Values<A>
}
interface PaintOptions<A extends Extras> {
  /** For errors and timings. */
  readonly name: string
  readonly size?: EyeOptions<A>["size"]
  readonly every?: number
  readonly also?: A
  /** What stands in for it while something that it reads is `null`. Otherwise what reads it is left out too. */
  readonly instead?: Image
}
/** An image out of a shader that runs for each pixel and returns a `vec4f`. Smooth edges, fog, bloom, or a whole world. */
export declare function paint<const A extends Extras = {}>(
  options: PaintOptions<A> & { readonly color: (use: Spot<A>) => Wgsl }
): Image & { readonly also: { readonly [K in keyof A]: Image } }
/** The same for a block of pixels, looked up with a `vec3f`. */
export declare function block(options: {
  readonly name: string
  readonly size: readonly [width: number, height: number, depth: number]
  readonly color: (use: { readonly at: Value<"vec3f"> }) => Wgsl
}): Hole
/** Soft light around whatever is brighter than 1, and all of it brought down to what a screen can show. */
export declare function glow(image: Image, strength?: number): Image

// ---- 5. The picture

/** Every eye there is, also those of rows, as in `"portals.beyond"`. */
type EyeNames<D> = {
  [K in keyof D & string]: D[K] extends EyeField ? K
    : D[K] extends ListField<infer F, never> ? `${K}.${{ [N in keyof F & string]: F[N] extends EyeField ? N : never }[keyof F & string]}`
    : never
}[keyof D & string]
export interface Picture<G = Given> extends Is<"picture"> { readonly given: G }
export declare function picture<const D extends Declared>(options: {
  readonly given: Given<D>
  /**
   * Which things each eye sees. The order matters only for what lies flat, which is painted from the first to the last.
   * A map of shadows takes only what is solid.
   */
  readonly sees: { readonly [K in EyeNames<D>]: readonly Thing[] }
  readonly show: Image
}): Picture<Given<D>>

/** A picture that is ready to be shown. Only `load` makes one. */
export interface Loaded<G = Given> extends Is<"loaded"> {
  /** The picture of what there is now. `give` runs once for each time that it is painted. */
  readonly with: (give: (at: Moment) => Data<G>) => Shot
}
export interface Shot extends Is<"shot"> {}
export interface Moment {
  /** The pixels of the screen, for `Viewport.make(...screen)`. */
  readonly screen: Size
  /** Seconds since the last picture. */
  readonly seconds: number
}
/** `rect`, `circle`, `sprite` and `batch` stay as they are and are drawn over a picture. */
/** A place on the panel, in its pixels. */
interface Placed { readonly x: number; readonly y: number; readonly alpha?: number }
interface Flat extends Placed { readonly rotation?: number; readonly tint?: number }
export interface Node { readonly key: string; readonly [is]: "node" }
export interface Handle {
  /** For a bar, a menu or a first try, without a shader and without a picture. */
  readonly rect: (key: string, props: Flat & { readonly width: number; readonly height: number }) => Node
  readonly circle: (key: string, props: Flat & { readonly radius: number }) => Node
  readonly sprite: (key: string, image: Asset.Texture, props: Flat & { readonly width?: number; readonly height?: number }) => Node
  /**
   * A new `key` is a cut: nothing glides, and nothing of the last picture is mixed in. Another picture under the same key
   * goes on with what both have. What two pictures have in common, such as a mesh, is on the graphics card once. `sharpness` is the share of the screen's width that is painted, for `Quality.adaptive`.
   */
  readonly show: (key: string, shot: Shot, sharpness?: number) => Node
}

export interface Report {
  /** Milliseconds on the graphics card by the name of the eye or the image. */
  readonly times: Readonly<Record<string, number>>
  /** Megabytes by what holds them. */
  readonly memory: Readonly<Record<string, number>>
  /** What is slow or looks wrong, where it was declared, and what to write instead. */
  readonly notes: readonly string[]
}
export interface Settings extends Renderer.Resolution {
  readonly background?: number
  /** Defaults to `"srgb"`. `"display-p3"` shows stronger colours where the screen has them. */
  readonly colorSpace?: PredefinedColorSpace
  /**
   * Megabytes from which on images of rows get smaller, for an option in a menu. Without it pictures take what they need,
   * and the same happens when the graphics card has no more. Nothing is ever taken before it is needed.
   */
  readonly memory?: () => number
  readonly onReport?: (report: Report) => void
}
export interface Builder extends Renderer.Builder<Handle, Node> {
  /**
   * Compiles every shader that the picture can need and sends up what `first` has, so the first picture is as fast as any
   * other. While another picture is shown it takes a few milliseconds of each frame at most. It refuses, with the line in
   * your file, a shader that does not compile, one that reads more than the device can bind, a `carry` or a `set` that
   * nobody fills or nobody can see, and a function that is not in its file.
   */
  readonly load: <G>(
    picture: Picture<G>, options?: { readonly first?: Partial<Data<G>>; readonly onProgress?: (share: number) => void }
  ) => Effect.Effect<Loaded<G>, Renderer.Unavailable, Scope.Scope>
  /** One picture as a png in a size of its own, whatever is on the screen. */
  readonly photo: (shot: Shot, size: Size) => Effect.Effect<Blob, Renderer.Unavailable>
}
export declare function configure(settings?: Settings): Builder
export declare const scene: Builder["scene"]
export declare const load: Builder["load"]
export declare const photo: Builder["photo"]
/** Compiles every shader of a picture without a screen, for a test. */
export declare function check(picture: Is<"picture">): Effect.Effect<void>
