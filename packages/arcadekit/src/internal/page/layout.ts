/**
 * Where the controls of a page go. It is worked out before each drawing from what they say then, one axis after the other:
 * how high a text is depends on how wide it is. What is drawn, a test and a tool all read what comes out.
 */
import type { Size } from "../../browser/Renderer.js"
import * as Node2D from "../../Node2D.js"
import type { Control, Live, Run, Seen } from "../node/tree.js"
import { followedBy, followedOf } from "./follow.js"
import { refresh } from "./letters.js"
import { layerOf, outside, stand, type Standing } from "./standing.js"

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

/** What a control is, for whoever does not see it. */
export interface About {
  readonly role: "group" | "image" | "none" | "text" | "heading" | "progressbar" | "button" | "slider"
  readonly name: string
  readonly value?: number
  readonly disabled?: boolean
  /** Whether it keeps a pointer from what is behind it. One that can be used always does. */
  readonly solid?: boolean
  /** The level of a heading. */
  readonly level?: 1 | 2 | 3
  /** Whether a change of it is read out. */
  readonly live?: boolean
  readonly range?: { readonly min: number; readonly max: number; readonly step?: number | undefined }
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
}

export interface Laid extends Control<Node2D.Pose> {
  readonly ask: () => unknown
  readonly about: () => About
  /** Nothing, for one that only shows something. */
  readonly acts?: Acts | undefined
  size: Dimensions
}
export interface Dimensions {
  readonly width: number
  readonly height: number
}

/** One control where it is drawn. */
export interface Settled extends About {
  readonly node: Live
  readonly acts: Acts | undefined
  /** The control around it, and its place in the order of the tree. */
  readonly within: Live | undefined
  readonly order: number
  /** In units of the surface. */
  readonly rect: Dimensions & { readonly x: number; readonly y: number }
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
  /** The control whose cell it has, in place of the whole surface. */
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
    for (const drawing of at.drawings) {
      if (drawing._tag === "Item" && drawing.by.renderer.stage.space === space && ask(at, drawing.opacity) === undefined) return undefined
    }
    // Nothing carries a picture of its own.
    if (layerOf(space, at)) same = false
    if (same && (place?.space === space || followed?.placed(space))) carried = true
  }
  return carried ? "point" : "cell"
}

/** Work out where every control of a node and all below it goes. */
export function lay(root: Live, [width, height]: Size, ask: Ask) {
  refresh()
  const tops: Top[] = []
  const visit = (node: Live, above: { readonly item: Item; readonly node: Live } | undefined) => {
    if (node.freed) return
    const control = node.control as Laid | undefined
    let around = layerOf(space, node) ? undefined : above
    if (control) {
      control.at = undefined
      const way = wayTo(node, around?.node, root, ask), asked = way && ask<Asked>(node, control.ask)
      if (!asked?.visible) return
      const item: Item = { control, asked, inside: [], need: { x: nothing, y: nothing } }
      control.at = space.identity
      if (around?.item.asked.flow) around.item.inside.push(item)
      else tops.push({ item, point: way === "point", on: around?.item.control })
      around = { item, node }
    }
    for (const child of node.children) visit(child, around)
  }
  visit(root, undefined)
  // A control is before what lies in it, so its size is known by then.
  for (const { item, point, on } of tops) for (const axis of ["x", "y"] as const) {
    measure(item, axis)
    const cell = on?.size ?? { width, height }
    put(item, axis, 0, point ? 0 : axis === "x" ? cell.width : cell.height, point)
  }
}

/** Every control that the last layout shows, back to front, with where it is on the surface. */
export function settled(root: Live, { alpha, size: [width, height] }: Seen, ask: Ask): readonly Settled[] {
  interface Picture {
    camera?: { readonly pose: Node2D.Pose; readonly zoom: number }
    readonly found: (Pick<Settled, "node" | "within" | "order"> & { readonly control: Laid; readonly here: Node2D.Pose })[]
  }
  const pictures: Picture[] = [{ found: [] }]
  let order = 0
  const visit = (node: Live, above: Standing<Node2D.Pose>, outer: Picture, within: Live | undefined) => {
    const control = node.control as Laid | undefined
    if (node.freed || control && control.at === undefined) return
    const own = stand(space, node, above, alpha, node === root)
    if (!own) return
    const picture: Picture = layerOf(space, node) ? { found: [] } : outer
    if (picture !== outer) pictures.push(picture)
    for (const drawing of node.drawings) {
      if (drawing._tag !== "Camera" || drawing.by.renderer.stage.space !== space) continue
      picture.camera ??= { pose: own.here, zoom: ask<{ readonly zoom?: number }>(node, drawing.look).zoom ?? 1 }
    }
    if (control) picture.found.push({ node, control, here: own.here, within, order: order++ })
    for (const child of node.children) visit(child, own, picture, control ? node : within)
  }
  visit(root, outside(space), pictures[0]!, undefined)
  return pictures.flatMap(({ camera, found }) => found.map(({ node, control, here, within, order }) => {
    const { size } = control, corners = [[0, 0], [size.width, 0], [0, size.height], [size.width, size.height]].map(([x, y]) => {
      const at = Node2D.compose(here, { x: x!, y: y! })
      return camera
        ? { x: (at.x - camera.pose.x) * camera.zoom + width / 2, y: (at.y - camera.pose.y) * camera.zoom + height / 2 } : at
    })
    const x = Math.min(...corners.map(at => at.x)), y = Math.min(...corners.map(at => at.y))
    return {
      node, within, order, acts: control.acts, ...control.about(), rect: {
        x, y, width: Math.max(...corners.map(at => at.x)) - x, height: Math.max(...corners.map(at => at.y)) - y
      }
    }
  }))
}
