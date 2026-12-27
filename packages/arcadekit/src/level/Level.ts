import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as SchemaGetter from "effect/SchemaGetter"
import * as SchemaIssue from "effect/SchemaIssue"
import * as Asset from "../assets/reference.js"
import * as Entity from "../ecs/Entity.js"
import { freeze } from "../internal/data.js"
import type * as Node2D from "../Node2D.js"
import * as Mat4 from "../math/Mat4.js"
import * as Scalar from "../math/Scalar.js"
import type * as Vec2 from "../math/Vec2.js"
import { at, format, grid, InvalidLevel, placement, record, text, type Format, type Grid, type Output, type Placement } from "./read.js"
import { gltf } from "./gltf.js"
import { ldtk } from "./ldtk.js"
import { tiled } from "./tiled.js"

export { InvalidLevel, type Format, type Grid, type Placement }
export { type Sections, world, type World } from "./world.js"
export type Objects = Readonly<Record<string, Schema.ConstraintCodec<unknown, unknown>>>
type Item<T extends Objects, Side extends "Type" | "Encoded"> = {
  [K in keyof T & string]: Placement & { readonly _tag: K; readonly props: T[K][Side] }
}[keyof T & string]
export type Spawn<T extends Objects> = Item<T, "Type">
/** What one editor file holds. `L` are the names of its tile layers. */
export interface Plan<T extends Objects, L extends string = string, Side extends "Type" | "Encoded" = "Type"> {
  readonly format: Format
  readonly spawns: readonly Item<T, Side>[]
  readonly grids: readonly (Grid & { readonly layer: L })[]
}
export interface Definition<T extends Objects, L extends string = string> {
  readonly schema: Schema.Codec<Plan<T, L>, Plan<T, L, "Encoded">>
}

/**
 * The object types of a map, and its tile layers. The editor class, LDtk identifier or glTF metadata type selects a property
 * codec. An object type or a tile layer that a file has and this does not is an error of the import. A layer in a group is
 * named with its group, as in `"Room/Walls"`.
 */
export function define<const T extends Objects, const L extends string = never>(
  objects: T, { tiles = [] }: { readonly tiles?: readonly L[] } = {}
): Definition<T, L> {
  for (const layer of tiles) if (!layer.trim()) throw new TypeError("Expected a nonempty tile layer")
  const layers = new Set<string>(tiles)
  const variants = Object.entries(objects).map(([tag, props]) => {
    if (!tag.trim()) throw new TypeError("Expected a nonempty object type")
    return Schema.Struct({ _tag: Schema.Literal(tag), ...placement, props })
  })
  const item = variants.length ? Schema.Union(variants) : Schema.Never
  const wire = Schema.Struct({ format, spawns: Schema.Array(item), grids: Schema.Array(grid) })
    .check(Schema.makeFilter(plan => {
      const ids = new Set<string>()
      for (const spawn of plan.spawns) {
        if (ids.has(spawn.id)) return `Duplicate spawn id ${spawn.id}`
        ids.add(spawn.id)
      }
      for (const { layer } of plan.grids) {
        if (!layers.has(layer)) return `The definition has no tile layer ${JSON.stringify(layer)}. Its tiles are ${JSON.stringify(tiles)}`
      }
      return true
    }))
  // Validate every cell on import and restore. A frozen plan is then checked in constant time.
  const known = new WeakSet<Plan<T, L>>()
  const plan = Schema.declare<Plan<T, L>>((value): value is Plan<T, L> => known.has(value as Plan<T, L>))
  // Object.entries erases the correspondence between each literal tag and its codec, and the filter that of the layers.
  const codec = wire as Schema.Codec<Plan<T>, Plan<T, string, "Encoded">> as Schema.Codec<Plan<T, L>, Plan<T, L, "Encoded">>
  const schema = codec.pipe(Schema.decodeTo(plan, {
    decode: SchemaGetter.transformEffect((data: Plan<T, L>) => Effect.try({
      try: () => {
        const value = freeze(data)
        known.add(value)
        return value
      },
      catch: cause => new SchemaIssue.InvalidValue({ message: String(cause) })
    })),
    encode: SchemaGetter.transform((data: Plan<T, L>) => data)
  }))
  return Object.freeze({ schema })
}

const readers = { tiled, ldtk, gltf }

/** Decode editor JSON before a tick. Checkpoints use the normalized plan schema. */
export function decode<T extends Objects, L extends string>(
  definition: Definition<T, L>, source: Format, data: unknown
): Effect.Effect<Plan<T, L>, InvalidLevel> {
  return Effect.try({
    try: () => {
      if (!Object.hasOwn(readers, source)) throw new TypeError("Unknown editor format")
      const out: Output = { spawns: [], grids: [] }
      const raw = record(typeof data === "string" ? JSON.parse(data) : data, "source")
      readers[source](raw, out)
      return at(source, "plan", () => Schema.decodeUnknownSync(definition.schema, {
        onExcessProperty: "error"
      })({ format: source, ...out }))
    },
    catch: cause => cause instanceof InvalidLevel ? cause : new InvalidLevel({ format: source, path: "$", reason: String(cause) })
  })
}

/** A regular Asset reference, including integrity, cache sharing and scoped lifetime. */
export function asset<T extends Objects, L extends string>(
  definition: Definition<T, L>, source: Format, url: string, options?: Asset.Options
) {
  return Asset.from(url, Asset.loader("level/" + source, {
    decode: bytes => Effect.flatMap(Effect.try({
      try: () => new TextDecoder("utf-8", { fatal: true }).decode(bytes), catch: e => e
    }), json => decode(definition, source, json))
  }), options)
}

export const position = (item: Placement) => Mat4.position(item.transform)

/** Read a Tiled global tile ID (without transform flags) or LDtk IntGrid value. Empty cells and gaps return zero. */
export function tileAt<L extends string>(
  plan: { readonly format: Format; readonly grids: readonly (Grid & { readonly layer: L })[] }, layer: NoInfer<L>, point: Vec2.Vec2
) {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) throw new RangeError("Invalid tile position")
  for (const g of plan.grids) {
    if (g.layer !== layer) continue
    const x = Math.floor((point.x - g.origin.x) / g.cellWidth)
    const y = Math.floor((point.y - g.origin.y) / g.cellHeight)
    if (x < 0 || x >= g.width || y < 0 || y >= g.height) continue
    const raw = g.data[y * g.width + x]!
    return plan.format === "tiled" ? raw & 0x0fff_ffff : raw
  }
  return 0
}

type Handler<Item, R> = ((item: Item, at: Node2D.Pose) => Effect.Effect<unknown, never, R>) | "marker"
type Adding<T extends Objects> = { readonly [K in keyof T & string]: Handler<Extract<Spawn<T>, { readonly _tag: K }>, any> }
type NeedsOf<H> = { [K in keyof H]: H[K] extends (...args: never) => Effect.Effect<unknown, never, infer R> ? R : never }[keyof H]

/**
 * Add a node for each object of a map, in `make` and in the order of the file. Every object type needs a handler, or the
 * word `"marker"` when it stands for no node. A handler gets the object, and where it is with its rotation, for
 * `Node2D.place`. An object of a map in space has its whole `transform`.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Node, Node2D } from "arcadekit"
 * import { Level } from "arcadekit/level"
 *
 * const Cave = Level.define({ Coin: Schema.Struct({ points: Schema.Int }), Start: Schema.Struct({}) })
 *
 * class Coin extends Node.Service<Coin>()("Coin", {
 *   make: ({ at, points }: { readonly at: Node2D.At; readonly points: number }) => Effect.as(Node2D.place(at), { points })
 * }) {}
 * export class Section extends Node.Service<Section>()("Section", {
 *   props: Schema.Struct({ map: Cave.schema }),
 *   make: ({ map }) => Level.add(map, {
 *     Coin: (item, at) => Coin.add(item.id, { at, points: item.props.points }),
 *     Start: "marker"
 *   })
 * }) {}
 * ```
 */
export const add = <T extends Objects, H extends Adding<T>>(
  map: Plan<T>, handlers: H & { readonly [K in Exclude<keyof H, keyof T>]: never }
): Effect.Effect<void, never, NeedsOf<H>> => Effect.forEach(map.spawns, item => {
  if (!Object.hasOwn(handlers, item._tag)) throw new TypeError(`Missing handler for ${item._tag}`)
  const handler = handlers[item._tag] as Handler<typeof item, NeedsOf<H>>
  if (handler === "marker") return Effect.void
  const { x, y } = position(item)
  return handler(item, { x, y, angle: Scalar.atan2(item.transform[1], item.transform[0]) })
}, { discard: true })

const natural = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
export const linksSchema = Schema.Array(Schema.Struct({
  id: text, entity: Schema.Struct({ index: natural, generation: Schema.Int.check(Schema.isGreaterThan(0)) })
}))
export type Links = typeof linksSchema.Type
type Handlers<T extends Objects> = {
  readonly [K in keyof T & string]: (spawn: Extract<Spawn<T>, { readonly _tag: K }>) => Entity.Entity | undefined
}

/** Route each placement to a typed prefab factory. Return undefined for markers. */
export function spawn<T extends Objects>(plan: Plan<T>, handlers: Handlers<NoInfer<T>>): Links {
  const links: Links[number][] = []
  for (const item of plan.spawns) {
    if (!Object.hasOwn(handlers, item._tag)) throw new TypeError(`Missing spawn handler for ${item._tag}`)
    const entity = handlers[item._tag](item as never)
    if (entity !== undefined) {
      if (!Number.isSafeInteger(entity.index) || !Number.isSafeInteger(entity.generation)) throw new TypeError("Expected a live entity")
      links.push({ id: item.id, entity: Entity.ref(entity) })
    }
  }
  return freeze(links)
}

/** Unload only the original generations. Already collected or recycled objects are skipped. */
export function despawn(world: {
  readonly resolve: (ref: Entity.Ref) => Option.Option<Entity.Entity>
  readonly despawn: (id: Entity.Entity) => undefined
}, links: Links) {
  for (const { entity } of links) {
    const live = world.resolve(entity)
    if (Option.isSome(live)) world.despawn(live.value)
  }
}
