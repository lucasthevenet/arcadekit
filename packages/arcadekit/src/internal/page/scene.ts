/** What the nodes of a page draw on a surface: each says so itself, and is drawn where it is. */
import * as Effect from "effect/Effect"
import * as Node2D from "../../Node2D.js"
import type { Drawing, Live, Seen } from "../node/tree.js"
import { type Followed, followedBy, followedOf } from "./follow.js"

/** How a renderer puts shapes somewhere. */
export interface Stage<N> {
  readonly place: (key: string, pose: Node2D.Pose, nodes: readonly N[]) => N
  readonly camera: (key: string, look: Look, nodes: readonly N[], size: Seen["size"]) => N
}
/** What a camera looks at. It stays upright, whatever carries it. */
export interface Look {
  readonly x: number
  readonly y: number
  readonly zoom: number
}

const origin = Node2D.space.identity

/** The shapes of a node and all below it, back to front. The first camera of them looks at everything. */
export function contents<N>(stage: Stage<N>, root: Live, at: Seen): readonly N[] {
  const { tree } = root
  let camera: { readonly key: string; readonly look: Look } | undefined
  const ask = <A>(node: Live, { draw }: { readonly draw: (at: Seen) => unknown }): A => {
    const made = draw(at)
    return (Effect.isEffect(made) ? tree.read(node, () => made as Effect.Effect<unknown>) : made) as A
  }
  /** `above` is what the shapes around are drawn in, and `stands` where the game node followed last is in its game. */
  const visit = (node: Live, above: Node2D.Pose, stands: Node2D.Pose, holder: Followed | undefined, into: N[]) => {
    if (node.freed) return
    const own = followedOf(node) ?? (node === root ? followedBy(node) : undefined), followed = own ?? holder
    let moved: Node2D.Pose | undefined
    if (own) {
      const pose = own.pose(Node2D.space, at.alpha)
      moved = holder && holder.match === own.match ? Node2D.relative(stands, pose) : pose
      stands = pose
    }
    if (node.place?.space === Node2D.space) {
      const placed = node.cells[node.place.cell] as Node2D.Pose
      moved = moved ? Node2D.compose(moved, placed) : placed
    }
    const here = moved ? Node2D.compose(above, moved) : above, inner: N[] = moved ? [] : into
    const said = (drawing: Drawing) => {
      switch (drawing._tag) {
        case "Shapes": {
          const made = ask<N | readonly N[] | null | undefined>(node, drawing)
          if (Array.isArray(made)) inner.push(...made as N[])
          else if (made !== null && made !== undefined) inner.push(made as N)
          return
        }
        case "Camera": {
          const { zoom } = ask<Pick<Look, "zoom">>(node, { draw: drawing.look })
          camera ??= { key: String(node.id), look: { x: here.x, y: here.y, zoom } }
          return
        }
        default: {
          const unknown: never = drawing
          throw new TypeError(`Unknown drawing ${String(unknown)}`)
        }
      }
    }
    for (const drawing of node.drawings) said(drawing)
    for (const child of node.children) visit(child, here, stands, followed, inner)
    if (moved && inner.length > 0) into.push(stage.place(String(node.id), moved, inner))
  }
  const all: N[] = []
  visit(root, origin, origin, undefined, all)
  return camera ? [stage.camera(camera.key, camera.look, all, at.size)] : all
}
