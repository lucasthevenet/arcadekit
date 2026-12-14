import R from "@dimforge/rapier2d-compat"
import * as Schema from "effect/Schema"
import * as SchemaGetter from "effect/SchemaGetter"
import * as Resource from "../../ecs/Resource.js"
import { freeze } from "../../internal/data.js"
import * as Body from "../Body.js"
import * as Physics2D from "../Physics2D.js"
import type { Binding } from "./bodies.js"
import { queries, type Solver } from "./queries.js"

export interface Snapshot {
  readonly bytes: Uint8Array
  readonly links: readonly Binding[]
  readonly contacts: readonly Physics2D.Contact[]
}

const link = Schema.Struct({
  entity: Schema.Struct({
    index: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    generation: Schema.Int.check(Schema.isGreaterThan(0))
  }),
  config: Body.schema,
  body: Schema.Finite,
  collider: Schema.Finite
})

const metadata = { links: Schema.Array(link), contacts: Schema.Array(Physics2D.Contact) }
const encodeMetadata = Schema.encodeSync(Schema.Struct(metadata))

// Detect damaged binary data or entity mappings before deserialization.
// This is a local save format. The checksum does not authenticate a sender.
function checksum({ bytes, links, contacts }: Snapshot) {
  let hash = 0x811c9dc5
  for (const byte of bytes) hash = Math.imul(hash ^ byte, 0x01000193)
  const text = JSON.stringify(encodeMetadata({ links, contacts }))
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193)
  return hash >>> 0
}

export function restore(snapshot: Snapshot): Solver {
  const world = R.World.restoreSnapshot(snapshot.bytes)
  if (!world) throw new TypeError("Invalid Rapier snapshot")
  try {
    const colliders = new Map<number, Binding>()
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
export function frames(config: Physics2D.Definition, empty: Snapshot, read: (s: Snapshot) => Solver) {
  const snapshots = new WeakMap<Physics2D.Frame, Snapshot>()
  function unwrap(frame: Physics2D.Frame) {
    const snapshot = snapshots.get(frame)
    if (!snapshot) throw new TypeError("Foreign physics frame")
    return snapshot
  }
  function wrap(snapshot: Snapshot) {
    const frame = freeze({ contacts: snapshot.contacts, ...queries(() => read(snapshot)) })
    snapshots.set(frame, snapshot)
    return frame
  }

  const version = `rapier2d/${R.version()}/1`
  const settings = JSON.stringify(config)
  const wire = Schema.Struct({
    version: Schema.Literal(version), settings: Schema.Literal(settings),
    bytes: Schema.Uint8ArrayFromBase64, checksum: Schema.Int, ...metadata
  })
  const frame = Schema.declare<Physics2D.Frame>((u): u is Physics2D.Frame => snapshots.has(u as Physics2D.Frame))
  const codec = wire.pipe(Schema.decodeTo(frame, {
    decode: SchemaGetter.transform((data: typeof wire.Type) => {
      if (!data.bytes.length || checksum(data) !== data.checksum) throw new TypeError("Corrupt Rapier data")
      const snapshot: Snapshot = { bytes: data.bytes, links: freeze(data.links), contacts: data.contacts }
      read(snapshot)
      return wrap(snapshot)
    }),
    encode: SchemaGetter.transform((value: Physics2D.Frame): typeof wire.Type => {
      const data = unwrap(value)
      return { ...data, version, settings, checksum: checksum(data) }
    })
  }))
  const resource: Physics2D.FrameResource = Resource.make("Physics2D.Frame", codec, () => wrap(empty))
  return { resource, unwrap, wrap }
}
