import type { Entity } from "arcadekit/ecs"
import type { Quat, Vec3 } from "arcadekit/math"
import type { Physics } from "arcadekit/physics"
import type { Joint, Physics3D } from "arcadekit/physics/3d"
import type { Words } from "./native.js"

/** What the solver reads of a body in either dimension. */
export interface Config<Shape> {
  readonly kind: "fixed" | "kinematic" | "dynamic"
  readonly shape: Shape
  readonly joints?: readonly { readonly parent: Entity.Ref }[]
  readonly friction?: number
  readonly restitution?: number
  readonly density?: number
  readonly gravityScale?: number
  readonly linearDamping?: number
  readonly angularDamping?: number
  readonly groups?: number
  readonly sensor?: boolean
  readonly canSleep?: boolean
  readonly lockRotation?: boolean
}

/** The types of one dimension. `solid` is a shape that a query can take. */
export interface Types {
  readonly settings: { readonly substeps: number }
  readonly shape: { readonly kind: string }
  readonly solid: this["shape"]
  readonly body: Config<this["shape"]>
  readonly row: object
  readonly vector: object
  readonly pose: object
}
export type Link<T extends Types> = Physics.Link<T["body"]>
export type Snapshot<T extends Types> = Physics.Snapshot<T["body"]>
export type Row<T extends Types> = T["row"] & {
  readonly entity: Entity.Entity
  readonly body: T["body"]
  /** The index of the entity is only a name, and what tells which body joined first is the order of the rows. */
  readonly inTurn?: boolean
}
export interface Rows<T extends Types> { readonly forEach: (use: (row: Row<T>) => undefined) => void }
export type Solver<T extends Types> = Physics.Solver<T["settings"], T["body"], Rows<T>, T["vector"], T["pose"], T["solid"]>
export type Joined<T extends Types> = NonNullable<T["body"]["joints"]>[number]

export interface Start {
  readonly position: Vec3.Vec3
  readonly rotation: Quat.Quat
  readonly linear: Vec3.Vec3
  readonly angular: Vec3.Vec3
}

/**
 * What one dimension adds to the shared solver. Jolt has space only, so the plane is the part of it at z = 0, where bodies
 * turn around z.
 */
export interface Space<T extends Types> {
  /**
   * Part of every checkpoint: the release of Jolt, and a number to raise when `native/` or this package changes how bodies move,
   * the layout of the bytes or the ids. Pages with another one would go apart, so they refuse each other's checkpoints.
   */
  readonly version: string
  readonly flat: boolean
  readonly world: (settings: T["settings"]) => Pick<Physics3D.Settings, "gravity" | "lengthUnit">
  /** Throws for a body or a shape that did not come from its constructor and is none. */
  readonly checkBody: (body: T["body"]) => void
  readonly checkSolid: (shape: T["solid"]) => T["solid"]
  readonly write: (words: Words, shape: T["shape"]) => void
  /** At a density of one, where that of the solid in Jolt is another. */
  readonly mass?: (shape: T["shape"]) => { readonly mass: number; readonly inertia: number }
  /** A shape without an inside. */
  readonly hollow: (shape: T["shape"]) => boolean
  /** The name of a shape that has one. Equal ones share it, also after a load, when they are other objects. */
  readonly nameOf?: (shape: T["shape"]) => string | undefined
  readonly joint: (joint: Joined<T>) => Joint.Definition
  readonly place: (vector: T["vector"]) => Vec3.Vec3
  readonly vector: (place: Vec3.Vec3) => T["vector"]
  readonly rotation: (pose: T["pose"]) => Quat.Quat
  readonly start: (row: T["row"]) => Start
  readonly pushed: (row: T["row"]) => boolean
  /** The numbers of a row, as `step` in `native/jolt.cpp` reads them for this dimension. */
  readonly send: (words: Words, row: T["row"]) => void
  /** How many numbers `step` gives back for a row. */
  readonly size: number
  /** Write them into the row, and clear its impulse. */
  readonly receive: (row: T["row"], from: Float32Array, at: number) => void
}
