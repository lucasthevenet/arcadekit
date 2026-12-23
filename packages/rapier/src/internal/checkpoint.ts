import * as Schema from "effect/Schema"
import * as SchemaGetter from "effect/SchemaGetter"
import { Resource } from "arcadekit/ecs"
import { Physics } from "arcadekit/physics"
import { freeze } from "arcadekit/Utils"
import type { Binding, Material, Solver } from "./bodies.js"

export interface Snapshot<B extends Material> {
  readonly bytes: Uint8Array
  readonly links: readonly Binding<B>[]
  readonly contacts: readonly Physics.Contact[]
}

export interface World {
  readonly bodies: { len(): number }
  readonly colliders: {
    len(): number
    get(handle: number): {
      readonly handle: number
      parent(): { readonly handle: number } | null
      isSensor(): boolean
      collisionGroups(): number
    } | null
  }
  timestep: number
  takeSnapshot(): Uint8Array
  debugRender(): { readonly vertices: Float32Array }
  free(): void
}

export function restore<W extends World, B extends Material>(
  snapshot: Snapshot<B>, load: (bytes: Uint8Array) => W
): Solver<W, B> {
  const world = load(snapshot.bytes)
  if (!world) throw new TypeError("Invalid Rapier snapshot")
  try {
    const colliders = new Map<number, Binding<B>>()
    if (world.bodies.len() !== snapshot.links.length || world.colliders.len() !== snapshot.links.length) {
      throw new TypeError("Unexpected Rapier body count")
    }
    let index = -1
    for (const binding of snapshot.links) {
      const { entity, collider, body, config } = binding
      const c = world.colliders.get(collider)
      // Rapier's JS arena can find a slot by index even when the generation differs.
      if (entity.index <= index || colliders.has(collider) || !c || c.handle !== collider ||
          c.parent()?.handle !== body || c.isSensor() !== !!config.sensor ||
          c.collisionGroups() !== (config.groups ?? 0xffff_ffff)) {
        throw new TypeError("Invalid Rapier entity mapping")
      }
      index = entity.index
      colliders.set(collider, binding)
    }
    return { world, colliders }
  } catch (error) {
    world.free()
    throw error
  }
}

/** Snapshots own private binary data. Only explicit scene checkpoints pay for Base64. */
export function frames<B extends Material, F extends { readonly contacts: readonly Physics.Contact[] }, const N extends string>(
  name: N, version: string, settings: string, config: Schema.Codec<B>, empty: () => Snapshot<B>,
  validate: (snapshot: Snapshot<B>) => void, create: (snapshot: Snapshot<B>) => F
) {
  const link = Schema.Struct({ entity: Physics.entityRef, config, body: Schema.Finite, collider: Schema.Finite })
  const metadata = { links: Schema.Array(link), contacts: Schema.Array(Physics.Contact) }
  const encodeMetadata = Schema.encodeSync(Schema.Struct(metadata))

  // Detect damaged binary data or entity mappings before deserialization.
  // This is a local save format. The checksum does not authenticate a sender.
  function checksum({ bytes, links, contacts }: Snapshot<B>) {
    let hash = 0x811c9dc5
    for (const byte of bytes) hash = Math.imul(hash ^ byte, 0x01000193)
    const text = JSON.stringify(encodeMetadata({ links, contacts }))
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193)
    return hash >>> 0
  }

  const snapshots = new WeakMap<F, Snapshot<B>>()
  function unwrap(frame: F) {
    const snapshot = snapshots.get(frame)
    if (!snapshot) throw new TypeError("Foreign physics frame")
    return snapshot
  }
  function wrap(snapshot: Snapshot<B>) {
    const frame = freeze(create(snapshot))
    snapshots.set(frame, snapshot)
    return frame
  }

  const wire = Schema.Struct({
    version: Schema.Literal(version), settings: Schema.Literal(settings),
    bytes: Schema.Uint8ArrayFromBase64, checksum: Schema.Int, ...metadata
  })
  const frame = Schema.declare<F>((u): u is F => snapshots.has(u as F))
  const codec = wire.pipe(Schema.decodeTo(frame, {
    decode: SchemaGetter.transform((data: typeof wire.Type) => {
      if (!data.bytes.length || checksum(data) !== data.checksum) throw new TypeError("Corrupt Rapier data")
      const snapshot: Snapshot<B> = { bytes: data.bytes, links: freeze(data.links), contacts: data.contacts }
      validate(snapshot)
      return wrap(snapshot)
    }),
    encode: SchemaGetter.transform((value: F): typeof wire.Type => {
      const data = unwrap(value)
      return { ...data, version, settings, checksum: checksum(data) }
    })
  }))
  const resource = Resource.make(name, codec, () => wrap(empty()))
  return { resource, unwrap, wrap }
}
