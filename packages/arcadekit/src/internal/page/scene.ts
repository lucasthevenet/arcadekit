/**
 * What the nodes of a page draw on a surface: each says so itself, and is drawn where it is. Nothing here knows how many
 * dimensions there are, or what a shape is. The renderer says that with its `Stage`.
 */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Mat3 from "../../math/Mat3.js"
import * as Vec2 from "../../math/Vec2.js"
import * as Node2D from "../../Node2D.js"
import type { Box } from "../../browser/Canvas.js"
import type { Bound, Content, Props } from "../../browser/Renderer.js"
import type { Deferred, OnPage } from "../../Node.js"
import { answering, type Live, Making, pageOf, type Tree } from "../node/tree.js"
import { cameras, type Sight } from "./cameras.js"
import { type Drawer, drawing, reading, type Stage } from "./drawing.js"
import { type Host, hostIn } from "./host.js"
import { lay, type Settled, settled } from "./layout.js"
import { type By, type Clip, type Drawing, pagedOf, type Screen, type Seen } from "./paged.js"
import { type Emitter, type Emitting, type Flow, type Now, particles } from "./particles.js"
import { areaOf, bend, layerOf, outside, type Spot, spotted, stand, type Standing } from "./standing.js"

/** A renderer. The shapes and poses are those that it alone knows. */
type Painter = By<Drawer<unknown, unknown> & {
  readonly draw?: { readonly element?: unknown }
}>
interface Picture {
  readonly key: string
  readonly nodes: unknown[]
  /** The camera that it is seen through, and how late that one was made current. */
  camera?: { readonly chosen: number; readonly look: (nodes: readonly unknown[]) => readonly unknown[] }
  /** The part of the surface that it fills, when that is not all of it, and what cuts it to that. */
  readonly part: { readonly box: Box; readonly clip: Clip } | undefined
}

/** How much is seen of a node, or nothing for one that is hidden, and what fades a shape. */
interface Seeing {
  readonly opacity: number | undefined
  readonly fade: Extract<Drawing, { readonly _tag: "Item" }>["fade"]
}
const whole: Seeing = { opacity: 1, fade: (_, __, shape) => shape }

/**
 * How shapes get into a list that something scales. Each goes there by one matrix and not by one for each node around it,
 * because there is no way back out of a scale of 0 for what stays in the picture.
 */
interface Bent {
  /** From the node to the list. */
  readonly matrix: Mat3.Mat3
  readonly put: Scaling["put"]
  /** Where the list is on the page, of which the surface can show a part. */
  readonly list: () => Spot<unknown> | undefined
}
type Scaling = Extract<Drawing, { readonly _tag: "Scale" }>
/** What is so small that nobody can see it is left out, so that a renderer can turn every matrix around. */
const nothing = 1e-12
const sized = (matrix: Mat3.Mat3) => Math.abs(areaOf(matrix)) > nothing
const drawnBy = ({ matrix, put }: Pick<Bent, "matrix" | "put">, key: string, shapes: readonly unknown[]) =>
  shapes.length > 0 && sized(matrix) ? [put(key, matrix, shapes)] : []

const flat = ({ renderer }: Painter) => renderer.stage.space === Node2D.space

/** What draws the plane, and what draws a space, for as far as a node and those below it draw them. The plane is last. */
function painters(root: Live): readonly (Painter & { readonly holds: boolean })[] {
  const found = new Map<unknown, { readonly by: Painter; readonly node: Live; holds: boolean }>()
  const visit = (node: Live) => {
    if (node.freed) return
    for (const { by } of pagedOf(node).drawings) {
      const { stage } = (by as Painter).renderer, other = found.get(stage.space)
      const holds = (by as Painter).renderer.draw?.element !== undefined
      if (!other) found.set(stage.space, { by, node, holds })
      else if (other.by.renderer.stage !== stage) {
        const says = (one: Live, { name }: Painter) => `${JSON.stringify(one.kind.key)} is drawn by ${name}`
        throw new TypeError(`${says(other.node, other.by)} and ${says(node, by)}, and one picture has one renderer. Provide one that draws both`)
      } else other.holds ||= holds
    }
    node.children.forEach(visit)
  }
  visit(root)
  return [...found.values()].map(({ by, holds }) => ({ ...by, holds })).sort((a, b) => Number(flat(a)) - Number(flat(b)))
}

/** Ask a node something about this moment. */
export const asking = (tree: Tree, at: Seen) => <A>(node: Live, what: (at: Seen) => unknown): A => {
  const made = what(at)
  return (Effect.isEffect(made) ? tree.read(node, () => made as Effect.Effect<unknown>) : made) as A
}

/**
 * What one renderer draws of a node and all below it, back to front, and which node is at the back. The current camera of
 * a picture looks at all of that picture. What is drawn in another space is not its concern, and neither is where that is.
 */
function contents({ renderer: { stage } }: Painter, root: Live, at: Seen, over: boolean) {
  const { tree } = root, { space } = stage, pictures: Picture[] = []
  let behind: number | undefined
  const open = (key: string, part?: Picture["part"]) => {
    const picture: Picture = { key, nodes: [], part }
    pictures.push(picture)
    return picture
  }
  const ask = asking(tree, at)
  /** What a node says of itself multiplies with what is said around it. */
  const seeing = (node: Live, around: Seeing) => {
    let seen = around
    for (const drawing of pagedOf(node).drawings) {
      if (drawing._tag !== "Item" || drawing.by.renderer.stage !== stage) continue
      const own = ask<number | undefined>(node, drawing.opacity)
      seen = { opacity: seen.opacity === undefined || own === undefined ? undefined : seen.opacity * own, fade: drawing.fade }
    }
    return seen
  }
  /** What draws shapes through a matrix, from the nearest node that is scaled. */
  const putOf = (node: Live): Scaling["put"] => pagedOf(node).drawings.find((drawing): drawing is Scaling =>
    drawing._tag === "Scale" && drawing.by.renderer.stage.space === space)?.put ?? putOf(node.parent!)
  /** Take back where a list is, for what stays where it is on the page. That keeps its place among what the others draw. */
  const staying = (node: Live, shapes: readonly unknown[], list: Spot<unknown> | undefined) => {
    if (!list) return []
    const key = `${node.id}/stays`, { here, frame } = list
    if (!frame) return [stage.place(key, space.relative(here, space.identity), shapes)]
    // There is no way back out of what has no size, and nothing in it is seen.
    const matrix = sized(frame.matrix) ? Option.getOrUndefined(Mat3.inverse(frame.matrix)) : undefined
    return matrix ? drawnBy({ matrix, put: putOf(node) }, key, shapes) : []
  }
  const said = (node: Live, drawing: Drawing, index: number, picture: Picture, into: unknown[], { opacity, fade }: Seeing, bent: Bent | undefined) => {
    if (drawing.by.renderer.stage !== stage) return
    switch (drawing._tag) {
      case "Shapes": {
        // A node that is hidden is not asked what it draws.
        if (opacity === undefined) return
        const made = ask<Content<unknown> | undefined>(node, drawing.draw)
        const all = (Array.isArray(made) ? made as readonly unknown[] : [made]).filter(one => one !== null && one !== undefined)
        const shapes = opacity === 1 ? all : all.map((shape, i) => fade(`${node.id}/item/${index}/${i}`, opacity, shape))
        if (shapes.length === 0) return
        behind ??= node.id
        if (drawing.stays) into.push(...staying(node, shapes, bent ? bent.list() : spotted(space, node, at.alpha)))
        else into.push(...bent ? drawnBy(bent, `${node.id}/scaled/${index}`, shapes) : shapes)
        return
      }
      case "Camera": {
        // Each one is asked, so one that is not current knows what it would show.
        const { view, look } = ask<Sight>(node, drawing.look), chosen = drawing.chosen()
        if (picture.camera && chosen <= picture.camera.chosen) return
        picture.camera = { chosen, look: nodes => stage.camera(`${node.id}/camera`, view, look, nodes) }
        return
      }
      case "Around":
      case "Layer":
      case "Scale":
      case "Item": return
      default: {
        const unknown: never = drawing
        throw new TypeError(`Unknown drawing ${String(unknown)}`)
      }
    }
  }
  /** Begin to scale at a node, whose list is where it would be without its own scale. */
  const scaling = (node: Live, matrix: Mat3.Mat3): Bent => ({ matrix, put: putOf(node), list: () => spotted(space, node, at.alpha)?.carried })
  const visit = (node: Live, above: Standing<unknown>, outer: Picture, into: unknown[], shown: Seeing, held: Bent | undefined) => {
    if (node.freed) return
    const { drawings, control } = pagedOf(node)
    // A control that the layout left out has no place.
    if (control?.space === space && control.at === undefined) return
    const own = stand(space, node, above, at.alpha, node === root)
    if (!own) return
    const { moved, scale } = own, layer = layerOf(space, node)
    const picture = layer ? open(String(node.id), layer.box && { box: ask<Box>(node, () => layer.box), clip: layer.clip }) : outer
    const around = layer ? undefined : held, bent = around ? { ...around, matrix: bend(around.matrix, moved, scale) } : scale && scaling(node, scale)
    const base = picture === outer ? into : picture.nodes, inner = moved && !around ? [] : base, seen = seeing(node, shown)
    if (!control?.away) drawings.forEach((drawing, i) => said(node, drawing, i, picture, inner, seen, bent))
    const cut = drawings.find(drawing => drawing._tag === "Around" && drawing.by.renderer.stage === stage)
    // The list of what is cut is at the node itself, with its scale.
    const below: unknown[] = cut ? [] : inner, inside = cut && bent ? { ...bent, matrix: Mat3.identity, list: () => spotted(space, node, at.alpha) } : bent
    for (const child of node.children) visit(child, own, picture, below, seen, inside)
    if (cut?._tag === "Around") {
      const shapes = cut.around(`${node.id}/around`, below)
      inner.push(...bent ? drawnBy(bent, `${node.id}/around/scaled`, shapes) : shapes)
    }
    if (moved && !around && inner.length > 0) base.push(stage.place(String(node.id), moved, inner))
  }
  const base = open("")
  visit(root, outside(space), base, base.nodes, whole, undefined)
  const nodes = pictures.flatMap(picture => {
    const { part, camera } = picture
    let { nodes } = picture as { readonly nodes: readonly unknown[] }
    if (camera) nodes = camera.look(nodes)
    // Without a camera, it is drawn from the corner of its part.
    else if (part) nodes = [stage.place(`${picture.key}/box`, { x: part.box.x, y: part.box.y, angle: 0 } satisfies Node2D.Pose, nodes)]
    if (part) nodes = [part.clip(`${picture.key}/clip`, part.box, nodes)]
    if (picture !== base) return [stage.layer(over ? `layer/plane/${picture.key}` : `layer/${picture.key}`, nodes)]
    // On one canvas with a space, the plane is a layer over that space.
    return over && nodes.length > 0 ? [stage.layer("layer/plane", nodes)] : nodes
  })
  return { nodes, behind }
}

/** What one canvas shows. */
export interface Sheet {
  readonly open: Drawer<unknown, unknown>["open"]
  /** Whether it shows the plane alone, which lies over what is in space. */
  readonly flat: boolean
  /** Whether it draws elements that are in its canvas. */
  readonly holds: boolean
  readonly nodes: readonly unknown[]
  /** The node that is drawn first. Another one there is what a crossfade follows. */
  readonly behind: number | undefined
}

/**
 * What a node and all below it draw, for each canvas that it takes, back to front. There is one for what is in space and
 * one for the plane over it, or a single one when one renderer can draw both. Before it is `ready` they are empty, and
 * nothing is asked what it draws. `placed` hears where the controls are before anything is drawn. `elements` gives that of
 * a control, when the canvas holds it.
 */
export function sheets(
  root: Live, at: Seen, screen: Screen, ready: boolean, placed: (all: readonly Settled[]) => void, elements?: Host["elements"]
): readonly Sheet[] {
  const made: Sheet[] = []
  return looking(root, at, screen, () => {
    const host = hostIn(root.tree)
    if (host) host.elements = elements
    if (ready && host?.controls) placed(layOut(root, at))
    for (const painter of painters(root)) {
      const { holds } = painter, { open, opaque } = painter.renderer, below = made[0], over = below?.open === open
      if (below && !over && opaque) {
        throw new TypeError(
          `${painter.name} would hide what is drawn in space, because its canvas has a background. Provide a renderer for the plane whose canvas is transparent, such as Canvas.layer`
        )
      }
      const { nodes, behind } = ready ? contents(painter, root, at, over) : { nodes: [], behind: undefined }
      if (over) made[0] = { open, flat: false, holds: holds || below!.holds, nodes: [...below!.nodes, ...nodes], behind: below!.behind ?? behind }
      else made.push({ open, flat: flat(painter), holds, nodes, behind })
    }
    return made
  })
}

/** Run something for which the display is at this moment, on this surface. */
function looking<A>(root: Live, at: Seen, screen: Screen, what: () => A): A {
  const { tree } = root, host = hostIn(tree)
  tree.alpha = at.alpha
  pagedOf(root).screen = screen
  if (host) host.screen = screen
  try {
    return what()
  } finally {
    tree.alpha = 1
    if (host) host.screen = host.elements = undefined
  }
}

/** Put every control where it goes, and say where that is. */
const layOut = (root: Live, at: Seen): readonly Settled[] => {
  const ask = asking(root.tree, at)
  lay(root, at.size, ask, hostIn(root.tree)?.hands.keep)
  return settled(root, at, ask)
}

/** Every control of a node and all below it as it is drawn at this moment, back to front. */
export const controls = (root: Live, at: Seen, screen: Screen): readonly Settled[] => looking(root, at, screen, () => layOut(root, at))

/** Let a node draw by hand, with what `tools` takes from the renderer. Its keys are its own. */
export const painting = <I, S extends Drawer<any, any>>(service: Context.Service<I, S>): Nodes<I, S>["paint"] =>
  tools => view => drawing(service)<ShapeOf<S>, any>((renderer, key, at) => {
    const { stage } = renderer
    const whole = (made: Content<ShapeOf<S>>) => {
      const shapes = (Array.isArray(made) ? made as readonly unknown[] : [made]).filter(one => one !== null)
      return shapes.length > 0 ? stage.place(key, stage.space.identity, shapes) : null
    }
    const made = view({ ...tools(renderer), ...at })
    return Effect.isEffect(made) ? Effect.map(made, whole) : whole(made)
  }) as never

/** What a module of nodes that draw themselves is made of. */
export interface Nodes<I, S extends Drawer<any, any>> {
  /** Draw something for the node that is being made, asked for before each displayed frame. */
  readonly draw: <R = never>(
    make: (renderer: S, key: string, at: Seen) => Content<ShapeOf<S>> | Effect.Effect<Content<ShapeOf<S>>, never, R>
  ) => Effect.Effect<void, never, Making | OnPage | I | Deferred<R>>
  /**
   * Let a node draw by hand, before each displayed frame. `tools` says what it draws with, and its keys only have to
   * differ from each other.
   */
  readonly paint: <H extends object>(tools: (renderer: S) => H) => <R = never>(
    view: (h: H & Seen) => Content<ShapeOf<S>> | Effect.Effect<Content<ShapeOf<S>>, never, R>
  ) => Effect.Effect<void, never, Making | OnPage | I | Deferred<R>>
  /**
   * The `make` of a node that is one shape. Its props may be bound. One that `stays` is drawn from the origin of the
   * picture, whatever carries its node.
   */
  readonly shape: <P extends object>(draw: (renderer: S, key: string, props: P) => Content<ShapeOf<S>>, stays?: boolean) =>
    (props: Props<P>) => Effect.Effect<void, never, Making | OnPage | I>
  /**
   * The `make` of a node that emits particles. `make` gives the emitter for its props, `whole` completes a place that a
   * burst is given, and `draw` shows what the emitter has, from the origin of the picture. `alpha` is how far the display
   * is from the last tick to this one.
   */
  readonly particles: <C extends Flow>() => <P, At extends object, E extends Emitter<P>>(
    make: (config: Omit<C, "rate">) => E, whole: (at: At) => P,
    draw: (renderer: S, key: string, emitter: E, look: Now<Omit<C, "rate">>) => Content<ShapeOf<S>>
  ) => (props: C) => Effect.Effect<Emitting<At>, never, Making | OnPage | I>
  /** The `make` of a camera, which looks from where the node is that adds it. `optics` says how it moves and sees. */
  readonly camera: ReturnType<typeof cameras<I, S>>
  /** Make what this node and those below it draw a picture of its own, over what is drawn before. */
  readonly layer: Effect.Effect<void, never, Making | OnPage | I>
  /** Say how much is seen of this node and those below it: a part of 1, or nothing to hide them. */
  readonly item: <P extends object>(
    opacity: (props: P) => number | undefined, fade: (renderer: S) => (key: string, opacity: number, shape: ShapeOf<S>) => ShapeOf<S>
  ) => (props: Props<P>) => Effect.Effect<void, never, Making | OnPage | I>
}
type ShapeOf<S> = S extends { readonly stage: Stage<infer N, any> } ? N : never

const declaring = <I, S>(service: Context.Service<I, S>) => (drawing: (by: By) => Drawing) => Effect.gen(function*() {
  const renderer = yield* service, node = yield* Making
  pageOf(node)
  pagedOf(node).drawings.push(drawing({ name: service.key, renderer }))
}) as Effect.Effect<void, never, Making | OnPage | I>

/** Make what a node and those below it draw a picture of its own in a part of the surface, with a renderer that can cut. */
export const viewports = <I, S extends Drawer<any, Node2D.Pose> & { readonly draw: { readonly clip: Clip } }>(service: Context.Service<I, S>) =>
  (box: Bound<Box>) => declaring(service)(by => ({
    _tag: "Layer", by, box: Effect.isEffect(box) ? box : Effect.succeed(box),
    clip: (key, box, shapes) => (by.renderer as S).draw.clip(key, box, shapes)
  }))

/** How large a node is drawn, with all below it. */
export interface Scaled {
  readonly scale?: number | Vec2.Vec2
  readonly pivot?: Vec2.Vec2
}
function matrixOf({ scale = 1, pivot: { x, y } = Vec2.zero }: Scaled): Mat3.Mat3 {
  const { x: across, y: down } = typeof scale === "number" ? { x: scale, y: scale } : scale
  if (!(Number.isFinite(across) && Number.isFinite(down))) throw new RangeError(`Invalid scale ${JSON.stringify(scale, (_, n) => typeof n === "number" ? String(n) : n)}`)
  if (!(Number.isFinite(x) && Number.isFinite(y))) throw new RangeError(`Invalid pivot at ${x}, ${y}`)
  return Mat3.make(across, 0, 0, 0, down, 0, x - x * across, y - y * down, 1)
}
/** Scale a node with all below it, with a renderer that can put shapes through a matrix. */
export const scales = <I, S extends Drawer<any, Node2D.Pose> & {
  readonly draw: { readonly transform: (key: string, matrix: Mat3.Mat3, shapes: readonly any[]) => unknown }
}>(service: Context.Service<I, S>) => (props: Props<Scaled>) => declaring(service)(by => {
  const read = reading(props), asked = {}
  return {
    _tag: "Scale", by, put: by.renderer.draw.transform,
    own: node => answering(asked, () => {
      const now = read()
      return Effect.isEffect(now) ? node.tree.read(node, () => Effect.map(now as Effect.Effect<Scaled>, matrixOf)) : matrixOf(now)
    }, undefined)
  }
})

export function nodes<I, S extends Drawer<any, any>>(service: Context.Service<I, S>): Nodes<I, S> {
  const declare = declaring(service), draw = drawing(service)
  return {
    draw,
    paint: painting(service),
    shape: (make, stays) => props => {
      const read = reading(props)
      return drawing(service, stays)<ShapeOf<S>>((renderer, key) => {
        const now = read()
        return Effect.isEffect(now) ? Effect.map(now as Effect.Effect<never>, props => make(renderer, key, props)) : make(renderer, key, now)
      })
    },
    particles: particles(service) as Nodes<I, S>["particles"],
    camera: cameras(service),
    layer: declare(by => ({ _tag: "Layer", by })),
    item: (opacity, fade) => props => declare(by => {
      const read = reading(props)
      return {
        _tag: "Item", by, fade: fade(by.renderer),
        opacity() {
          const now = read()
          return Effect.isEffect(now) ? Effect.map(now as Effect.Effect<never>, opacity) : opacity(now)
        }
      }
    })
  }
}
