/**
 * Where the controls of a page go. It is worked out before each drawing from what they say then, one axis after the other:
 * how high a text is depends on how wide it is. What is drawn, a test and a tool all read what comes out.
 */
import type { Size } from "../../browser/Renderer.js"
import * as Node2D from "../../Node2D.js"
import type { Live, Run } from "../node/tree.js"
import type { View2D } from "./camera2d.js"
import type { Sight } from "./cameras.js"
import type { Holds } from "./holding.js"
import { followedBy, followedOf } from "./follow.js"
import { refresh } from "./letters.js"
import { type Control, pagedOf, type Seen } from "./paged.js"
import type { HtmlView } from "./screen.js"
import { layerOf, outside, type Spot, stand, type Standing, through } from "./standing.js"

export type Axis = "x" | "y"
export type Align = "fill" | "start" | "center" | "end"
type Both<A> = Readonly<Record<Axis, A>>
/** The least that something needs on one axis, and what it takes when there is room. */
export type Need = readonly [least: number, wish: number]
export type Sides = readonly [before: number, after: number]

/** How a container arranges what is in it. */
export type Flow =
  | { readonly _tag: "Line"; readonly along: Axis; readonly gap: number }
  | { readonly _tag: "Grid"; readonly columns: number; readonly gap: number }
  | { readonly _tag: "Stack" }
  /** What is in it is as large as it wants to be, and is moved in it. */
  | { readonly _tag: "Scroll"; readonly by: Scrolled }

/** How far something is scrolled. The container keeps it, and each layout sees that it is no farther than there is. */
export interface Scrolled {
  readonly along: Both<boolean>
  offset: Both<number>
  /** The farthest it goes, and how much is shown at a time. */
  most: Both<number>
  room: Both<number>
}

/** What a control says at one moment. */
export interface Asked {
  readonly visible: boolean
  readonly align: Both<Align>
  readonly grow: number
  readonly margin: Both<Sides>
  readonly padding: Both<Sides>
  readonly least: Both<number>
  readonly most: Both<number>
  readonly flow: Flow | undefined
  /** What it needs itself, whatever is in it. Its width is known when it is asked for its height. */
  readonly content: (axis: Axis, width: number) => Need
}

/** What the element of a field needs to know. The browser draws what is typed, and has the caret and the selection. */
export interface Field {
  readonly type: "text" | "password" | "email" | "search"
  readonly placeholder: string
  readonly maxLength: number | undefined
  readonly autocomplete: string | undefined
  readonly padding: Both<Sides>
  readonly text: Lettered
}
/** What the page shows in place of a drawing. */
export interface Island {
  readonly view: HtmlView<unknown>
  /** The node that wrote it, which is the one that it reads and that hears it. */
  readonly of: Live
  readonly text: Lettered
}
interface Lettered {
  readonly font: string
  readonly color: string
}

/** What a control is, for whoever does not see it. */
export interface About {
  readonly role: "group" | "image" | "none" | "text" | "heading" | "progressbar" | "button" | "slider" | "textbox" | "html"
  readonly name: string
  readonly value?: number | string
  readonly disabled?: boolean
  /** Whether it keeps a pointer from what is behind it. One that can be used always does. */
  readonly solid?: boolean
  /** The level of a heading. */
  readonly level?: 1 | 2 | 3
  /** Whether a change of it is read out. */
  readonly live?: boolean
  readonly range?: { readonly min: number; readonly max: number; readonly step?: number | undefined }
  readonly field?: Field
  readonly island?: Island
}

/** What a player can do with a control. It runs in the node of the control. */
export interface Acts {
  readonly press: (player: string) => Run
  readonly value?: {
    readonly set: (value: number) => Run
    /** A pointer is at this part of its width. */
    readonly at: (part: number) => Run
    readonly step: (by: 1 | -1) => Run
  }
  /** Put this text into it. What can be written in gets the focus from a pointer, and is not pressed by one. */
  readonly write?: (text: string) => Run
}

export interface Laid extends Control<Node2D.Pose> {
  readonly ask: () => unknown
  readonly about: () => About
  /** Nothing, for one that only shows something. */
  readonly acts?: Acts | undefined
  /** What a pointer on it holds until it lifts, and `Keys.Accept` too if it is a button. */
  readonly holds?: Holds | undefined
  readonly scrolled?: Scrolled | undefined
  size: Dimensions
}
export interface Dimensions {
  readonly width: number
  readonly height: number
}
/** The control that a node is, if it is one. */
const laidOf = (node: Live) => pagedOf(node).control as Laid | undefined

/** One control where it is drawn. */
export interface Settled extends About {
  readonly node: Live
  readonly acts: Acts | undefined
  readonly holds: Holds | undefined
  /** The control around it in the same picture, and its place in the order of the tree. */
  readonly within: Live | undefined
  readonly order: number
  /** In units of the surface. */
  readonly rect: Rect
  /** The part of it that is not cut by what it is scrolled in, if any is left. */
  readonly seen: Rect | undefined
  /** The nearest control around it that scrolls, and how far this one is scrolled if it does so itself. */
  readonly scroller: Live | undefined
  readonly scrolled: Scrolled | undefined
  /** How large it is drawn on each axis, by the camera of its picture and by what scales it. */
  readonly zoom: Both<number>
  /** Whether it is seen the other way round on an axis of the surface, so that it begins at the right or at the bottom. */
  readonly flips: Both<boolean>
  /** How large it is without that. */
  readonly size: Dimensions
  /** How much of it is seen through, for what the browser draws. */
  readonly opacity: number
}
export interface Rect extends Dimensions {
  readonly x: number
  readonly y: number
}

type Ask = <A>(node: Live, what: (at: Seen) => unknown) => A
interface Item {
  readonly control: Laid
  readonly asked: Asked
  readonly inside: Item[]
  readonly need: { x: Need; y: Need }
}
/** A control that no container holds. */
interface Top {
  readonly item: Item
  /** It is at a point, and not in a cell. */
  readonly point: boolean
  /** The part of the surface that its picture has. */
  readonly room: Dimensions
  /** The control whose cell it has, in place of all of that. */
  readonly on: Laid | undefined
}

const { space } = Node2D
const nothing: Need = [0, 0]
const add = (needs: readonly Need[], more = 0): Need =>
  needs.reduce(([a, b], [least, wish]) => [a + least, b + wish] as const, [more, more] as const)
const largest = (needs: readonly Need[]): Need =>
  needs.reduce(([a, b], [least, wish]) => [Math.max(a, least), Math.max(b, wish)] as const, nothing)
const sum = (numbers: readonly number[]) => numbers.reduce((all, one) => all + one, 0)

/** The rows of a grid, or its columns. */
function lanes(items: readonly Item[], columns: number, axis: Axis): readonly (readonly Item[])[] {
  const all: Item[][] = []
  items.forEach((item, i) => { (all[axis === "x" ? i % columns : Math.floor(i / columns)] ??= []).push(item) })
  return all
}

const lane = (items: readonly Item[], axis: Axis) => largest(items.map(one => outer(one, axis)))
const tracks = (all: readonly (readonly Item[])[], axis: Axis, gap: number) =>
  add(all.map(items => lane(items, axis)), gap * (all.length - 1))

/** What a control needs in its cell, with its margin. */
function measure(item: Item, axis: Axis): Need {
  const { control, asked, inside } = item, { flow } = asked, needs = inside.map(one => measure(one, axis))
  const held = !flow || inside.length === 0 ? nothing
    : flow._tag === "Line" && flow.along === axis ? add(needs, flow.gap * (needs.length - 1))
    : flow._tag === "Grid" ? tracks(lanes(inside, flow.columns, axis), axis, flow.gap)
    : flow._tag === "Scroll" && flow.by.along[axis] ? [0, largest(needs)[1]] as const
    : largest(needs)
  const own = asked.content(axis, control.size.width), padding = sum(asked.padding[axis])
  const bounded = (i: 0 | 1) => Math.min(asked.most[axis], Math.max(asked.least[axis], own[i], held[i] + padding))
  item.need[axis] = [bounded(0), Math.max(bounded(0), bounded(1))]
  return outer(item, axis)
}
const outer = ({ asked, need }: Item, axis: Axis): Need => add([need[axis]], sum(asked.margin[axis]))

/** Share the room of a line among its cells. Each gets what it takes, and then the ones that grow more, or all of them less. */
function share(needs: readonly Need[], grow: readonly number[], room: number): readonly number[] {
  const free = room - sum(needs.map(([, wish]) => wish)), all = sum(grow)
  if (free >= 0) return needs.map(([, wish], i) => all > 0 ? wish + free * grow[i]! / all : wish)
  const slack = sum(needs.map(([least, wish]) => wish - least)), part = slack > 0 ? Math.min(1, -free / slack) : 0
  return needs.map(([least, wish]) => wish - part * (wish - least))
}

const where: Readonly<Record<Align, number>> = { fill: 0, start: 0, center: 0.5, end: 1 }

/** Put a control into its cell, and what it holds into their cells in it. */
function put({ control, asked, inside, need }: Item, axis: Axis, start: number, length: number, point = false) {
  const [before, after] = asked.margin[axis], room = length - before - after, align = asked.align[axis], [least, wish] = need[axis]
  const long = point ? wish : align === "fill" ? Math.max(least, Math.min(room, asked.most[axis])) : Math.min(wish, Math.max(room, least))
  const at = start + before + (room - long) * where[align], { x, y } = control.at!, { size } = control
  if (axis === "x") {
    control.at = { x: at, y, angle: 0 }
    control.size = { width: long, height: size.height }
  } else {
    control.at = { x, y: at, angle: 0 }
    control.size = { width: size.width, height: long }
  }
  const { flow } = asked, [from, to] = asked.padding[axis], free = Math.max(0, long - from - to)
  if (!flow || inside.length === 0) return
  const line = (all: readonly (readonly Item[])[], gap: number) => {
    const needs = all.map(items => lane(items, axis)), grow = all.map(items => Math.max(...items.map(({ asked }) => asked.grow)))
    const lengths = share(needs, grow, free - gap * (all.length - 1))
    let next = from
    all.forEach((items, i) => {
      for (const one of items) put(one, axis, next, lengths[i]!)
      next += lengths[i]! + gap
    })
  }
  switch (flow._tag) {
    case "Line":
      if (flow.along === axis) return line(inside.map(one => [one]), flow.gap)
      break
    case "Grid": return line(lanes(inside, flow.columns, axis), flow.gap)
    case "Stack": break
    case "Scroll": {
      const { by } = flow, all = by.along[axis] ? Math.max(free, largest(inside.map(one => outer(one, axis)))[1]) : free
      const most = all - free, offset = Math.max(0, Math.min(by.offset[axis], most))
      by.room = { ...by.room, [axis]: free }
      by.most = { ...by.most, [axis]: most }
      by.offset = { ...by.offset, [axis]: offset }
      for (const one of inside) put(one, axis, from - offset, all)
      return
    }
    default: {
      const unknown: never = flow
      throw new TypeError(`Unknown flow ${String(unknown)}`)
    }
  }
  for (const one of inside) put(one, axis, from, free)
}

/** Whether a node is shown, as far as the nodes above it up to this one say, and whether something carries it in its picture. */
function wayTo(node: Live, end: Live | undefined, root: Live, ask: Ask): "cell" | "point" | undefined {
  let carried = false, same = true
  for (let at: Live | undefined = node; at && at !== end; at = at === root ? undefined : at.parent) {
    const { place } = at, followed = followedOf(at) ?? (at === root ? followedBy(at) : undefined)
    if (followed && !followed.drawn()) return undefined
    if (place?.space === space && place.own() === undefined) return undefined
    for (const drawing of pagedOf(at).drawings) {
      if (drawing._tag === "Item" && drawing.by.renderer.stage.space === space && ask(at, drawing.opacity) === undefined) return undefined
    }
    // Nothing carries a picture of its own.
    if (layerOf(space, at)) same = false
    if (same && (place?.space === space || followed?.placed(space))) carried = true
  }
  return carried ? "point" : "cell"
}

/** What the nodes from the surface down to this one say about its opacity. */
function opacityOf(node: Live, root: Live, ask: Ask): number {
  let all = 1
  for (let at: Live | undefined = node; at; at = at === root ? undefined : at.parent) {
    for (const drawing of pagedOf(at).drawings) {
      if (drawing._tag === "Item" && drawing.by.renderer.stage.space === space) all *= ask<number | undefined>(at, drawing.opacity) ?? 0
    }
  }
  return all
}

/** How much stays free between a control that is brought into sight and the edge that cut it. */
const clear = 8

/** Scroll whatever a control is in, so that it is in sight. It is true if anything had to move. */
function reveal(node: Live): boolean {
  let own = laidOf(node)!, moved = false
  const { width, height } = own.size, at = { x: 0, y: 0 }, long = { x: width, y: height }
  // A picture of its own lies over what is around it, and is not scrolled with that.
  for (let one = node; one.parent && !layerOf(space, one); one = one.parent) {
    const next = laidOf(one.parent)
    if (!next) continue
    at.x += own.at!.x
    at.y += own.at!.y
    own = next
    const { scrolled } = next
    if (!next.at) break
    if (!scrolled) continue
    for (const axis of ["x", "y"] as const) {
      if (!scrolled.along[axis]) continue
      // The edge that is nearer to what is in it is the one that it is scrolled to.
      const start = at[axis], over = start + long[axis] - next.size[axis === "x" ? "width" : "height"]
      const by = start < 0 ? start - clear : over > 0 ? Math.min(start, over + clear) : 0
      const offset = Math.max(0, Math.min(scrolled.offset[axis] + by, scrolled.most[axis])), went = offset - scrolled.offset[axis]
      if (Math.abs(went) < 1e-6) continue
      scrolled.offset = { ...scrolled.offset, [axis]: offset }
      at[axis] -= went
      moved = true
    }
  }
  return moved
}

/** Work out where every control of a node and all below it goes, with one of them in sight if there is one to `keep` there. */
export function lay(root: Live, [width, height]: Size, ask: Ask, keep?: Live) {
  refresh()
  const tops: Top[] = []
  const visit = (node: Live, above: { readonly item: Item; readonly node: Live } | undefined, room: Dimensions) => {
    if (node.freed) return
    const control = laidOf(node), layer = layerOf(space, node)
    let around = layer ? undefined : above
    // What is in a part of the surface has only that part.
    if (layer) room = layer.box ? ask<Rect>(node, () => layer.box) : { width, height }
    if (control) {
      control.at = undefined
      const way = wayTo(node, around?.node, root, ask), asked = way && ask<Asked>(node, control.ask)
      if (!asked?.visible) return
      const item: Item = { control, asked, inside: [], need: { x: nothing, y: nothing } }
      control.at = space.identity
      if (around?.item.asked.flow) around.item.inside.push(item)
      else tops.push({ item, point: way === "point", room, on: around?.item.control })
      around = { item, node }
    }
    for (const child of node.children) visit(child, around, room)
  }
  visit(root, undefined, { width, height })
  // A control is before what lies in it, so its size is known by then.
  const place = (known: boolean) => {
    for (const { item, point, room, on } of tops) for (const axis of ["x", "y"] as const) {
      if (!known) measure(item, axis)
      const cell = on?.size ?? room
      put(item, axis, 0, point ? 0 : axis === "x" ? cell.width : cell.height, point)
    }
  }
  place(false)
  if (keep && !keep.freed && laidOf(keep)?.at && reveal(keep)) place(true)
}

/** The part of one that is in the other. */
export const meet = (a: Rect, b: Rect): Rect | undefined => {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y)
  const width = Math.min(a.x + a.width, b.x + b.width) - x, height = Math.min(a.y + a.height, b.y + b.height) - y
  return width >= 0 && height >= 0 ? { x, y, width, height } : undefined
}

/** Every control that the last layout shows, back to front, with where it is on the surface. */
export function settled(root: Live, { alpha }: Seen, ask: Ask): readonly Settled[] {
  interface Picture {
    camera?: { readonly chosen: number; readonly view: View2D }
    readonly box?: Rect | undefined
    readonly found: (Pick<Settled, "node" | "within" | "order" | "scroller"> & { readonly control: Laid; readonly spot: Spot<Node2D.Pose> })[]
  }
  const pictures: Picture[] = [{ found: [] }]
  let order = 0
  const visit = (node: Live, above: Standing<Node2D.Pose>, outer: Picture, holder: Live | undefined, around: Live | undefined) => {
    const control = laidOf(node)
    if (node.freed || control && control.at === undefined) return
    const own = stand(space, node, above, alpha, node === root)
    if (!own) return
    const layer = layerOf(space, node), picture: Picture = layer ? { found: [], box: layer.box && ask<Rect>(node, () => layer.box) } : outer
    const scroller = picture === outer ? around : undefined
    if (picture !== outer) pictures.push(picture)
    for (const drawing of pagedOf(node).drawings) {
      if (drawing._tag !== "Camera" || drawing.by.renderer.stage.space !== space) continue
      const chosen = drawing.chosen()
      if (!picture.camera || chosen > picture.camera.chosen) picture.camera = { chosen, view: ask<Sight<View2D>>(node, drawing.look).view }
    }
    const within = picture === outer ? holder : undefined
    if (control) picture.found.push({ node, control, spot: own, within, scroller, order: order++ })
    for (const child of node.children) visit(child, own, picture, control ? node : within, control?.scrolled ? node : scroller)
  }
  visit(root, outside(space), pictures[0]!, undefined, undefined)
  const sights = new Map<Live, Rect | undefined>()
  return pictures.flatMap(({ camera, box, found }) => found.map(({ node, control, spot, within, scroller, order }) => {
    const { size } = control, { here, frame } = spot, flat = !frame && here.angle === 0 && !camera?.view.pose.angle
    // One that is not turned is known by two of its corners, and nearly all of them are not.
    const corners = [[0, 0], [size.width, size.height], ...flat ? [] : [[size.width, 0], [0, size.height]]].map(([x, y]) => {
      const at = through(space, spot, { x: x!, y: y!, angle: 0 }).here
      return camera ? camera.view.worldToScreen(at) : box ? { x: at.x + box.x, y: at.y + box.y } : at
    })
    const x = Math.min(...corners.map(at => at.x)), y = Math.min(...corners.map(at => at.y))
    const rect = { x, y, width: Math.max(...corners.map(at => at.x)) - x, height: Math.max(...corners.map(at => at.y)) - y }
    // What scrolls is before all that it scrolls.
    const cut = scroller && sights.get(scroller), left = scroller ? cut && meet(rect, cut) : box ? meet(rect, box) : rect
    // Something without a size of its own can still draw where it is.
    const seen = left && left.width > 0 && left.height > 0 ? left : undefined
    if (control.scrolled) sights.set(node, seen)
    control.away = left === undefined
    const near = camera?.view.zoom ?? 1, m = frame?.matrix
    const zoom = m ? { x: near * Math.hypot(m[0], m[1]), y: near * Math.hypot(m[3], m[4]) } : { x: near, y: near }
    // One that is turned takes the room of the box around it, as it is seen.
    const inner = { width: zoom.x > 0 ? rect.width / zoom.x : size.width, height: zoom.y > 0 ? rect.height / zoom.y : size.height }
    const [first, , right, below] = corners, flips = { x: !flat && right!.x < first!.x, y: !flat && below!.y < first!.y }
    const about = control.about(), opacity = about.field || about.island ? opacityOf(node, root, ask) : 1
    return {
      node, within, scroller, order, acts: control.acts, holds: control.holds, scrolled: control.scrolled, zoom, flips, size: inner, opacity, ...about, rect, seen
    }
  }))
}
