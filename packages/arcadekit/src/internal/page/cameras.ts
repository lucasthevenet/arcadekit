/**
 * Nodes that look at a picture. Such a node owns what it does on its way: it takes one step on each tick, after everything
 * else has moved, and is drawn between two of them. Nothing here knows how many dimensions there are. `Optics` says that.
 */
import * as Context from "effect/Context"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import type { Box } from "../../browser/Canvas.js"
import type { Props } from "../../browser/Renderer.js"
import type { OnPage, Reading } from "../../Node.js"
import * as Scalar from "../../math/Scalar.js"
import * as Vec2 from "../../math/Vec2.js"
import { type Drawing, type Live, Making, pageOf, type Run, type Seen, type Space, touch } from "../node/tree.js"
import { type Drawer, reading } from "./drawing.js"
import { layerOf, standing } from "./standing.js"

/** How a camera shakes. */
export interface Shake {
  /** How far the picture goes at most, in units of the surface. So it looks equally strong at any zoom. */
  readonly amplitude: number
  /** How long it takes to die away. */
  readonly duration: Duration.Input
}

/** What every camera offers. */
export interface Looking<P> {
  /**
   * See the picture that the camera is in through this one. When it is gone, the one that was current before it takes over.
   * Without this the first camera in the tree is current.
   */
  readonly makeCurrent: Effect.Effect<void>
  /** Whether its picture is seen through this one. */
  readonly current: Reading<boolean>
  /** Shake what the camera sees. While several shakes run, the strongest one counts. */
  readonly shake: (shake: Shake) => Effect.Effect<void>
  /** Go to the node at once, whatever `smoothing` and `drag` say. Use it after a teleport. */
  readonly snap: Effect.Effect<void>
  /** Where the camera is and how it is turned, without a shake. */
  readonly pose: Reading<P>
}

/** How the cameras of one space move and see. A `State` is what one keeps from tick to tick. */
export interface Optics<P, Look extends object, State, View extends { readonly pose: P }, Answers extends object> {
  /** The props that say how it moves. Only these are read on a tick. */
  readonly moves: readonly (keyof Look)[]
  /** At rest where its node is. */
  readonly begin: (goal: P, look: Look, area: Box) => State
  /** One tick of `dt` seconds. */
  readonly step: (was: State, goal: P, look: Look, area: Box, dt: number) => State
  /** What it shows between two ticks. `here` is where its node is drawn, and `shift` moves the picture on the surface. */
  readonly view: (was: State, now: State, alpha: number, here: P, look: Look, area: Box, shift: Vec2.Vec2) => View
  /** What it answers beside what every camera does. */
  readonly answers: (view: Reading<View>) => Answers
}

/** What the drawing of a camera gives for one frame: the view, and the props it comes from. */
export interface Sight<View = unknown> { readonly view: View; readonly look: object }

/** The part of the surface that the picture of a node fills. */
function areaOf(space: Space<any>, node: Live, [width, height]: Seen["size"]): Run<Box> {
  const layer = layerOf(space, pictureOf(space, node))
  return layer?.box ?? Effect.succeed({ x: 0, y: 0, width, height })
}

/** The node whose picture this one is in: the nearest layer, or the root of a surface. */
export function pictureOf(space: Space<any>, node: Live): Live {
  let at = node
  while (at.parent && !at.screen && !layerOf(space, at)) at = at.parent
  return at
}

/** The part of its surface that a picture fills. Before the surface was drawn it has no size. */
export const partOf = (space: Space<any>, picture: Live): Run<Box> => {
  let at = picture
  while (at.parent && !at.screen) at = at.parent
  return areaOf(space, picture, at.screen?.size ?? [0, 0])
}

type Eye = Extract<Drawing, { readonly _tag: "Camera" }>
/** The camera of a picture that was made current last, or the first one when none was. */
export function cameraIn(space: Space<any>, picture: Live): { readonly node: Live; readonly pose: Run<unknown> } | undefined {
  let found: { readonly node: Live; readonly pose: Eye["pose"] } | undefined, last = -1
  const visit = (node: Live) => {
    if (node.freed || node !== picture && layerOf(space, node)) return
    for (const drawing of node.drawings) {
      if (drawing._tag !== "Camera" || drawing.by.renderer.stage.space !== space || drawing.chosen() <= last) continue
      if (!standing(space, node, node.tree.alpha)) continue
      last = drawing.chosen()
      found = { node, pose: drawing.pose }
    }
    node.children.forEach(visit)
  }
  visit(picture)
  return found
}

/** Counts how often a camera was made current, so that a later one comes before an earlier one. */
let choices = 0

export const cameras = <I, S extends Drawer<any, any>>(service: Context.Service<I, S>) =>
  <P, Look extends object, State, View extends { readonly pose: P }, Answers extends object>(
    optics: Optics<P, Look, State, View, Answers>
  ) => (props: Props<Look>): Effect.Effect<Looking<P> & Answers, never, Making | OnPage | I> => Effect.gen(function*() {
    const renderer = yield* service, node: Live = yield* Making, { tree } = node, space: Space<P> = renderer.stage.space
    pageOf(node)
    const all = reading(props), some = reading(Object.fromEntries(optics.moves.filter(name => name in props).map(name => [name, props[name]])) as Props<Look>)
    const asked = (read: () => Look | Effect.Effect<Look>) => Effect.suspend(() => {
      const now = read()
      return Effect.isEffect(now) ? now : Effect.succeed(now)
    })
    /** Where it was at the last tick and is at this one. Neither, before it was drawn and while its node is nowhere. */
    let was: State | undefined, now: State | undefined
    /** The view that it showed last, and the size of the surface then. */
    let seen: View | undefined, size: Seen["size"] = [0, 0]
    let shakes: { readonly amplitude: number; readonly seconds: number; readonly from: number }[] = []
    let chosen = 0, asking = false

    const shift = (alpha: number) => {
      const moment = (tree.tick - 1 + alpha) * tree.dt
      let amount = 0
      for (const { amplitude, seconds, from } of shakes) {
        const past = (moment - from) / seconds
        if (past >= 0 && past < 1) amount = Math.max(amount, amplitude * (1 - past) ** 2)
      }
      return amount === 0 ? Vec2.zero : Vec2.make(Scalar.sin(130 * moment) * amount, Scalar.cos(98 * moment) * amount)
    }
    const step: Run = Effect.suspend(() => {
      shakes = shakes.filter(({ from, seconds }) => tree.tick * tree.dt - from < seconds)
      // Before it was drawn it has no size to work with, and nothing it is bound to has to be there.
      if (size[0] === 0) return Effect.void
      return Effect.zipWith(asked(some), areaOf(space, node, size), (look, area) => {
        const goal = standing(space, node, 1)
        was = now
        now = goal === undefined ? undefined : now === undefined ? optics.begin(goal, look, area) : optics.step(now, goal, look, area, tree.dt)
        was = now && (was ?? now)
      })
    })
    const sight = ({ alpha, size }: Seen): Run<Sight<View>> => Effect.suspend(() => {
      if (asking) throw new TypeError("A prop of this camera asks the camera itself, which needs that prop to answer")
      asking = true
      return Effect.ensuring(Effect.zipWith(asked(all), areaOf(space, node, size), (look, area) => {
        const here = standing(space, node, alpha) ?? space.identity
        const still = now ?? optics.begin(standing(space, node, 1) ?? here, look, area)
        return { look, view: optics.view(was ?? still, still, alpha, here, look, area, shift(alpha)) }
      }), Effect.sync(() => { asking = false }))
    })
    node.drawings.push({
      _tag: "Camera", by: { name: service.key, renderer }, chosen: () => chosen,
      look: moment => Effect.map(sight(moment), sight => {
        size = moment.size
        seen = sight.view
        return sight
      }),
      pose: Effect.suspend(() => Effect.map(sight({ alpha: 1, size }), ({ view }) => view.pose))
    })
    const late = { node, step }
    tree.late.add(late)
    node.undo.push(() => tree.late.delete(late))

    // While something is drawn this is about that picture, and a handler hears about the one that the player saw.
    const view: Run<View> = Effect.suspend(() => {
      const { screen, alpha } = tree
      if (!screen && seen) return Effect.succeed(seen)
      return Effect.map(sight(screen ? { alpha, size: screen.size } : { alpha: 1, size }), ({ view }) => view)
    })
    const change = (what: () => void) => Effect.sync(() => {
      touch(node)
      what()
    })
    return {
      makeCurrent: change(() => { chosen = ++choices }),
      current: Effect.sync(() => cameraIn(space, pictureOf(space, node))?.node === node),
      shake: ({ amplitude, duration }: Shake) => change(() => {
        const seconds = Duration.toSeconds(duration)
        if (!(amplitude >= 0 && Number.isFinite(amplitude))) throw new RangeError("A shake has an amplitude of 0 or more")
        if (!(seconds > 0 && Number.isFinite(seconds))) throw new RangeError("A shake has a duration above 0")
        shakes.push({ amplitude, seconds, from: tree.tick * tree.dt })
      }),
      snap: change(() => { was = now = undefined }),
      pose: Effect.map(view, ({ pose }) => pose),
      ...optics.answers(view as Reading<View>)
    }
  }) as never

/** How a camera catches up in one tick: the part of a gap that is left, and that of a way that its goal went in the same time. */
export interface Easing { readonly left: number; readonly behind: number }

/** Nothing, when it is there at once. After `smoothing` 1/e of the way is left. */
export function easing(smoothing: Duration.Input = 0, dt: number): Easing | undefined {
  const seconds = Duration.toSeconds(smoothing)
  if (!(seconds >= 0 && Number.isFinite(seconds))) throw new RangeError("The smoothing of a camera is a time of 0 or more")
  if (seconds === 0) return undefined
  const steps = dt / seconds, done = -Math.expm1(-steps)
  return { left: 1 - done, behind: done / steps }
}
/** Go after a goal that went evenly from `was` to `goal`. The way is the same, however the time is cut into ticks. */
export const chase = (at: number, was: number, goal: number, { left, behind }: Easing) => at * left + goal * (1 - behind) + was * (behind - left)
