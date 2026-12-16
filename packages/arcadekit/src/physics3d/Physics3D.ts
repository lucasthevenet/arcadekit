import * as Context from "effect/Context"
import type * as Schema from "effect/Schema"
import type * as Physics from "../physics/Physics.js"
import { settings } from "../physics/internal/definition.js"
import type * as System from "../ecs/System.js"
import type * as Body from "./Body.js"
import type * as Shape from "./Shape.js"
import type * as Quat from "../math/Quat.js"
import type * as Vec3 from "../math/Vec3.js"

export type Vector = Vec3.Vec3
/** A query accepts a packed body pose or a position with optional orientation. */
export type Pose = Body.Pose | (Vector & { readonly rotation?: Quat.Quat })

export interface Options {
  readonly gravity?: Vector
  /** Typical dynamic body size in metres, used for solver tolerances. Defaults to 1. */
  readonly lengthUnit?: number
  /** Equal solver steps per simulation tick. Defaults to one. */
  readonly substeps?: number
  /** Also emit each contact as a scene fact. Register Contact on the scene. */
  readonly events?: boolean
}

export function define({ gravity = { x: 0, y: -9.81, z: 0 }, lengthUnit = 1, substeps = 1, events = false }: Options = {}) {
  settings([gravity.x, gravity.y, gravity.z], substeps)
  if (!Number.isFinite(lengthUnit) || !Number.isFinite(Math.fround(lengthUnit)) || Math.fround(lengthUnit) <= 0) {
    throw new RangeError("Expected a positive finite length unit")
  }
  return Object.freeze({
    gravity: Object.freeze({ x: gravity.x, y: gravity.y, z: gravity.z }), substeps, events,
    // Keep the serialized settings of existing metre-scale checkpoints unchanged.
    ...(lengthUnit !== 1 && { lengthUnit })
  })
}
export type Definition = ReturnType<typeof define>

export { Contact, type Filter } from "../physics/Physics.js"
export type Hit = Physics.Hit<Vector>
export type Manifold = Physics.Manifold<Vector>
export type CharacterOptions = Physics.CharacterOptions<Vector>
export type CharacterMotion = Physics.CharacterMotion<Vector>
export type Frame = Physics.Frame<Vector, Pose, Shape.Shape>

export interface FrameResource {
  readonly name: "Physics3D.Frame"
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

/** A scoped 3D engine can be provided by a Layer or acquired directly. */
export class Engine extends Context.Service<Engine, Integration>()("arcadekit/Physics3D/Engine") {}
