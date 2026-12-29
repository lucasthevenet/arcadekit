/** How a sound with a place is heard: how much of it is left at the ears of its picture, and from which side it comes. */
import * as Effect from "effect/Effect"
import { type Live, type Making, making, pageOf, type Run, type Space, within } from "../node/tree.js"
import type { OnPage } from "../../Node.js"
import * as Node2D from "../../Node2D.js"
import { cameraIn, partOf, pictureOf } from "../page/cameras.js"
import { layerOf, spotted, type Spot as Seen, standing, through } from "../page/standing.js"
import { type Desk, Mixer } from "./desk.js"
import type { Look } from "./device.js"

/** `Audio.point2D` and `Audio.point3D` make one. */
export interface Point {
  readonly space: Space<any>
  readonly near: number
  readonly far: number
  readonly at: unknown
}
type Reached = Pick<Look, "near" | "pan">
/** Where a node is in its picture, and where that is heard from. */
export interface Spot { readonly seen: Seen<unknown>; readonly ears: unknown }

/** How a point that is seen from a node is heard. Closer than `near` its side matters less and less. While the node is nowhere, nothing is. */
export function reaching({ space, near, far, at }: Point, spot: Spot | undefined): Reached {
  if (!spot) return { near: 0, pan: 0 }
  const { x, y, z = 0 }: { readonly x: number; readonly y: number; readonly z?: number } =
    space.relative(spot.ears, (at ? through(space, spot.seen, at) : spot.seen).here)
  const away = Math.hypot(x, y, z), least = Math.max(away, near)
  const left = far === Infinity ? 1 : Math.min(1, Math.max(0, (far - away) / (far - near)))
  return { near: near / least * left, pan: x / least }
}

/** Hear a space from the node that is being made. */
export const hearing = (space: Space<any>, call: string): Effect.Effect<void, never, Making | OnPage | Mixer> => Effect.gen(function*() {
  const { ears } = yield* Mixer, node = yield* making(call)
  pageOf(node)
  ears.set(node, space)
  node.undo.push(() => ears.delete(node))
})

/** The node that says it is the ears of a picture. The first one in the tree, as with the cameras. */
function listenerIn(desk: Desk, space: Space<any>, picture: Live): Live | undefined {
  const all = [...desk.ears].flatMap(([node, its]) => {
    if (its !== space || node.tree !== picture.tree || !standing(space, node, 1)) return []
    // A picture in this one has ears of its own.
    let at = node
    while (at !== picture && at.parent && !layerOf(space, at)) at = at.parent
    return at === picture ? [node] : []
  })
  return all.length > 1 ? picture.tree.nodes().find(node => all.includes(node)) : all[0]
}

/** Where the ears of a picture are. All sounds of a tick ask for the same ones. */
const earsOf = (desk: Desk, space: Space<any>, picture: Live): Run<any> => Effect.suspend(() => {
  const known = desk.heard.get(picture)?.get(space)
  if (known) return Effect.succeed(known)
  const own = listenerIn(desk, space, picture), pose = own && standing(space, own, 1), camera = cameraIn(space, picture)
  const flat = space === Node2D.space
  const seen: Run<any> = pose && !flat || !camera ? Effect.undefined : within(camera.node, () => camera.pose)
  return Effect.zipWith(seen, partOf(space, picture), (seen, { width, height }) => {
    // The plane is seen on a screen that stays upright, so what turns its ears is the camera, whoever hears.
    const ears = flat ? { ...pose ?? seen ?? { x: width / 2, y: height / 2 }, angle: seen?.angle ?? 0 } : pose ?? seen ?? space.identity
    const all = desk.heard.get(picture) ?? new Map<Space<any>, unknown>()
    desk.heard.set(picture, all.set(space, ears))
    return ears
  })
})

/** Where a node is and who hears it there, or nothing while it is nowhere. */
export const spotOf = (desk: Desk, node: Live, space: Space<any>): Run<Spot | undefined> => Effect.suspend(() => {
  const seen = spotted(space, node, 1)
  return seen === undefined ? Effect.undefined : Effect.map(earsOf(desk, space, pictureOf(space, node)), ears => ({ seen, ears }))
})
