/** Where a sound is for whoever hears it, and what the game and this machine agree on. It reads the tree of the page. */
import { Effect } from "effect"
import { Node2D, Node3D } from "arcadekit"
import { Quat, Vec3 } from "arcadekit/math"
import { bornOf, type Live, pathOf, type Space, type Tree } from "../../../../packages/arcadekit/dist/internal/node/tree.js"
import { type Followed, followedBy, isAbsent } from "../../../../packages/arcadekit/dist/internal/page/follow.js"
import { asking } from "../../../../packages/arcadekit/dist/internal/page/scene.js"
import { layerOf, standing } from "../../../../packages/arcadekit/dist/internal/page/standing.js"

function confirms(followed: Followed): boolean {
  try {
    followed.agreed()
    return true
  } catch (cause) {
    if (isAbsent(cause)) return false
    throw cause
  }
}
/** Whether the game node that this one follows is in the confirmed tick. A node that follows none is there. */
export function agreed(node: Live): boolean {
  const followed = followedBy(node)
  return !followed || confirms(followed)
}
/** Whether the confirmed tick is from before the game node was made, so that the game may still agree. */
export function early(node: Live): boolean {
  const followed = followedBy(node), tick = followed?.match.asked("confirmed")?.tick
  return followed !== undefined && (tick === undefined || tick < followed.origin.saved.born!.tick)
}

// ---------------------------------------------------------------------------------------------------------------------
// What a guess leaves behind
// ---------------------------------------------------------------------------------------------------------------------

interface Left {
  readonly followed: Followed
  readonly what: unknown
  readonly release: () => void
}
const left = new WeakMap<Tree, Map<string, Left>>(), made = new WeakMap<Live, number>()

/** What the same node has again when it comes back: its path, when the game node was made, and which of its parts it is. */
export function keyOf(node: Live): string {
  const at = made.get(node) ?? 0, followed = followedBy(node)
  made.set(node, at + 1)
  const born = followed?.origin.saved.born ?? bornOf(node)
  return `${pathOf(node)} ${born.tick} ${born.random} ${at}`
}
/** Take over what this node left when a guess removed it. */
export function adopt<A>({ tree }: Live, key: string): A | undefined {
  const all = left.get(tree), one = all?.get(key)
  all?.delete(key)
  return one?.what as A | undefined
}
/** The node goes. What it holds goes with it, or with the game node when only a guess has removed that one. */
export function leave(node: Live, key: string, what: unknown, release: () => void) {
  const followed = followedBy(node)
  if (!followed?.last() || followed.match.node.freed || !confirms(followed)) return release()
  const { tree } = node
  let all = left.get(tree)
  if (!all) {
    const own = all = new Map<string, Left>()
    left.set(tree, own)
    tree.root.processes.push(Effect.sync(() => {
      for (const [key, { followed, release }] of own) {
        if (!followed.match.node.freed && confirms(followed)) continue
        own.delete(key)
        release()
      }
    }))
  }
  all.set(key, { followed, what, release })
}

const seen = new WeakMap<Followed["match"], { tick: number; at: number; stood: number }>()
/** Whether the match that a node follows stands still. The page would know this; here it is that no tick came for three beats. */
export function still(node: Live): boolean {
  const match = followedBy(node)?.match, tick = match?.shown()?.now.tick
  if (!match || tick === undefined) return false
  const last = seen.get(match) ?? { tick, at: node.tree.tick, stood: 0 }
  seen.set(match, last)
  if (last.at !== node.tree.tick) {
    last.stood = last.tick === tick ? last.stood + 1 : 0
    last.at = node.tree.tick
    last.tick = tick
  }
  return last.stood >= 3
}

// ---------------------------------------------------------------------------------------------------------------------
// Who hears it
// ---------------------------------------------------------------------------------------------------------------------

const listeners = new WeakMap<Live, Space<any>>()
export const listen = (node: Live, space: Space<any>) => void listeners.set(node, space)

/** The layer that a node is drawn in, which is a picture of its own. */
const pictureOf = (space: Space<any>, node: Live | undefined): Live | undefined =>
  !node || layerOf(space, node) ? node : pictureOf(space, node.parent)

interface Ear {
  readonly node: Live
  /** Where a camera looks, when it says so. The renderer would answer this. */
  readonly lookAt: readonly [number, number, number] | undefined
}
/** The nodes that hear the picture of a node: a listener, or else the first camera on each surface. */
function ears(of: Live, space: Space<any>): readonly Ear[] {
  const { tree } = of, picture = pictureOf(space, of), cameras = new Map<unknown, Ear>()
  const nodes = tree.nodes().filter(node => !node.freed && pictureOf(space, node) === picture)
  const own = nodes.find(node => listeners.get(node) === space)
  if (own) return [{ node: own, lookAt: undefined }]
  for (const node of nodes) {
    for (const drawing of node.drawings) {
      if (drawing._tag !== "Camera" || drawing.by.renderer.stage.space !== space) continue
      let shown: Live | undefined = node
      while (shown && !shown.screen) shown = shown.parent
      if (cameras.has(shown?.screen)) continue
      const { lookAt } = asking(tree, { alpha: tree.alpha, size: [1, 1] })<Pick<Ear, "lookAt">>(node, drawing.look)
      cameras.set(shown?.screen, { node, lookAt })
    }
  }
  return [...cameras.values()]
}

export interface Heard {
  readonly near: number
  readonly pan: number
}
const nowhere: Heard = { near: 0, pan: 0 }, everywhere: Heard = { near: 1, pan: 0 }
export interface Reach {
  readonly distance: number
  readonly range: number
}
const clamp = (pan: number) => Math.max(-1, Math.min(1, pan))

/** The loudest of the ears. A sound that is silent for all of them keeps its side, so that it comes back from there. */
function hear<P>(node: Live, space: Space<P>, at: ((here: P) => P) | undefined, hears: (ear: P, source: P, one: Ear) => Heard): Heard {
  const { alpha } = node.tree, here = standing(space, node, alpha)
  if (here === undefined) return nowhere
  const all = ears(node, space), source = at ? at(here) : here
  if (all.length === 0) return everywhere
  const heard = all.flatMap(one => {
    const ear = standing(space, one.node, alpha)
    return ear === undefined ? [] : [hears(ear, source, one)]
  })
  return heard.length === 0 ? nowhere : heard.reduce((best, one) => one.near > best.near ? one : best)
}

/** It gets quieter in a straight line, and is on one side from half its range on. The ear is upright, as the picture is. */
export const heard2D = (node: Live, { range }: Reach, at?: Node2D.At): Heard =>
  hear<Node2D.Pose>(node, Node2D.space, at && (here => Node2D.compose(here, at)), (ear, source) => {
    const x = source.x - ear.x, y = source.y - ear.y
    return { near: Math.max(0, 1 - Math.hypot(x, y) / range), pan: clamp(2 * x / range) }
  })

/** It has the inverse distance law of Web Audio. Its side comes from the way the ear looks. */
export const heard3D = (node: Live, { distance, range }: Reach, at?: Node3D.At): Heard =>
  hear<Node3D.Pose>(node, Node3D.space, at && (here => Node3D.compose(here, at)), (ear, source, { lookAt }) => {
    const from = Vec3.make(ear.x, ear.y, ear.z), to = Vec3.subtract(Vec3.make(source.x, source.y, source.z), from), away = Vec3.length(to)
    const level = lookAt && Vec3.cross(Vec3.subtract(Vec3.make(...lookAt), from), Vec3.make(0, 1, 0))
    const right = level && Vec3.length(level) > 1e-6 ? Vec3.normalize(level) : Quat.rotate(ear.rotation, Vec3.make(1, 0, 0))
    return {
      near: Math.min(1, distance / Math.max(away, 1e-6)) * Math.max(0, 1 - away / range),
      pan: clamp(Vec3.dot(to, right) / Math.max(distance, away))
    }
  })
