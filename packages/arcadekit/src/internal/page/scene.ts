/**
 * What the nodes of a page draw on a surface: each says so itself, and is drawn where it is. Nothing here knows how many
 * dimensions there are, or what a shape is. The renderer says that with its `Stage`.
 */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Option from "effect/Option"
import * as Mat3 from "../../math/Mat3.js"
import * as Quat from "../../math/Quat.js"
import * as Vec2 from "../../math/Vec2.js"
import * as Vec3 from "../../math/Vec3.js"
import * as Node2D from "../../Node2D.js"
import type * as Node3D from "../../Node3D.js"
import type { Box } from "../../browser/Canvas.js"
import type { Bound, Content, Props } from "../../browser/Renderer.js"
import type { Deferred, OnPage } from "../../Node.js"
import { type Heard, signalOf } from "../node/cell.js"
import { answering, type By, Channel, type Clip, type Drawing, type Live, loadings, Making, pageOf, type Screen, type Seen, type Tree } from "../node/tree.js"
import type { View2D } from "./camera2d.js"
import type { View3D } from "./camera3d.js"
import { cameras, pictureOf, type Sight } from "./cameras.js"
import { closed, type Decided, declaredIn, deepField, everywhere, type Extent, type Field, flatField, reachOf, type Shade, type Still, stillOf, type Traits, traitsOf } from "./culling.js"
import { type Drawer, drawing, reading, type Stage } from "./drawing.js"
import { lay, type Settled, settled } from "./layout.js"
import { type Emitter, type Emitting, type Flow, type Now, particles } from "./particles.js"
import { areaOf, bend, layerOf, outside, type Spot, spotted, stand, type Standing, standing } from "./standing.js"

/** A renderer. The shapes and poses are those that it alone knows. */
type Painter = By<Drawer<unknown, unknown> & {
  readonly draw?: { readonly element?: unknown }
}>
interface Picture {
  readonly key: string
  /** The node whose picture it is. */
  readonly holder: Live
  readonly nodes: unknown[]
  /** The camera that it is seen through. */
  readonly camera: ((nodes: readonly unknown[]) => readonly unknown[]) | undefined
  /** What is in view, when that is known. */
  readonly field: Field | undefined
  /** How to go on testing where all, some or none of a node is in view. What moves below it is tested in any case. */
  readonly tests: Readonly<Record<ReturnType<Field>, Tested>>
  /** Where the camera is in a space, if there is one. */
  readonly eye?: Vec3.Vec3 | undefined
  /** The part of the surface that it fills, when that is not all of it, and what cuts it to that. */
  readonly part: { readonly box: Box; readonly clip: Clip } | undefined
}

/** How much is seen of a node, or nothing for one that is hidden, and what fades a shape. */
interface Seeing {
  readonly opacity: number | undefined
  readonly fade: Extract<Drawing, { readonly _tag: "Item" }>["fade"]
}
const whole: Seeing = { opacity: 1, fade: (_, __, shape) => shape }

/** What decides whether something is in view. Nothing means that nobody has to ask, because it is or has to be drawn. */
interface Tested {
  /** For the shapes of a node, and of those that stay in their place below it. With `"none"`, no shape of theirs is. */
  readonly here: Field | "none" | undefined
  /** For those below it that move. */
  readonly below: Field | undefined
}
const all: Tested = { here: undefined, below: undefined }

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

type Painters = readonly (Painter & { readonly holds: boolean })[]
const painted = new WeakMap<Live, { readonly order: readonly Live[]; readonly all: Painters }>()
/** What draws a node and those below it. It is looked up again only after a node came or left. */
function painters(root: Live): Painters {
  const order = root.tree.nodes(), known = painted.get(root)
  if (known?.order === order) return known.all
  const all = paintersOf(root)
  painted.set(root, { order, all })
  return all
}
/** What draws the plane, and what draws a space, for as far as a node and those below it draw them. The plane is last. */
function paintersOf(root: Live): Painters {
  const found = new Map<unknown, { readonly by: Painter; readonly node: Live; holds: boolean }>()
  const visit = (node: Live) => {
    if (node.freed) return
    for (const { by } of node.drawings) {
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
 * `on` stands for the surface.
 */
function contents(by: Painter, root: Live, at: Seen, over: boolean, on: object): { readonly nodes: readonly unknown[]; readonly behind: number | undefined } {
  const { stage } = by.renderer
  const { tree } = root, { space } = stage, pictures: Picture[] = []
  let behind: number | undefined
  /** How many shapes were asked for that may be in view. */
  let shown = 0
  /** How many of them had nothing to show yet, such as while something loads. */
  let missing = 0
  const hide = (shapes: readonly unknown[]) => stage.hide ? shapes.map(stage.hide) : []
  const ask = asking(tree, at), sights = new Map<Drawing, Sight>()
  /** Whether somebody asked for the lights, and whether one turned up that was not known before. */
  let asked = false, more = false
  /** The lights of a picture that throw shadows, each where it is. Where one is that a node made by hand, nobody knows. */
  const lampsIn = (holder: Live): readonly Shade[] | "unknown" => {
    const { lamps, others } = declaredIn(tree)
    asked = true
    if (others.some(([node, { shines }]) => shines && pictureOf(space, node) === holder)) return "unknown"
    return lamps.flatMap(([node, shade]) => {
      if (pictureOf(space, node) !== holder) return []
      const here = standing(space, node, at.alpha) as Node3D.Pose | undefined, own = here && ask<Shade | undefined>(node, shade.now)
      return own ? [{ ...own, ...Vec3.add(here, Quat.rotate(here.rotation, own)) }] : []
    })
  }
  /** The current camera of a picture, and what is in view. That is known before anything is drawn. */
  function sightOf(holder: Live, part: Box | undefined): Pick<Picture, "camera" | "field" | "eye"> {
    let last = -1, sight: Sight | undefined, camera: Picture["camera"]
    for (const [node, drawing] of declaredIn(tree).cameras) {
      if (drawing.by.renderer.stage !== stage || node.freed || pictureOf(space, node) !== holder || !standing(space, node, at.alpha)) continue
      // Each one is asked, so one that is not current knows what it would show.
      const own = sights.get(drawing) ?? ask<Sight>(node, drawing.look), chosen = drawing.chosen()
      sights.set(drawing, own)
      if (chosen <= last) continue
      last = chosen
      sight = own
      camera = nodes => stage.camera(`${node.id}/camera`, own.view, own.look, nodes)
    }
    if (space === Node2D.space) {
      const [width, height] = part ? [part.width, part.height] : at.size
      return { camera, field: flatField(sight ? (sight.view as View2D).visible : { min: Vec2.zero, max: Vec2.make(width, height) }) }
    }
    let lamps: readonly Shade[] | "unknown" | undefined
    const view = sight?.view as View3D | undefined
    return { camera, eye: view?.pose, field: view && deepField(view.frustum(), () => lamps ??= lampsIn(holder)) }
  }
  const open = (key: string, holder: Live, part?: Picture["part"]) => {
    // A root that is a layer has its camera there.
    const sight = key === "" && layerOf(space, holder) ? { camera: undefined, field: undefined } : sightOf(holder, part?.box)
    const { field } = sight, tests = { all: { here: undefined, below: field }, part: { here: field, below: field }, none: { here: "none", below: field } } as const
    const picture: Picture = { key, nodes: [], part, holder, tests, ...sight }
    pictures.push(picture)
    return picture
  }
  /** What a node says of itself multiplies with what is said around it. */
  const seeing = (node: Live, { items }: Traits, around: Seeing) => {
    let seen = around
    for (const drawing of items) {
      const own = ask<number | undefined>(node, drawing.opacity)
      seen = { opacity: seen.opacity === undefined || own === undefined ? undefined : seen.opacity * own, fade: drawing.fade }
    }
    return seen
  }
  /** What draws shapes through a matrix, from the nearest node that is scaled. */
  const putOf = (node: Live): Scaling["put"] => node.drawings.find((drawing): drawing is Scaling =>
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
  const said = (
    node: Live, drawing: Drawing, index: number, into: unknown[], { opacity, fade }: Seeing, bent: Bent | undefined, spot: Spot<unknown>,
    field: Tested["here"]
  ) => {
    if (drawing.by.renderer.stage !== stage) return
    switch (drawing._tag) {
      case "Shapes": {
        // A node that is hidden is not asked what it draws.
        if (opacity === undefined) return
        // One whose size has to be asked for costs as much to test as to draw.
        const known = field && !drawing.stays ? reachOf(drawing, at) : undefined, { last } = drawing
        if (field === "none" || field && known && field(spot, known) === "none") {
          if (last) {
            behind ??= last.shapes.length > 0 ? node.id : undefined
            into.push(...last.hidden ??= hide(last.shapes))
            return
          }
        } else shown++
        const made = ask<Content<unknown> | undefined>(node, drawing.draw)
        const all = (Array.isArray(made) ? made as readonly unknown[] : [made]).filter(one => one !== null && one !== undefined)
        const shapes = opacity === 1 ? all : all.map((shape, i) => fade(`${node.id}/item/${index}/${i}`, opacity, shape))
        if (!drawing.shade && !known && stage.shines) {
          const shines = stage.shines(all)
          more ||= shines && !drawing.shines
          drawing.shines = shines
        }
        if (field) drawing.last = undefined
        if (shapes.length === 0) {
          if (drawing.due) missing++
          return
        }
        behind ??= node.id
        const drawn = drawing.stays ? staying(node, shapes, bent ? bent.list() : spotted(space, node, at.alpha))
          : bent ? drawnBy(bent, `${node.id}/scaled/${index}`, shapes) : shapes
        if (field) drawing.last = { shapes: drawn }
        into.push(...drawn)
        return
      }
      case "Camera":
      case "Bounds":
      case "Watch":
      case "Range":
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
  /** Whether a node draws nothing because of what is said between it and the one that is tested. Then it is not asked anything. */
  function hidden(node: Live, top: Live): boolean {
    if (node.control?.away) return true
    for (let one = node; ; one = one.parent!) {
      if (traitsOf(one, stage).items.some(({ opacity }) => ask(one, opacity) === undefined)) return true
      if (one === top) return false
    }
  }
  /** How to go on testing at a node. */
  function testing(node: Live, { bounds }: Traits, still: Still, spot: Spot<unknown>, field: Field, { tests }: Picture): Tested {
    if (still.open) return bounds?.box === "everywhere" ? all : tests.part
    const sees = still.extent ? field(spot, still.extent) : "none"
    const unseen = sees === "none" && !still.asked.some(([holder, extent]) => {
      if (hidden(holder, node)) return false
      const own = ask<Extent | undefined>(holder, extent.now)
      return !own || field(spot, own) !== "none"
    })
    return unseen ? tests.none : sees !== "all" ? tests.part : bounds ? all : tests.all
  }
  /** Draw a node with all below it, at the end of a list. */
  function paint(
    node: Live, traits: Traits, own: Standing<unknown>, picture: Picture, base: unknown[], around: Seeing, held: Bent | undefined, tested: Tested
  ) {
    const { moved, scale } = own, bent = held ? { ...held, matrix: bend(held.matrix, moved, scale) } : scale && scaling(node, scale)
    const inner: unknown[] = moved && !held ? [] : base, seen = seeing(node, traits, around)
    if (!node.control?.away) for (const [i, drawing] of node.drawings.entries()) said(node, drawing, i, inner, seen, bent, own, tested.here)
    const cut = traits.around
    // The list of what is cut is at the node itself, with its scale.
    const list: unknown[] = cut ? [] : inner, inside = cut && bent ? { ...bent, matrix: Mat3.identity, list: () => spotted(space, node, at.alpha) } : bent
    for (const child of node.children) visit(child, own, picture, list, seen, inside, tested)
    if (cut) {
      const shapes = cut.around(`${node.id}/around`, list)
      inner.push(...bent ? drawnBy(bent, `${node.id}/around/scaled`, shapes) : shapes)
    }
    if (moved && !held && inner.length > 0) base.push(stage.place(String(node.id), moved, inner))
  }
  const visit = (node: Live, above: Standing<unknown>, outer: Picture, into: unknown[], around: Seeing, held: Bent | undefined, tested: Tested) => {
    // A control that the layout left out has no place.
    if (node.freed || node.control?.space === space && node.control.at === undefined) return
    const own = stand(space, node, above, at.alpha, node === root)
    if (!own) return
    const traits = traitsOf(node, stage), { layer, range } = traits
    const picture = layer ? open(String(node.id), node, layer.box && { box: ask<Box>(node, () => layer.box), clip: layer.clip }) : outer
    const away = range && picture.eye && Vec3.distance(own.here as Node3D.Pose, picture.eye)
    const beyond = away !== undefined && !(away >= range!.from && away < range!.to)
    if (layer) {
      if (beyond) pictures.splice(pictures.indexOf(picture), 1)
      else {
        // Its nodes are tested anew, unless one around it asks for everything.
        paint(node, traits, own, picture, picture.nodes, around, undefined, everywhere(node, stage) ? all : picture.tests.part)
      }
      return
    }
    if (node !== root && !traits.apart) return paint(node, traits, own, picture, into, around, held, tested)
    if (around.opacity === undefined) return paint(node, traits, own, picture, into, around, held, all)
    // What a layer shows is in no list that could be kept.
    if (beyond && declaredIn(tree).layered.has(node)) return
    const still = stillOf(node, stage, at), now = beyond ? all : tested.below ? testing(node, traits, still, own, tested.below, picture) : tested
    const unseen = beyond || now.here === "none" && !still.moving, { kept } = still
    if (unseen && kept) {
      behind ??= kept.first
      into.push(...kept.nodes)
      return
    }
    const start = into.length, before = shown, lacking = missing, front = behind
    behind = undefined
    paint(node, traits, own, picture, into, around, held, now)
    const first = behind
    behind = front ?? first
    if (unseen) shown = before
    if (shown > before) {
      still.kept = undefined
      return
    }
    const nodes = kept?.nodes ?? hide(into.slice(start))
    // What is out of view is drawn once like what is in it, so that nothing has to be made when a camera gets there.
    if (kept || beyond) into.splice(start, Infinity, ...nodes)
    // What is not there yet has to be made as soon as it is, and not when it gets into view.
    still.kept = kept ?? (missing > lacking ? undefined : { nodes, first })
  }
  const base = open("", root)
  visit(root, outside(space), base, base.nodes, whole, undefined, base.tests.part)
  // A light that nobody knew of can throw the shadow of something that was left out.
  if (more && asked) return contents(by, root, at, over, on)
  for (const [node, { box, by, tell }] of declaredIn(tree).watches) {
    if (by.renderer.stage !== stage) continue
    let holder = node
    while (holder !== root && holder.parent && !layerOf(space, holder)) holder = holder.parent
    if (holder !== root && !layerOf(space, holder)) continue
    const spot = spotted(space, node, at.alpha), picture = spot && pictures.find(one => one.holder === holder)
    tell(on, picture !== undefined && (!picture.field || picture.field(spot!, box) !== "none"))
  }
  const nodes = pictures.flatMap(picture => {
    const { part, camera } = picture
    let { nodes } = picture as { readonly nodes: readonly unknown[] }
    if (camera) nodes = camera(nodes)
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
 * a control, when the canvas holds it. `on` stands for the surface.
 */
export function sheets(
  root: Live, at: Seen, screen: Screen, ready: boolean, placed: (all: readonly Settled[]) => void, on: object, elements?: Tree["elements"]
): readonly Sheet[] {
  const made: Sheet[] = []
  return looking(root, at, screen, () => {
    root.tree.elements = elements
    if (ready && root.tree.controls) placed(layOut(root, at))
    for (const painter of painters(root)) {
      const { holds } = painter, { open, opaque } = painter.renderer, below = made[0], over = below?.open === open
      if (below && !over && opaque) {
        throw new TypeError(
          `${painter.name} would hide what is drawn in space, because its canvas has a background. Provide a renderer for the plane whose canvas is transparent, such as Canvas.layer`
        )
      }
      const { nodes, behind } = ready ? contents(painter, root, at, over, on) : { nodes: [], behind: undefined }
      if (over) made[0] = { open, flat: false, holds: holds || below!.holds, nodes: [...below!.nodes, ...nodes], behind: below!.behind ?? behind }
      else made.push({ open, flat: flat(painter), holds, nodes, behind })
    }
    return made
  })
}

/** Run something for which the display is at this moment, on this surface. */
function looking<A>(root: Live, at: Seen, screen: Screen, what: () => A): A {
  const { tree } = root
  tree.alpha = at.alpha
  tree.screen = root.screen = screen
  try {
    return what()
  } finally {
    tree.alpha = 1
    tree.screen = tree.elements = undefined
  }
}

/** Put every control where it goes, and say where that is. */
const layOut = (root: Live, at: Seen): readonly Settled[] => {
  const ask = asking(root.tree, at)
  lay(root, at.size, ask, root.tree.page?.hands.keep)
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

/** How far a shape reaches, from the props that decide that. */
export interface Reaches<P> {
  readonly of: readonly (keyof P)[]
  /** The box around it, or nothing when that is not known. */
  readonly extent?: (props: P) => Extent | undefined
  /** For a light, where it throws shadows. */
  readonly shade?: (props: P) => Shade | undefined
}
/** What some props of a shape decide. It is worked out once, unless one of those is bound. Then `live` asks for it each time. */
function deciding<P extends object, A extends object | undefined>(
  props: Props<P>, what: ((props: P) => A) | undefined, live: (what: (props: P) => A, at: Seen) => unknown
): Decided | undefined {
  if (!what) return undefined
  const bound = Object.entries(props).filter(([, prop]) => Effect.isEffect(prop)) as [string, object][]
  // What a node loads is bound too, and stays the same once it is there.
  if (bound.some(([, prop]) => !loadings.has(prop))) return { fixed: false, now: at => live(what, at) }
  let known: { readonly value: A } | undefined
  const changed = () => (known?.value as Extent | undefined)?.changed
  const there = () => bound.every(([, prop]) => loadings.get(prop)!())
  return {
    fixed: true,
    now() {
      if (known && !changed()?.()) return known.value
      if (!there()) return undefined
      const loaded = bound.map(([name, prop]) => [name, loadings.get(prop)!()!] as const)
      // One that could not be loaded fails where it is drawn.
      const values = loaded.flatMap(([name, exit]) => Exit.isSuccess(exit) ? [[name, exit.value] as const] : [])
      known = { value: values.length < loaded.length ? undefined as A : what({ ...props, ...Object.fromEntries(values) } as P) }
      return known.value
    },
    outdated: () => known ? changed() : there
  }
}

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
  /** The `make` of a node that is one shape. Its props may be bound. With `reaches` it is left out while it is out of view. */
  readonly shape: <P extends object>(draw: (renderer: S, key: string, props: P) => Content<ShapeOf<S>>, reaches?: Reaches<P>) =>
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
  /**
   * Say in which box this node and all below it stay, as it is seen from the node. While that is out of view, none of them
   * is asked what it draws. Those that are `"everywhere"` are always drawn.
   */
  readonly bounds: (box: Extent | "everywhere") => Effect.Effect<void, never, Making | OnPage | I>
  /** Say how far from the camera this node and all below it are drawn, from one distance up to another. */
  readonly range: (range: { readonly from?: number; readonly to?: number }) => Effect.Effect<void, never, Making | OnPage | I>
  /** Tell whether some of a box is in view, as it is seen from the node. */
  readonly onScreen: (box: Extent) => Effect.Effect<OnScreen, never, Making | OnPage | I>
  /** Say how much is seen of this node and those below it: a part of 1, or nothing to hide them. */
  readonly item: <P extends object>(
    opacity: (props: P) => number | undefined, fade: (renderer: S) => (key: string, opacity: number, shape: ShapeOf<S>) => ShapeOf<S>
  ) => (props: Props<P>) => Effect.Effect<void, never, Making | OnPage | I>
}
/** Whether some of a box is in view. */
export interface OnScreen {
  /** Whether it was in view in the last frame that was drawn. */
  readonly now: Effect.Effect<boolean>
  /** It came into view, at the first tick after that was drawn. */
  readonly entered: Heard<void>
  /** Nothing of it is in view any more. */
  readonly left: Heard<void>
}
type ShapeOf<S> = S extends { readonly stage: Stage<infer N, any> } ? N : never

const declaring = <I, S>(service: Context.Service<I, S>) => (drawing: (by: By) => Drawing) => Effect.gen(function*() {
  const renderer = yield* service, node = yield* Making
  pageOf(node)
  node.drawings.push(drawing({ name: service.key, renderer }))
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
    shape: (make, { of = [], extent, shade } = { of: [] }) => props => {
      const names: readonly PropertyKey[] = of, some = Object.fromEntries(Object.entries(props).filter(([name]) => names.includes(name))) as typeof props
      type Now = Parameters<typeof make>[2]
      const read = reading(props) as () => Now | Effect.Effect<Now>, lit = reading(some) as () => Effect.Effect<Now>
      /** What was read at this moment to know whether it is in view. All of it is, because reading twice costs more than that. */
      let known: { readonly at: Seen; readonly props: Now } | undefined
      return draw((renderer, key, at) => {
        const now = known?.at === at ? known.props : read()
        return Effect.isEffect(now) ? Effect.map(now as Effect.Effect<Now>, now => make(renderer, key, now)) : make(renderer, key, now)
      }, {
        extent: deciding(some, extent, (what, at) => Effect.map(read() as Effect.Effect<Now>, props => {
          known = { at, props }
          return what(props)
        })),
        shade: deciding(some, shade, what => Effect.map(lit(), what)),
        due: true
      })
    },
    particles: particles(service) as Nodes<I, S>["particles"],
    camera: cameras(service),
    layer: declare(by => ({ _tag: "Layer", by })),
    range: ({ from = 0, to = Infinity }) => {
      if (!(from >= 0 && from < to)) throw new RangeError(`Invalid range from ${from} to ${to}`)
      return declare(by => ({ _tag: "Range", by, from, to }))
    },
    onScreen: box => Effect.gen(function*() {
      /** What each surface that shows the node said last. */
      const shown = new Map<object, boolean>()
      let told = false
      yield* declare(by => ({ _tag: "Watch", by, box, tell: (on, seen) => void shown.set(on, seen) }))
      const now = () => {
        for (const on of shown.keys()) if (closed.has(on)) shown.delete(on)
        return [...shown.values()].includes(true)
      }
      const node = yield* Making, declared = () => signalOf<void>(new Channel({ node, at: node.signals++ }))
      const entered = declared(), left = declared()
      // It has no time, because a node that rests while it is out of view has to hear that it is back.
      node.processes.push({ run: Effect.suspend(() => {
        const seen = now()
        if (seen === told) return Effect.void
        told = seen
        return (told ? entered : left).emit()
      }) })
      return { now: Effect.sync(now), entered, left }
    }) as never,
    bounds: box => declare(by => ({ _tag: "Bounds", by, box: box === "everywhere" ? box : { ...box, casts: true } })),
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
