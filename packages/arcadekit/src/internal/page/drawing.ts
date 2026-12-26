/** What a renderer gives to have nodes drawn, and how a node says what it draws. */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import type { Content, Device, Props, Size } from "../../browser/Renderer.js"
import type { Deferred, OnPage } from "../../Node.js"
import type { Unavailable } from "../errors.js"
import { type By, Making, pageOf, type Seen, type Space } from "../node/tree.js"

/** How a renderer puts shapes somewhere. */
export interface Stage<N, P> {
  /** `Node2D.space` or `Node3D.space`. */
  readonly space: Space<P>
  readonly place: (key: string, pose: P, nodes: readonly N[]) => N
  /** The shapes of one picture, looked at by a camera that is at `pose`. `look` has the other props of that camera. */
  readonly camera: (key: string, look: any, pose: P, nodes: readonly N[], size: Size) => readonly N[]
  /** A picture over what comes before it, which shares neither camera nor depth with that. */
  readonly layer: (key: string, nodes: readonly N[]) => N
}

/**
 * What a program provides, as a Layer, to have nodes drawn. The services of one renderer that can draw on the same canvas
 * share their `open`, and those whose shapes go into the same picture share their `stage`.
 */
export interface Drawer<N, P> {
  readonly stage: Stage<N, P>
  readonly open: (canvas: HTMLCanvasElement, size: Size, crossfadeMs: number, host: Scope.Scope) =>
    Effect.Effect<Device<N>, Unavailable, Scope.Scope>
  /**
   * Set this when its canvas always has a background. The plane is drawn over what is in space, so a renderer of the
   * plane with a background would hide a space that another renderer draws.
   */
  readonly opaque?: boolean
}

/** Read the props that are bound. When none is, there is nothing to run. */
export function reading<P extends object>(props: Props<P>): () => P | Effect.Effect<P> {
  const bound = Object.entries(props).filter(([, value]) => Effect.isEffect(value)) as [string, Effect.Effect<unknown>][]
  if (bound.length === 0) return () => props as P
  return () => {
    const now = { ...props } as Record<string, unknown>
    return Effect.as(Effect.forEach(bound, ([name, value]) => Effect.map(value, one => { now[name] = one }), { discard: true }), now as P)
  }
}

/** From where a camera looks in the end, and what its renderer hears of it. */
export interface Aimed<P, L> {
  readonly pose: P
  readonly look: L
}
/**
 * What a node answers when it is asked for its camera: how that looks while the node is `here`. `on` stands for the surface,
 * and is the same for as long as that is there.
 */
export type Aim<P, L = object> = (here: P, on: object) => Aimed<P, L>

/** What a node says of its camera, made of the props that it has at that moment. */
export function aiming<P extends object>(props: Props<P>, aim: (props: P, at: Seen) => Aim<any>) {
  const read = reading(props)
  return (at: Seen) => {
    const now = read()
    return Effect.isEffect(now) ? Effect.map(now as Effect.Effect<P>, now => aim(now, at)) : aim(now, at)
  }
}

/**
 * Draw something for the node that is being made. `make` runs before each displayed frame. `key` is a name that nothing
 * else on the surface has. What `stays` is drawn from the origin of the picture, whatever carries the node.
 */
export const drawing = <I, S>(service: Context.Service<I, S>, stays = false) => <N, R = never>(
  make: (renderer: S, key: string, at: Seen) => Content<N> | Effect.Effect<Content<N>, never, R>
): Effect.Effect<void, never, Making | OnPage | I | Deferred<R>> => Effect.gen(function*() {
  const renderer = yield* service, node = yield* Making, by: By = { name: service.key, renderer }
  pageOf(node)
  const key = `${node.id}/${node.drawings.length}`
  node.drawings.push({ _tag: "Shapes", by, stays, draw: at => make(renderer, key, at) })
}) as never
