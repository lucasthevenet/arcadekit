import * as Context from "effect/Context"
import type * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as Event from "../Event.js"
import type * as Entity from "../ecs/Entity.js"
import type * as System from "../ecs/System.js"
import type * as Body from "./Body.js"
import type * as Shape from "./Shape.js"

export interface Vector {
  readonly x: number
  readonly y: number
}

export interface Pose extends Vector {
  readonly angle?: number
}

export interface Options {
  readonly gravity?: Vector
  /** Equal solver steps per simulation tick. Defaults to one. */
  readonly substeps?: number
  /** Also emit each contact as a scene fact. Register Contact on the scene. */
  readonly events?: boolean
}

export function define({ gravity = { x: 0, y: -9.81 }, substeps = 1, events = false }: Options = {}) {
  if (!Number.isSafeInteger(substeps) || substeps < 1 || substeps > 64) throw new RangeError("Expected 1 to 64 substeps")
  if (![gravity.x, gravity.y].every(n => Number.isFinite(n) && Number.isFinite(Math.fround(n)))) {
    throw new RangeError("Expected finite gravity")
  }
  return Object.freeze({ gravity: Object.freeze({ x: gravity.x, y: gravity.y }), substeps, events })
}
export type Definition = ReturnType<typeof define>

const ref = Schema.Struct({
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

export interface Hit {
  readonly entity: Entity.Ref
  readonly sensor: boolean
  readonly point: Vector
  readonly normal: Vector
  readonly distance: number
}

export interface Manifold {
  /** World-space contact normal directed from the first body towards the second. */
  readonly normal: Vector
  readonly points: readonly Vector[]
  /** Sum of the normal impulses for this manifold in the final substep. */
  readonly impulse: number
}

/** Read-only results from the most recent physics phase. Distances are in metres. */
export interface Frame {
  readonly contacts: readonly Contact[]
  readonly manifolds: (a: Entity.Ref, b: Entity.Ref) => readonly Manifold[]
  readonly raycast: (origin: Vector, direction: Vector, distance: number, filter?: Filter) => Option.Option<Hit>
  readonly castShape: (shape: Shape.Shape, pose: Pose, direction: Vector, distance: number, filter?: Filter) => Option.Option<Hit>
  readonly overlap: (shape: Shape.Shape, pose: Pose, filter?: Filter) => readonly Entity.Ref[]
  readonly point: (point: Vector, filter?: Filter) => readonly Entity.Ref[]
}

export interface FrameResource {
  readonly name: "Physics2D.Frame"
  readonly schema: Schema.ConstraintCodec<Frame, unknown>
  readonly initial: () => Frame
}

type Component = (typeof Body.parts)[keyof typeof Body.parts]
export interface Integration {
  readonly frame: FrameResource
  readonly components: readonly Component[]
  readonly resources: readonly [FrameResource]
  readonly systems: readonly System.System<System.Spec<Component, FrameResource, never>>[]
}

/** A scoped 2D engine can be provided by a Layer or acquired directly. */
export class Engine extends Context.Service<Engine, Integration>()("arcadekit/Physics2D/Engine") {}
