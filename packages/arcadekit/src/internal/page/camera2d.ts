/** How a camera of the plane moves and sees. */
import type * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import type { Box } from "../../browser/Canvas.js"
import * as Bounds2 from "../../math/Bounds2.js"
import * as Mat3 from "../../math/Mat3.js"
import * as Scalar from "../../math/Scalar.js"
import * as Vec2 from "../../math/Vec2.js"
import type { Reading } from "../../Node.js"
import type * as Node2D from "../../Node2D.js"
import { lagOf, type Optics } from "./cameras.js"

/** How far the node goes on each side before the camera goes along. 0 is the middle of the view, and 1 its edge. */
export interface Drag { readonly left?: number; readonly right?: number; readonly top?: number; readonly bottom?: number }

interface Moves {
  /**
   * How long the camera takes to catch up. After this time about a third of the way is left, and after three times as long
   * a twentieth. Without it the camera is there at once.
   */
  readonly smoothing?: Duration.Input
  /** How far the node goes before the camera goes along: one number for all sides, or one for each. Defaults to 0. */
  readonly drag?: number | Drag
  /** Moves the view, in units of the world. It can show what is outside of the limits. */
  readonly offset?: Vec2.Vec2
  /** Whether the view turns with the node. Otherwise it stays upright, whatever carries the camera. */
  readonly turns?: boolean
}
/** The props of a camera of the plane. */
export type Look2D = Moves & ({
  /** Units of the surface for one unit of the world. Defaults to 1. `"fit"` shows all of `limits`, as large as it fits. */
  readonly zoom?: number
  /** A box that the view stays inside of. A box that is smaller than the view is in the middle of it. */
  readonly limits?: Bounds2.Bounds2
} | { readonly zoom?: number | "fit"; readonly limits: Bounds2.Bounds2 })

/** Where the origin of the world is put on the surface, how it is turned there, and how large one unit of it is. */
export interface Placed extends Node2D.Pose { readonly scale: number }
/** What a camera of the plane shows in one frame. */
export interface View2D {
  readonly pose: Node2D.Pose
  readonly zoom: number
  /** What a renderer does to the shapes of the picture. */
  readonly placed: Placed
  readonly visible: Bounds2.Bounds2
  readonly worldToScreen: (point: Vec2.Vec2) => Vec2.Vec2
  readonly screenToWorld: (point: Vec2.Vec2) => Vec2.Vec2
}
/** What a camera of the plane answers. */
export interface Answers2D {
  /** Where a point of the world is on the surface. */
  readonly worldToScreen: (point: Vec2.Vec2) => Reading<Vec2.Vec2>
  /** What is at a point of the surface, such as under a finger. */
  readonly screenToWorld: (point: Vec2.Vec2) => Reading<Vec2.Vec2>
  /** The box around what is in sight. Leave out what does not meet it, with `Bounds2.intersects`. */
  readonly visible: Reading<Bounds2.Bounds2>
}
/** Where its node pulled it, and how far it got. */
interface State { readonly goal: Vec2.Vec2; readonly center: Vec2.Vec2 }

function zoomOf({ zoom = 1, limits }: Look2D, { width, height }: Box) {
  if (zoom === "fit") {
    if (!limits) throw new TypeError("A camera needs limits to fit them")
    const { x, y } = Bounds2.size(limits)
    // Before the first frame there is no surface to fit into.
    zoom = width === 0 ? 1 : Math.min(width / x, height / y)
  }
  if (!(zoom > 0 && Number.isFinite(zoom))) throw new RangeError("A camera has a zoom above 0")
  return zoom
}
const within = (n: number, min: number, max: number, half: number) =>
  max - min <= 2 * half ? (min + max) / 2 : Math.max(min + half, Math.min(max - half, n))
/** The nearest place from which nothing outside of the limits is seen, as far as that is possible. */
function limited(at: Vec2.Vec2, { limits }: Look2D, { width, height }: Box, zoom: number, angle: number) {
  if (!limits) return at
  const { min, max } = limits, c = Math.abs(Scalar.cos(angle)), s = Math.abs(Scalar.sin(angle))
  return Vec2.make(
    within(at.x, min.x, max.x, (width * c + height * s) / (2 * zoom)), within(at.y, min.y, max.y, (width * s + height * c) / (2 * zoom))
  )
}
const angleOf = ({ turns }: Look2D, { angle }: Node2D.Pose) => turns ? angle : 0

/** How far something is past a margin on either side of the middle. */
function past(gap: number, before: number, after: number, half: number) {
  if (!(before >= 0 && before <= 1 && after >= 0 && after <= 1)) throw new RangeError("The drag of a camera is from 0 to 1")
  return gap - Math.max(-before * half, Math.min(after * half, gap))
}

export const optics2D: Optics<Node2D.Pose, Look2D, State, View2D, Answers2D> = {
  moves: ["zoom", "limits", "smoothing", "drag", "turns"],
  begin(pose, look, area) {
    const center = limited(Vec2.make(pose.x, pose.y), look, area, zoomOf(look, area), angleOf(look, pose))
    return { goal: center, center }
  },
  step(was, pose, look, area, dt) {
    const angle = angleOf(look, pose), zoom = zoomOf(look, area), { drag = 0 } = look
    const { left = 0, right = 0, top = 0, bottom = 0 } = typeof drag === "number" ? { left: drag, right: drag, top: drag, bottom: drag } : drag
    // The margins are those of the view, so they turn with it.
    const gap = Vec2.rotate(Vec2.make(pose.x - was.goal.x, pose.y - was.goal.y), -angle)
    const pull = Vec2.make(past(gap.x, left, right, area.width / (2 * zoom)), past(gap.y, top, bottom, area.height / (2 * zoom)))
    const goal = limited(Vec2.add(was.goal, Vec2.rotate(pull, angle)), look, area, zoom, angle)
    return { goal, center: Vec2.damp(was.center, goal, lagOf(look.smoothing), dt, was.goal) }
  },
  view(was, now, alpha, here, look, area) {
    const zoom = zoomOf(look, area), angle = angleOf(look, here), { x, y, width, height } = area
    // One that nothing holds back is exactly where its node is drawn, also when the node jumps.
    const at = look.drag || lagOf(look.smoothing) ? Vec2.lerp(was.center, now.center, alpha) : Vec2.make(here.x, here.y)
    const center = Vec2.add(limited(at, look, area, zoom, angle), Vec2.rotate(look.offset ?? Vec2.zero, angle))
    const middle = Vec2.make(x + width / 2, y + height / 2)
    const matrix = Mat3.multiply(Mat3.compose(middle, -angle, Vec2.make(zoom, zoom)), Mat3.translation(Vec2.scale(center, -1)))
    const inverse = Option.getOrThrow(Mat3.inverse(matrix))
    return {
      pose: { x: center.x, y: center.y, angle }, zoom,
      placed: { x: matrix[6], y: matrix[7], angle: 0 - angle, scale: zoom },
      visible: Bounds2.transform(Bounds2.make(Vec2.make(x, y), Vec2.make(x + width, y + height)), inverse),
      worldToScreen: point => Mat3.transformPoint(matrix, point), screenToWorld: point => Mat3.transformPoint(inverse, point)
    }
  },
  sees: ({ visible: { min, max } }) => ({ x, y }, radius) => {
    // It is asked for every shape in every frame, so it makes nothing.
    const across = Math.max(min.x - x, x - max.x, 0), down = Math.max(min.y - y, y - max.y, 0)
    return across * across + down * down <= radius * radius
  },
  answers: view => ({
    worldToScreen: point => Effect.map(view, view => view.worldToScreen(point)),
    screenToWorld: point => Effect.map(view, view => view.screenToWorld(point)),
    visible: Effect.map(view, ({ visible }) => visible)
  })
}
