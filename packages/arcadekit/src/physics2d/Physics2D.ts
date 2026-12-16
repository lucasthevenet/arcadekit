import * as Context from "effect/Context"
import type * as Schema from "effect/Schema"
import type * as Physics from "../physics/Physics.js"
import { settings } from "../physics/internal/definition.js"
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
  settings([gravity.x, gravity.y], substeps)
  return Object.freeze({ gravity: Object.freeze({ x: gravity.x, y: gravity.y }), substeps, events })
}
export type Definition = ReturnType<typeof define>

export { Contact, type Filter } from "../physics/Physics.js"
export type Hit = Physics.Hit<Vector>
export type Manifold = Physics.Manifold<Vector>
export type CharacterOptions = Physics.CharacterOptions<Vector>
export type CharacterMotion = Physics.CharacterMotion<Vector>
export type Frame = Physics.Frame<Vector, Pose, Shape.Shape>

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
