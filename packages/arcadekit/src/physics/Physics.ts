import type * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as Message from "../Message.js"
import type * as System from "../ecs/System.js"
import type * as Entity from "../ecs/Entity.js"
import type * as Resource from "../ecs/Resource.js"
import { PhysicsContacts, PhysicsDebug, type Geometry } from "../internal/world.js"

export type { Geometry } from "../internal/world.js"

/** Attach lazy inspector diagnostics to a frame resource without changing its checkpoint schema. */
export function withDiagnostics<R extends Resource.Any>(resource: R, inspect: (frame: Resource.Data<R>) => Geometry): R {
  return Object.freeze({ ...resource, [PhysicsDebug]: inspect })
}

/** Schema for the entity references stored in contacts, constraints and checkpoints. */
export const entityRef = Schema.Struct({
  index: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  generation: Schema.Int.check(Schema.isGreaterThan(0))
})

/** Stable, portable references. Resolve against the scene world for live handles. */
export class Contact extends Message.make("Contact", { input: {
  phase: Schema.Literals(["begin", "stay", "end"]),
  a: entityRef, b: entityRef, sensor: Schema.Boolean,
  substep: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
} }) {
  static readonly source = "engine"
}

/** Associate the solver's frame resource with its dimension-specific contact message. */
export function withContacts<S extends System.System, R extends Resource.Any>(
  system: S, resource: R, type: typeof Contact
): S {
  if (!Object.values(system.spec.write ?? {}).includes(resource)) throw new TypeError("Expected a writable physics frame")
  const source = Object.freeze({
    resource, type,
    read: (frame: { readonly contacts: readonly Contact[] }) => frame.contacts.map(contact => new type(contact))
  })
  return Object.freeze({ ...system, spec: Object.freeze({ ...system.spec, [PhysicsContacts]: source }) })
}

export interface Filter {
  readonly groups?: number
  readonly sensors?: "include" | "exclude" | "only"
  readonly exclude?: Entity.Ref
}

export interface Hit<V> {
  readonly entity: Entity.Ref
  readonly sensor: boolean
  readonly point: V
  readonly normal: V
  readonly distance: number
}

export interface Manifold<V> {
  /** World-space contact normal directed from the first body towards the second. */
  readonly normal: V
  readonly points: readonly V[]
  /** Sum of the normal impulses for this manifold in the final substep. */
  readonly impulse: number
}

export interface CharacterOptions<V> {
  /** Separation from obstacles, in metres. Defaults to 0.01. */
  readonly offset?: number
  readonly up?: V
  readonly slide?: boolean
  readonly snap?: number
  readonly maxSlope?: number
  readonly minSlide?: number
  readonly step?: { readonly height: number; readonly width: number; readonly includeDynamic?: boolean }
  readonly groups?: number
  readonly exclude?: Entity.Ref
}

export interface CharacterMotion<V> {
  readonly movement: V
  readonly grounded: boolean
  readonly collisions: readonly { readonly entity: Entity.Ref; readonly normal: V; readonly point: V }[]
}

/** Read-only results from the most recent physics phase. Distances are in metres. */
export interface Frame<V, P, S> {
  readonly contacts: readonly Contact[]
  /** Compute a safe displacement for a kinematic collider. The caller owns the velocity update. */
  readonly moveCharacter: (entity: Entity.Ref, desired: V, options?: CharacterOptions<V>) => Option.Option<CharacterMotion<V>>
  readonly manifolds: (a: Entity.Ref, b: Entity.Ref) => readonly Manifold<V>[]
  readonly raycast: (origin: V, direction: V, distance: number, filter?: Filter) => Option.Option<Hit<V>>
  readonly castShape: (shape: S, pose: P, direction: V, distance: number, filter?: Filter) => Option.Option<Hit<V>>
  readonly overlap: (shape: S, pose: P, filter?: Filter) => readonly Entity.Ref[]
  readonly point: (point: V, filter?: Filter) => readonly Entity.Ref[]
}
