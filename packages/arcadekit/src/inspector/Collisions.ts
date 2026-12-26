/**
 * The physics geometry of a game, as line segments a view or an overlay can draw.
 *
 * A game can hold several solvers: one for the bodies its nodes have, and one in each ECS world with physics. Hand in
 * the game of a commit and get the lines of all of them. The vertices are valid while the engine is open.
 */
import { metricsOf } from "../internal/node/look.js"
import type { View } from "../internal/node/tree.js"

export interface Lines {
  readonly dimension: 2 | 3
  /** Pairs of endpoints in solver coordinates. Valid while the physics engine is open. */
  readonly vertices: Float32Array
}

/** One endpoint on its way to the screen. */
export interface Point {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly dimension: 2 | 3
  /** The tick whose lines are drawn. */
  readonly tick: number
  /** The logical size of the surface the lines are drawn on. */
  readonly size: readonly [number, number]
}

export interface Options {
  /**
   * The canvas the overlay is drawn over and the logical size its view draws in, asked for on each paint. A view owns
   * its canvas, so the page that mounted it says which one this is.
   */
  readonly surface: () => { readonly canvas: HTMLCanvasElement; readonly size: readonly [number, number] } | undefined
  /** Return logical surface coordinates, or `undefined` to clip a vertex. Defaults to x and y. */
  readonly project?: (point: Point) => { readonly x: number; readonly y: number } | undefined
  readonly visible?: boolean
  readonly color?: string
}

/**
 * The solvers of a game at one commit, each as a flat list of line endpoints. A game without physics has none.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node } from "arcadekit"
 * import { Collisions } from "arcadekit/inspector"
 * import { Body, Body2D, Shape } from "arcadekit/physics/2d"
 * import { Story } from "arcadekit/testing"
 *
 * class Crate extends Node.Service<Crate>()("Crate", {
 *   make: Effect.fnUntraced(function*() {
 *     const { pose } = yield* Body2D.make(Body.dynamic({ shape: Shape.box(1, 1) }), { x: 0, y: 4 })
 *     return { pose: pose.get }
 *   })
 * }) {}
 *
 * export const outline = Effect.gen(function*() {
 *   const story = yield* Story.simulate(Node.simulation(Crate))
 *   story.tick()
 *   const [solver] = Collisions.lines(story.state.game)
 *   return solver?.vertices
 * })
 * ```
 *
 * @category Collisions
 * @since 1.0.0-alpha.3
 */
export const lines = (game: View<unknown>): readonly Lines[] =>
  metricsOf(game.tree.lease(game)).physics.map(solver => ({ dimension: solver.dimension, vertices: solver.lines() }))
