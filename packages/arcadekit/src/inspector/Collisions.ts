import type * as Scene from "../Scene.js"

export interface Lines {
  readonly dimension: 2 | 3
  /** Pairs of endpoints in solver coordinates. Valid while the physics engine is open. */
  readonly vertices: Float32Array
}

/** Extract collision geometry for a custom view, including historical snapshots. */
export function lines<D extends Scene.Spec>(scene: Scene.Scene<D>, state: Scene.State<NoInfer<D>>): readonly Lines[] {
  const data = scene.spec.world?.["~arcadekit/World"].metrics?.(state.world)
  return data?.physics.map(solver => ({ dimension: solver.dimension, vertices: solver.lines() })) ?? []
}

export interface Point {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly dimension: 2 | 3
  readonly scene: string
  readonly instance: number
  readonly tick: number
  readonly size: readonly [number, number]
}

export interface Options {
  /** Return logical screen coordinates or undefined to clip a vertex. Defaults to x and y. */
  readonly project?: (point: Point) => { readonly x: number; readonly y: number } | undefined
  readonly visible?: boolean
  readonly color?: string
}
