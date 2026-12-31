import type * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as Message from "../Message.js"
import type * as Entity from "../ecs/Entity.js"

export { MissingEngine } from "../internal/errors.js"
export type { Geometry } from "../internal/world.js"

/** Schema for the entity references stored in contacts, constraints and checkpoints. */
export const entityRef = Schema.Struct({
  index: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  generation: Schema.Int.check(Schema.isGreaterThan(0))
})

/** Stable, portable references. Resolve them against the world for live handles. */
export class Contact extends Message.make("Contact", {
  phase: Schema.Literals(["begin", "stay", "end"]),
  a: entityRef, b: entityRef, sensor: Schema.Boolean,
  substep: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
}) {}

export interface Filter {
  readonly groups?: number
  readonly sensors?: "include" | "exclude" | "only"
  /** The bodies to leave out, one or a list. A reference to an entity that is gone leaves out nothing. */
  readonly exclude?: Entity.Ref | readonly Entity.Ref[]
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
  /** The bodies to go through, one or a list, as in a `Filter`. */
  readonly exclude?: Entity.Ref | readonly Entity.Ref[]
}

export interface CharacterMotion<V> {
  readonly movement: V
  readonly grounded: boolean
  readonly collisions: readonly { readonly entity: Entity.Ref; readonly normal: V; readonly point: V }[]
}

/** Questions about the bodies of one world. Distances are in metres. */
export interface Queries<V, P, S> {
  /** Compute a safe displacement for a kinematic collider. The caller owns the velocity update. */
  readonly moveCharacter: (entity: Entity.Ref, desired: V, options?: CharacterOptions<V>) => Option.Option<CharacterMotion<V>>
  readonly manifolds: (a: Entity.Ref, b: Entity.Ref) => readonly Manifold<V>[]
  readonly raycast: (origin: V, direction: V, distance: number, filter?: Filter) => Option.Option<Hit<V>>
  readonly castShape: (shape: S, pose: P, direction: V, distance: number, filter?: Filter) => Option.Option<Hit<V>>
  readonly overlap: (shape: S, pose: P, filter?: Filter) => readonly Entity.Ref[]
  readonly point: (point: V, filter?: Filter) => readonly Entity.Ref[]
}

/** Read-only results from the most recent physics phase. A world that has not ticked yet has no contacts and no hits. */
export interface Frame<V, P, S> extends Queries<V, P, S> {
  readonly contacts: readonly Contact[]
}

/**
 * How many ticks go by for a body in one tick of its world. Without it that is 1. Its velocity and its impulse come in the
 * time of the world already, so what is left for a solver is gravity, damping, and that a body at 0 is held where it is.
 */
export interface Paced {
  readonly pace?: number
}

/** One entity in a solver: the body it was built from and the handles the solver gave it. */
export interface Link<B> {
  readonly entity: Entity.Ref
  readonly config: B
  readonly body: number
  readonly collider: number
}

/** A part of the ground that contacts and hits name as if it were a body, such as the land of one section of a world. */
export interface Piece {
  readonly entity: Entity.Ref
  /** Its first corner, in cells from the origin of the ground. */
  readonly x: number
  readonly z: number
  /** How many cells it has along x and along z. No two pieces share one. */
  readonly wide: number
  readonly deep: number
  /** As those of a body. */
  readonly friction: number
  readonly restitution: number
  readonly groups: number
}

/** A part of the world, from above. */
export interface Area {
  readonly left: number
  readonly near: number
  readonly right: number
  readonly far: number
}

/**
 * The land that the bodies of a world in space stand on. It never changes: other land is another ground.
 *
 * It is a grid of corners with a height each. The cell from (x, z) to (x + 1, z + 1) is two triangles that share the edge
 * between those two corners. It comes in tiles of 32 by 32 cells, and tile `i, j` begins at the corner `32 * i, 32 * j`.
 */
export interface Ground {
  /** The side of a cell. */
  readonly cell: number
  /** Where corner 0, 0 is. */
  readonly origin: { readonly x: number; readonly z: number }
  /** No two of them are 16,384 cells apart. */
  readonly pieces: readonly Piece[]
  /** The tiles that are not the same as in another ground on the same corners. Without one it is all of them. */
  readonly changed: (from?: Ground) => readonly (readonly [i: number, j: number])[]
  /**
   * Where this ground is not the same as the one of the tick before, or all of it without one. What touches or sleeps there
   * has to look for the ground anew, and the solver goes through these in their order.
   */
  readonly wakes: (from?: Ground) => readonly Area[]
  /** All of a tile lies between these heights. Nothing for a tile without ground. */
  readonly range: (i: number, j: number) => readonly [low: number, high: number] | undefined
  /** The heights of 35 by 35 corners, along x first: those of the tile, with one before it and two after. A hole is `Infinity`. */
  readonly heights: (i: number, j: number) => Float32Array
}

/** A solver's state after one tick, as plain data. It holds everything the next tick depends on. */
export interface Snapshot<B> {
  /** The `version` of the solver that wrote the bytes, and the only one that reads them. */
  readonly solver: string
  readonly bytes: Uint8Array
  /** One entry per body, in entity order. */
  readonly links: readonly Link<B>[]
  readonly contacts: readonly Contact[]
  /** What the bodies stood on in that tick. Whoever saves a snapshot saves this in a way of its own. */
  readonly ground?: Ground | undefined
}

/** The queries of one snapshot, with the outline of its colliders for the inspector. */
export interface Restored<V, P, S> extends Queries<V, P, S> {
  /** Pairs of endpoints, one coordinate after another. */
  readonly lines: () => Float32Array
}

/**
 * What a solver package implements, as `Physics2D.Solver` or `Physics3D.Solver`. One solver serves every world that
 * runs under its layer. Rollback and branches hand it snapshots in any order, so it may keep a live world only as a
 * cache.
 *
 * `settings` is the same object for every call of one definition.
 */
export interface Solver<Settings, B, Rows, V, P, S> {
  /** Names the solver, its version and the layout of its bytes. A snapshot of another version never reaches it. */
  readonly version: string
  /**
   * Advance a world by one tick of `dt` seconds. `previous` is `undefined` on its first tick. The rows come in entity
   * order. Apply their impulses and clear them, then write the new poses and velocities back.
   *
   * The bytes of a step depend only on `previous`, the rows and `dt`, and never on whether the world was live or
   * restored. The pages of a match compare them.
   *
   * Throw a `TypeError` for a shape that the solver does not have.
   *
   * The snapshot keeps the `ground` it was given. Only a world in space has one.
   */
  readonly step: (settings: Settings, previous: Snapshot<B> | undefined, rows: Rows, dt: number, ground?: Ground) => Snapshot<B>
  /** Check that the bytes and the links fit together, and answer queries about them. Throws when they do not. */
  readonly restore: (settings: Settings, snapshot: Snapshot<B>) => Restored<V, P, S>
}
