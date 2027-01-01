import * as Arr from "effect/Array"
import * as Context from "effect/Context"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as SchemaGetter from "effect/SchemaGetter"
import type * as Entity from "../../ecs/Entity.js"
import type * as Resource from "../../ecs/Resource.js"
import type * as System from "../../ecs/System.js"
import { freeze } from "../../internal/data.js"
import { MissingEngine } from "../../internal/errors.js"
import {
  type ContactSource, type Geometry, type Load, PhysicsContacts, PhysicsDebug, PhysicsLoad, PhysicsServices
} from "../../internal/world.js"
import * as Physics from "../Physics.js"

const nothing: readonly never[] = Object.freeze([])
/** A world that has not stepped has no bodies, so nothing needs a solver to find nothing. */
const unstepped = {
  contacts: nothing, moveCharacter: () => Option.none(), manifolds: () => nothing, raycast: () => Option.none(),
  castShape: () => Option.none(), overlap: () => nothing, point: () => nothing
}

/**
 * The frame resource of one definition, and the step that replaces it.
 *
 * A frame is a snapshot and the solver that reads it. The snapshot is plain data, so saving it needs no solver. The
 * solver comes from the program that opened the simulation. A frame before the first tick has neither.
 */
export function frames<Settings, B, Rows, V, P, S, const N extends string, Id>({
  name, dimension, engine, settings, body
}: {
  readonly name: N
  readonly dimension: 2 | 3
  readonly engine: Context.Key<Id, Physics.Solver<Settings, B, Rows, V, P, S>>
  readonly settings: Settings
  readonly body: Schema.Codec<B>
}) {
  type Frame = Physics.Frame<V, P, S>
  type Snapshot = Physics.Snapshot<B>
  type Solver = Physics.Solver<Settings, B, Rows, V, P, S>
  interface Stepped {
    readonly snapshot: Snapshot
    /** Restored at most once per frame, when the first query asks for it. */
    readonly read: () => Physics.Restored<V, P, S>
  }

  const frames = new WeakMap<Frame, Stepped | undefined>()
  function steppedOf(frame: Frame) {
    if (!frames.has(frame)) throw new TypeError("Foreign physics frame")
    return frames.get(frame)
  }

  /** The types ask every program for the engine, so only untyped code gets here without one. */
  function solverIn(services: Context.Context<never>): Solver {
    const found = Context.getOrUndefined(services as Context.Context<Id>, engine)
    if (!found) throw new MissingEngine({ dimension })
    return found
  }

  function start(): Frame {
    const frame: Frame = Object.freeze({ ...unstepped })
    frames.set(frame, undefined)
    return frame
  }

  function wrap(solver: Solver, snapshot: Snapshot, restored?: Physics.Restored<V, P, S>): Frame {
    const read = () => restored ??= solver.restore(settings, snapshot)
    const frame: Frame = Object.freeze({
      contacts: snapshot.contacts,
      moveCharacter: (entity, desired, options) => read().moveCharacter(entity, desired, options),
      manifolds: (a, b) => read().manifolds(a, b),
      raycast: (origin, direction, distance, filter) => read().raycast(origin, direction, distance, filter),
      castShape: (shape, pose, direction, distance, filter) => read().castShape(shape, pose, direction, distance, filter),
      overlap: (shape, pose, filter) => read().overlap(shape, pose, filter),
      point: (point, filter) => read().point(point, filter)
    } satisfies Frame)
    frames.set(frame, { snapshot, read })
    return frame
  }

  function check(solver: Solver, snapshot: Snapshot) {
    if (snapshot.solver === solver.version) return
    throw new TypeError(`The physics was saved by ${snapshot.solver}, and this program runs ${solver.version}`)
  }

  const link = Schema.Struct({ entity: Physics.entityRef, config: body, body: Schema.Finite, collider: Schema.Finite })
  const metadata = { links: Schema.Array(link), contacts: Schema.Array(Physics.Contact) }
  const encodeMetadata = Schema.encodeSync(Schema.Struct(metadata))

  // Detect damaged binary data or entity mappings before deserialization.
  // This is a local save format. The checksum does not authenticate a sender.
  function checksum({ bytes, links, contacts }: Omit<Snapshot, "solver" | "ground">) {
    let hash = 0x811c9dc5
    for (const byte of bytes) hash = Math.imul(hash ^ byte, 0x01000193)
    const text = JSON.stringify(encodeMetadata({ links, contacts }))
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193)
    return hash >>> 0
  }

  const written = Schema.Literal(JSON.stringify(settings))
  // Snapshots own private binary data. Only an explicit checkpoint pays for Base64.
  const wire = Schema.Union([
    Schema.Struct({ settings: written }),
    Schema.Struct({
      settings: written, solver: Schema.String, bytes: Schema.Uint8ArrayFromBase64, checksum: Schema.Int, ...metadata
    })
  ])
  const parse = Schema.decodeUnknownSync(wire, { onExcessProperty: "error" })

  function decode(data: typeof wire.Type, services: Context.Context<never>, ground?: Physics.Ground): Frame {
    if (!("solver" in data)) return start()
    if (!data.bytes.length || checksum(data) !== data.checksum) throw new TypeError("Corrupt physics data")
    const { solver: version, bytes, links, contacts } = data
    const solver = solverIn(services)
    const snapshot: Snapshot = { solver: version, bytes, links: freeze(links), contacts, ground }
    check(solver, snapshot)
    return wrap(solver, snapshot, solver.restore(settings, snapshot))
  }
  const load = (data: unknown, services: Context.Context<never>, ground?: Physics.Ground) => decode(parse(data), services, ground)

  const schema = wire.pipe(Schema.decodeTo(Schema.declare<Frame>((u): u is Frame => frames.has(u as Frame)), {
    // A world reads its frame with `load`, which has the services. The schema alone can read only an empty frame.
    decode: SchemaGetter.transform((data: typeof wire.Type) => decode(data, Context.empty())),
    encode: SchemaGetter.transform((frame: Frame): typeof wire.Type => {
      const snapshot = steppedOf(frame)?.snapshot
      if (!snapshot) return { settings: written.literal }
      const { ground: _, ...data } = snapshot
      return { settings: written.literal, ...data, checksum: checksum(data) }
    })
  }))

  // Historical geometry is requested lazily through the same snapshots as ordinary queries.
  function inspect(frame: Frame): Geometry {
    const stepped = steppedOf(frame)
    if (!stepped) return { dimension, bytes: 0, bodies: 0, contacts: 0, lines: () => new Float32Array() }
    const { snapshot, read } = stepped
    return {
      dimension, bytes: snapshot.bytes.byteLength, bodies: snapshot.links.length,
      contacts: snapshot.contacts.reduce((count, c) => count + Number(c.phase !== "end"), 0),
      lines: () => read().lines()
    }
  }

  /** A frame whose answers leave out the bodies of some entities. */
  function past(frame: Frame, which: (entity: Entity.Ref) => boolean): Frame {
    const bodies = (steppedOf(frame)?.snapshot.links ?? []).flatMap(({ entity }) => which(entity) ? [entity] : [])
    const leave = <O extends { readonly exclude?: Entity.Ref | readonly Entity.Ref[] }>(options?: O) =>
      ({ ...options, exclude: [...Arr.ensure(options?.exclude ?? []), ...bodies] })
    return Object.freeze({
      ...frame,
      moveCharacter: (entity, desired, options) => frame.moveCharacter(entity, desired, leave(options)),
      raycast: (origin, direction, distance, filter) => frame.raycast(origin, direction, distance, leave(filter)),
      castShape: (shape, pose, direction, distance, filter) => frame.castShape(shape, pose, direction, distance, leave(filter)),
      overlap: (shape, pose, filter) => frame.overlap(shape, pose, leave(filter)),
      point: (point, filter) => frame.point(point, leave(filter))
    } satisfies Frame)
  }

  return {
    frame: Object.freeze({ name, schema, initial: start, [PhysicsDebug]: inspect, [PhysicsLoad]: load as Load }),
    /** Read a saved frame whose bodies stood on this ground. */
    load,
    /** What the bodies stood on in this frame. */
    groundOf: (frame: Frame) => steppedOf(frame)?.snapshot.ground,
    /** How many bodies there were in this frame. */
    bodiesIn: (frame: Frame) => steppedOf(frame)?.snapshot.links.length ?? 0,
    /** The same frame for whoever may not know of these entities, so that nothing meets them. It only answers questions. */
    without(frame: Frame, entities: readonly Entity.Ref[]): Frame {
      const gone = new Set(entities.map(({ index }) => index))
      return past(frame, ({ index }) => gone.has(index))
    },
    /** The same frame after these entities have gone. Nothing meets them, and the next step takes them out. */
    after(frame: Frame, gone: (entity: Entity.Ref) => boolean): Frame {
      if (!steppedOf(frame)?.snapshot.links.some(({ entity }) => gone(entity))) return frame
      const left = past(frame, gone)
      frames.set(left, steppedOf(frame))
      return left
    },
    /** Step the frame a system received. `system` is what its run function was given. */
    step(system: object, previous: Frame, rows: Rows, dt: number, ground?: Physics.Ground): Frame {
      const solver = solverIn((system as { readonly [PhysicsServices]: Context.Context<never> })[PhysicsServices])
      const snapshot = steppedOf(previous)?.snapshot
      if (snapshot) check(solver, snapshot)
      return wrap(solver, solver.step(settings, snapshot, rows, dt, ground))
    }
  }
}

/** Deliver the contacts a step leaves in its frame as messages of this dimension. */
export function withContacts<S extends System.System>(system: S, resource: Resource.Any, type: typeof Physics.Contact): S {
  const source: ContactSource = Object.freeze({
    resource, type,
    read: (frame: unknown) => (frame as { readonly contacts: readonly Physics.Contact[] }).contacts.map(contact => new type(contact))
  })
  return Object.freeze({ ...system, spec: Object.freeze({ ...system.spec, [PhysicsContacts]: source }) })
}
