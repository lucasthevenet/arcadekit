import * as Context from "effect/Context"
import type * as Schema from "effect/Schema"
import type { Facts } from "../../ecs/internal/facts.js"
import * as Query from "../../ecs/Query.js"
import * as System from "../../ecs/System.js"
import type * as Quat from "../../math/Quat.js"
import type * as Vec3 from "../../math/Vec3.js"
import * as Physics from "../Physics.js"
import { validate } from "../internal/definition.js"
import { frames, withContacts } from "../internal/frames.js"
import * as Body from "./Body.js"
import type * as Shape from "./Shape.js"

export type Vector = Vec3.Vec3
/** A query accepts a packed body pose or a position with optional orientation. */
export type Pose = Body.Pose | (Vector & { readonly rotation?: Quat.Quat })

export interface Options {
  readonly gravity?: Vector
  /** Typical dynamic body size in metres, used for solver tolerances. Defaults to 1. */
  readonly lengthUnit?: number
  /** Equal solver steps per simulation tick. Defaults to one. */
  readonly substeps?: number
}

/** The checked options of one definition. A checkpoint loads only under equal settings. */
export interface Settings {
  readonly gravity: Vector
  readonly lengthUnit: number
  readonly substeps: number
}

/** Two bodies met, as the scene hears it. */
export class Contact extends Physics.Contact {}
/** An entity with a body met another one, as a rule of that entity hears it. */
export class Touch extends Physics.Touch {
  static readonly engine = "3d"
}
export { type Filter } from "../Physics.js"
export type Hit = Physics.Hit<Vector>
export type Manifold = Physics.Manifold<Vector>
export type CharacterOptions = Physics.CharacterOptions<Vector>
export type CharacterMotion = Physics.CharacterMotion<Vector>
export type Frame = Physics.Frame<Vector, Pose, Shape.Shape>

const bodies = Query.make({
  read: [Body.Config], write: [Body.Pose, Body.Velocity, Body.Impulse]
})
/** The bodies of a world as a solver reads and writes them, in entity order. */
export type Rows = Query.Rows<typeof bodies>
export type Row = Query.Row<typeof bodies>
export type Link = Physics.Link<Body.Definition>
export type Snapshot = Physics.Snapshot<Body.Definition>
export type Restored = Physics.Restored<Vector, Pose, Shape.Shape>
/** What a 3D solver package implements. */
export type Solver = Physics.Solver<Settings, Body.Definition, Rows, Vector, Pose, Shape.Shape>

/**
 * The solver that runs 3D physics. A solver package provides it as a layer, such as `Rapier3D.layer`. One layer serves
 * every scene of the program, whatever its settings.
 */
export class Engine extends Context.Service<Engine, Solver>()("arcadekit/Physics3D/Engine") {}

export interface FrameResource {
  readonly kind: "Resource"
  readonly name: "Physics3D.Frame"
  readonly schema: Schema.ConstraintCodec<Frame, unknown>
  readonly initial: () => Frame
  /** A world with this resource needs an engine from the program that opens it. */
  readonly "~arcadekit/Services"?: (_: never) => Engine
}

/** What a scene with these physics has beside its entities. */
interface Known extends Facts {
  readonly needs: never
  readonly phase: "physics"
  readonly steps: true
  readonly writes: never
  readonly changes: never
  readonly after: never
  readonly before: never
  readonly suspends: never
  readonly hears: false
  readonly holds: FrameResource
}

/** The system that moves the bodies of a scene, with its settings. */
export interface Definition extends Settings, System.System<"Physics3D", Known, never, "3d"> {
  readonly engine: "3d"
  /** Contacts and queries of the last tick. A rule names it in `read`, and `$.world.resource` returns it. */
  readonly frame: FrameResource
}

/**
 * Describe the physics of a scene, without choosing a solver. It is a system, so list it in `systems`.
 *
 * It runs in the phase `physics`, on every entity with `Body.parts`. A behavior runs before it unless it says otherwise,
 * so a velocity it writes counts in the same tick. The program that runs the scene provides the solver
 * once, as a layer. Without one, the program does not compile.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Entity, Scene, Session } from "arcadekit"
 * import { Body, Physics3D, Shape } from "arcadekit/physics/3d"
 * import { Rapier3D } from "@arcadekit/rapier/3d"
 *
 * const physics = Physics3D.define({ gravity: { x: 0, y: -20, z: 0 }, substeps: 2 })
 * const Ball = Entity.make("Ball", { has: Body.parts(Body.dynamic({ shape: Shape.sphere(1) })) })
 * const Drop = Scene.simulation({ name: "Drop", entities: [Ball], systems: [physics] })
 * const DropLogic = Drop.logic({ init: $ => { $.world.spawn(Ball, { pose: { x: 0, y: 9, z: 0 } }) } })
 *
 * const program = Effect.gen(function*() {
 *   const game = yield* Session.run(Session.local(DropLogic))
 *   yield* game.tick()
 * })
 * export const run = program.pipe(Effect.provide(Rapier3D.layer))
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function define({ gravity = { x: 0, y: -9.81, z: 0 }, lengthUnit = 1, substeps = 1 }: Options = {}): Definition {
  validate([gravity.x, gravity.y, gravity.z], substeps)
  if (!Number.isFinite(lengthUnit) || !Number.isFinite(Math.fround(lengthUnit)) || Math.fround(lengthUnit) <= 0) {
    throw new RangeError("Expected a positive finite length unit")
  }
  const settings: Settings = Object.freeze({
    gravity: Object.freeze({ x: gravity.x, y: gravity.y, z: gravity.z }), lengthUnit, substeps
  })
  const { frame, step } = frames({
    name: "Physics3D.Frame", dimension: 3, engine: Engine, settings, body: Body.schema
  })
  const system = System.make("Physics3D", {
    phase: "physics", queries: { bodies }, write: [frame],
    step: $ => { $.frame = step($, $.frame, $.queries.bodies, $.dt) }
  })
  return withContacts(system, { ...settings, frame, engine: "3d" }, frame, Contact, Touch) as unknown as Definition
}
