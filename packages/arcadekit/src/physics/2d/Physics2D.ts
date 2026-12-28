import * as Context from "effect/Context"
import type * as Schema from "effect/Schema"
import * as Phase from "../../ecs/Phase.js"
import * as Query from "../../ecs/Query.js"
import * as System from "../../ecs/System.js"
import * as Physics from "../Physics.js"
import { validate } from "../internal/definition.js"
import { frames, withContacts } from "../internal/frames.js"
import * as Body from "./Body.js"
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
}

/** The checked options of one definition. A checkpoint loads only under equal settings. */
export interface Settings {
  readonly gravity: Vector
  readonly substeps: number
}

export class Contact extends Physics.Contact {}
export { type Filter } from "../Physics.js"
export type Hit = Physics.Hit<Vector>
export type Manifold = Physics.Manifold<Vector>
export type CharacterOptions = Physics.CharacterOptions<Vector>
export type CharacterMotion = Physics.CharacterMotion<Vector>
export type Frame = Physics.Frame<Vector, Pose, Shape.Shape>

type Parts = typeof Body.parts
const bodies: Query.Query<Pick<Parts, "body">, Omit<Parts, "body">, never> = Query.make({
  read: { body: Body.Config },
  write: { pose: Body.Pose, velocity: Body.Velocity, impulse: Body.Impulse }
})
export type Row = Query.Row<typeof bodies> & Physics.Timed
/** The bodies of a world as a solver reads and writes them, in entity order. */
export interface Rows {
  readonly count: number
  readonly forEach: (visit: (row: Row) => undefined) => undefined
}
export type Link = Physics.Link<Body.Definition>
export type Snapshot = Physics.Snapshot<Body.Definition>
export type Restored = Physics.Restored<Vector, Pose, Shape.Shape>
/** What a 2D solver package implements. */
export type Solver = Physics.Solver<Settings, Body.Definition, Rows, Vector, Pose, Shape.Shape>

/**
 * The solver that runs 2D physics. A solver package provides it as a layer, such as `Rapier2D.layer`. One layer serves
 * every game of the program, whatever its settings.
 */
export class Engine extends Context.Service<Engine, Solver>()("arcadekit/Physics2D/Engine") {}

export interface FrameResource {
  readonly name: "Physics2D.Frame"
  readonly schema: Schema.ConstraintCodec<Frame, unknown>
  readonly initial: () => Frame
  /** A world with this resource needs an engine from the program that opens it. */
  readonly "~arcadekit/Services"?: (_: never) => Engine
}

type Component = Parts[keyof Parts]

/** Physics for `World.define`: the settings, and the components, resources and systems that run them. */
export interface Definition extends Settings {
  /** Contacts and queries of the last tick, as a resource a system reads or `world.resource` returns. */
  readonly frame: FrameResource
  readonly components: readonly Component[]
  readonly resources: readonly [FrameResource]
  /** One system named `Physics2D`, in `Phase.physics`. */
  readonly systems: readonly System.System<System.Spec<Component, FrameResource, never>>[]
}

/** @internal */
export function settingsOf({ gravity = { x: 0, y: -9.81 }, substeps = 1 }: Options = {}): Settings {
  validate([gravity.x, gravity.y], substeps)
  return Object.freeze({ gravity: Object.freeze({ x: gravity.x, y: gravity.y }), substeps })
}

/**
 * Describe the physics of an ECS world, without choosing a solver. For a few bodies that each have a name, `Body2D.make`
 * needs no world.
 *
 * Pass the definition to `World.define`, or spread it to add components, resources and systems of your own. The program
 * that runs the game provides the solver once, as a layer. Without one, the program does not compile.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Session } from "arcadekit"
 * import { World } from "arcadekit/ecs"
 * import { Body, Physics2D, Shape } from "arcadekit/physics/2d"
 * import { Rapier2D } from "@arcadekit/rapier/2d"
 *
 * const physics = Physics2D.define({ gravity: { x: 0, y: -20 }, substeps: 2 })
 * const Hail = World.define(physics)
 * const stone = Body.dynamic({ shape: Shape.circle(0.1) })
 *
 * class Storm extends Node.Service<Storm>()("Storm", {
 *   make: () => World.add("Hail", Hail, world => { world.spawn(Body.prefab, Body.at(stone, { x: 0, y: 8 })) })
 * }) {}
 *
 * const program = Effect.gen(function*() {
 *   const session = yield* Session.run(Node.simulation(Storm))
 *   yield* session.tick()
 * })
 * export const run = program.pipe(Effect.provide(Rapier2D.layer))
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function define(options: Options = {}): Definition {
  const settings = settingsOf(options)
  const { frame, step } = frames({
    name: "Physics2D.Frame", dimension: 2, engine: Engine, settings, body: Body.schema
  })
  const system = System.define("Physics2D", {
    phase: Phase.physics, query: bodies, write: { frame }
  }).make($ => {
    $.resources.frame = step($, $.resources.frame, $.rows, $.dt)
  })
  return Object.freeze({
    ...settings, frame, components: Object.freeze(Object.values(Body.parts)),
    resources: Object.freeze([frame] as const), systems: Object.freeze([withContacts(system, frame, Contact)])
  })
}
