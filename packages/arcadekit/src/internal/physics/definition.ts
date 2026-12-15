import type * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as Event from "../../Event.js"
import type * as Entity from "../../ecs/Entity.js"
import { freeze } from "../data.js"

const scalar = Schema.Finite.check(Schema.makeFilter(n => Number.isFinite(Math.fround(n))))
const nonnegative = scalar.check(Schema.isGreaterThanOrEqualTo(0))

export function bodySchema<S extends Schema.Top, J extends Schema.Top>(shape: S, joint: J) {
  return Schema.Struct({
    kind: Schema.Literals(["dynamic", "fixed", "kinematic"]),
    shape,
    joints: Schema.optionalKey(Schema.Array(joint)),
    sensor: Schema.optionalKey(Schema.Boolean),
    groups: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0xffff_ffff }))),
    density: Schema.optionalKey(scalar.check(Schema.isGreaterThan(0))),
    friction: Schema.optionalKey(nonnegative),
    restitution: Schema.optionalKey(Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }))),
    gravityScale: Schema.optionalKey(scalar),
    linearDamping: Schema.optionalKey(nonnegative),
    angularDamping: Schema.optionalKey(nonnegative),
    lockRotation: Schema.optionalKey(Schema.Boolean),
    ccd: Schema.optionalKey(Schema.Boolean),
    canSleep: Schema.optionalKey(Schema.Boolean)
  })
}

export function builders<B extends { readonly kind: "dynamic" | "fixed" | "kinematic" }>(schema: Schema.Codec<B>) {
  const check = Schema.decodeUnknownSync(schema, { onExcessProperty: "error" })
  const define = (kind: B["kind"]) => (options: Omit<B, "kind">): B => freeze(check({ ...options, kind }))
  return { dynamic: define("dynamic"), fixed: define("fixed"), kinematic: define("kinematic") }
}

export function settings(gravity: readonly number[], substeps: number) {
  if (!Number.isSafeInteger(substeps) || substeps < 1 || substeps > 64) throw new RangeError("Expected 1 to 64 substeps")
  if (!gravity.every(n => Number.isFinite(n) && Number.isFinite(Math.fround(n)))) {
    throw new RangeError("Expected finite gravity")
  }
}

export const ref = Schema.Struct({
  index: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  generation: Schema.Int.check(Schema.isGreaterThan(0))
})

/** Stable, portable references. Resolve against the scene world for live handles. */
export class Contact extends Event.make("Contact", {
  phase: Schema.Literals(["begin", "stay", "end"]),
  a: ref, b: ref, sensor: Schema.Boolean,
  substep: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
}) {}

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
