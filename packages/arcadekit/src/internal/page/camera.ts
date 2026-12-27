/**
 * A camera in the plane that follows its node. Only this says where it looks in the end. The renderers and the layout of
 * the controls both ask here, so a button is hit where it is seen.
 *
 * Its time is that of the display: the last tick, and how far the display is on the way to it. So a frame that is drawn
 * twice, or laid out and then drawn, moves it once, and it stands still with the clock of the page. What it keeps belongs
 * to a surface and not to the state of a node.
 */
import type * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import type { CameraProps, Looking } from "../../browser/Draw2D.js"
import type { Props, Size } from "../../browser/Renderer.js"
import * as Camera2D from "../../camera/Camera2D.js"
import * as Viewport from "../../camera/Viewport.js"
import * as Bounds2 from "../../math/Bounds2.js"
import * as Vec2 from "../../math/Vec2.js"
import type { OnPage } from "../../Node.js"
import type * as Node2D from "../../Node2D.js"
import { type Live, Making, pageOf, touch } from "../node/tree.js"
import { type Aim, aiming, type Drawer } from "./drawing.js"

/** The middle that a camera had on one surface before its offset, and when that was, in ticks. */
interface Shown {
  readonly middle: Vec2.Vec2
  readonly at: number
}

/** A side that is left open is farther away than anything in a game. */
const far = Number.MAX_VALUE
const closed = ({ min, max }: NonNullable<CameraProps["bounds"]>) =>
  Bounds2.make({ x: -far, y: -far, ...min }, { x: far, y: far, ...max })

/** The share of the way that a camera goes in this time. Two short times take it as far as one that is as long as both. */
function share(smoothing: number | undefined, seconds: number) {
  if (smoothing === undefined) return 1
  if (!(smoothing > 0 && smoothing < Infinity)) {
    throw new RangeError(`Invalid smoothing ${smoothing}. It is a rate per second above 0. Without one, a camera is never behind`)
  }
  return 1 - Math.exp(-smoothing * seconds)
}

export const camera = <I, S extends Pick<Drawer<any, any>, "stage">>(service: Context.Service<I, S>) =>
  (props: Props<CameraProps>): Effect.Effect<Looking, never, Making | OnPage | I> => Effect.gen(function*() {
    const renderer = yield* service, node: Live = yield* Making, { tree } = node
    pageOf(node)
    let shown = new WeakMap<object, Shown>()
    /** The tick that is shown in full before it follows. Until then a target can still be on its way from somewhere else. */
    let still = tree.tick
    let latest: ((point: Vec2.Vec2) => Vec2.Vec2) | undefined
    const seeing = ([width, height]: Size, center: Vec2.Vec2, zoom: number, bounds?: CameraProps["bounds"]) =>
      Camera2D.make({ viewport: Viewport.make(width, height), center, zoom, ...(bounds && { bounds: closed(bounds) }) })
    node.drawings.push({
      _tag: "Camera", by: { name: service.key, renderer },
      look: aiming(props, ({ zoom = 1, bounds, offset, deadZone, smoothing }, { alpha, size }): Aim<Node2D.Pose> => (target, on) => {
        const now = tree.tick - 1 + alpha, last = shown.get(on)
        const response = share(smoothing, last ? Math.max(0, now - last.at) * tree.dt : 0)
        let middle: Vec2.Vec2
        // What a development tool shows of an earlier tick is looked at as it is, and forgotten.
        if (last && last.at >= still && !tree.past && (deadZone || response < 1)) {
          const from = seeing(size, last.middle, zoom, bounds)
          // The bounds hold its goal, so it comes to rest at an edge as it does anywhere else.
          const goal = Camera2D.follow(from, target, deadZone && { deadZone }).center
          middle = Camera2D.follow(from, goal, { response }).center
        } else middle = bounds ? seeing(size, target, zoom, bounds).center : target
        if (!tree.past) shown.set(on, { middle, at: Math.max(now, last?.at ?? now) })
        // An offset moves only the picture. So a shake is not smoothed, and can go past the bounds.
        const { x, y } = offset ? Vec2.add(middle, offset) : middle
        latest = point => seeing(size, { x, y }, zoom).screenToWorld(point)
        return { pose: { x, y, angle: target.angle }, look: { zoom } }
      })
    })
    return {
      snap: Effect.sync(() => {
        touch(node)
        shown = new WeakMap()
        still = tree.tick
      }),
      screenToWorld: point => Effect.sync(() => latest?.(point))
    } satisfies Looking
  }) as never
