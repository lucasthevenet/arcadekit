import type * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import type { Logic, Shape } from "../internal/kernel/contract.js"
import { type Brush, painter } from "../internal/kernel/paint.js"

export { Unavailable } from "../internal/errors.js"

export type Size = readonly [number, number]

export interface Batch<N> {
  readonly id: number
  readonly nodes: readonly N[]
}

export interface Device<N> {
  /** `foreground` names the scene that draws the bottom layer. A change in it is what starts a crossfade. */
  readonly present: (batches: readonly Batch<N>[], foreground: number, time: number) => void
}

export interface Adapter<H, N, F> {
  readonly draw: H
  readonly open: (canvas: HTMLCanvasElement, size: Size, crossfadeMs: number) =>
    Effect.Effect<Device<N>, F, Scope.Scope>
}

/** What a view returns. A missing value draws nothing. */
export type Content<N> = N | null | readonly (N | null)[]

export interface Builder<H, N> {
  /** Complete the logic of a scene with a view drawn by this renderer, inside the same tree as the HTML views. */
  scene<S extends Shape, U, B, R>(logic: Logic<S, U, B, R>): Brush<S, U, B, R, H, N>
}

/** Supply the drawing vocabulary and a scoped surface. The host owns the only frame loop. */
export function define<H, N, F>(adapter: Adapter<H, N, F>): Builder<H, N> {
  return { scene: painter<H, N, F>(adapter) }
}

export interface Resolution {
  readonly pixelRatio?: number
  /** Multiplies the physical pixel ratio without changing logical coordinates. */
  readonly resolution?: () => number
}
export function pixelRatio(settings: Resolution) {
  const base = settings.pixelRatio ?? 1
  const ratio = base * (settings.resolution?.() ?? 1)
  if (!(base > 0 && ratio > 0 && Number.isFinite(ratio))) throw new RangeError("Invalid pixel ratio")
  return ratio
}
