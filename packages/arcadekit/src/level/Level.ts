import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as SchemaGetter from "effect/SchemaGetter"
import * as SchemaIssue from "effect/SchemaIssue"
import * as Asset from "../assets/reference.js"
import * as Entity from "../ecs/Entity.js"
import { freeze } from "../internal/data.js"
import * as Mat4 from "../math/Mat4.js"
import type * as Vec2 from "../math/Vec2.js"
import { at, format, grid, InvalidLevel, placement, record, text, type Format, type Grid, type Output, type Placement } from "./read.js"
import { gltf } from "./gltf.js"
import { ldtk } from "./ldtk.js"
import { tiled } from "./tiled.js"

export { InvalidLevel, type Format, type Grid, type Placement }
export type Objects = Readonly<Record<string, Schema.ConstraintCodec<unknown, unknown>>>
type Item<T extends Objects, Side extends "Type" | "Encoded"> = {
  [K in keyof T & string]: Placement & { readonly _tag: K; readonly props: T[K][Side] }
}[keyof T & string]
export type Spawn<T extends Objects> = Item<T, "Type">
export interface Plan<T extends Objects, Side extends "Type" | "Encoded" = "Type"> {
  readonly format: Format
  readonly spawns: readonly Item<T, Side>[]
  readonly grids: readonly Grid[]
}
export interface Definition<T extends Objects> {
  readonly schema: Schema.Codec<Plan<T>, Plan<T, "Encoded">>
}

/** The editor class, LDtk identifier or glTF metadata type selects a property codec. */
export function define<const T extends Objects>(objects: T): Definition<T> {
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
      return true
    }))
  // Validate every cell on import and restore. A scene can check a frozen plan in constant time.
  const known = new WeakSet<Plan<T>>()
  const plan = Schema.declare<Plan<T>>((value): value is Plan<T> => known.has(value as Plan<T>))
  // Object.entries erases the correspondence between each literal tag and its codec.
  const codec = wire as Schema.Codec<Plan<T>, Plan<T, "Encoded">>
  const schema = codec.pipe(Schema.decodeTo(plan, {
    decode: SchemaGetter.transformEffect((data: Plan<T>) => Effect.try({
      try: () => {
        const value = freeze(data)
        known.add(value)
        return value
      },
      catch: cause => new SchemaIssue.InvalidValue({ message: String(cause) })
    })),
    encode: SchemaGetter.transform((data: Plan<T>) => data)
  }))
  return Object.freeze({ schema })
}

const readers = { tiled, ldtk, gltf }

/** Decode editor JSON before a tick. Checkpoints use the normalized plan schema. */
export function decode<T extends Objects>(definition: Definition<T>, source: Format, data: unknown): Effect.Effect<Plan<T>, InvalidLevel> {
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
export function asset<T extends Objects>(definition: Definition<T>, source: Format, url: string, options?: Asset.Options) {
  return Asset.from(url, Asset.loader("level/" + source, {
    decode: bytes => Effect.flatMap(Effect.try({
      try: () => new TextDecoder("utf-8", { fatal: true }).decode(bytes), catch: e => e
    }), json => decode(definition, source, json))
  }), options)
}

export const position = (item: Placement) => Mat4.position(item.transform)

/** Read a Tiled global tile ID (without transform flags) or LDtk IntGrid value. Empty cells and gaps return zero. */
export function tileAt<T extends Objects>(plan: Plan<T>, layer: string, point: Vec2.Vec2) {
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
