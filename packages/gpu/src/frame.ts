import type { Look, MeshData, Pixels, Size } from "./types.js"
import { cellsOf } from "./cells.js"
import {
  cast, type EyeNode, type GivenNode, type ImageNode, isShifting, type ListNode, type MadeNode, type NumberNode, type SourceNode,
  type TableNode, type ThingNode
} from "./declare.js"
import type { Card, Ready } from "./device.js"
import { View } from "./eyes.js"
import { Blur } from "./glow.js"
import { cellOf, present, type Values } from "./kinds.js"
import { MadeRows, Maker } from "./made.js"
import { flat, type Paper, Poster, Room, type Store, type Target, target, usage } from "./memory.js"
import type { Plan, Step, ThingDrawing } from "./plan.js"
import { Rows, type RowSet } from "./rows.js"
import { Copies, Counted, Group, type Link, newest, type Painting, Sight } from "./sets.js"
import { Sorted } from "./sorted.js"
import { Table } from "./tables.js"
import type { Binds, Place } from "./wgsl.js"

/** What lies still for so many pictures moves to the map of what stands still. */
const patience = 30

function sizeOf(size: number | Size = 1, screen: Size): Size {
  if (typeof size !== "number") return size
  return [Math.max(1, Math.round(screen[0] * size)), Math.max(1, Math.round(screen[1] * size))]
}
const same = (a: Size, b: Size) => a[0] === b[0] && a[1] === b[1]

function memo<K, V>(map: Map<K, V>, key: K, make: () => V) {
  let value = map.get(key)
  if (value === undefined) map.set(key, value = make())
  return value
}

/** The numbers of `given`, with the picture in which each last changed. */
class Numbers {
  private held: GPUBuffer | undefined
  private readonly changes = new Map<string, number>()
  /** The pictures in which their past last changed. */
  private readonly catches = new Map<string, number>()
  private readonly words: Uint32Array
  private readonly was: Uint32Array
  private readonly fresh: Uint32Array
  private readonly freshFloats: Float32Array
  private keeps = false
  private begun = false

  constructor(private readonly store: Store, private readonly given: GivenNode) {
    const { stride } = given.layout
    this.words = new Uint32Array(stride / 4)
    this.was = new Uint32Array(stride / 4)
    this.fresh = new Uint32Array(stride / 4)
    this.freshFloats = new Float32Array(this.fresh.buffer)
  }
  /** Before the first picture: somebody reads what they were in the last one. */
  keep() { this.keeps = true }
  get buffer() {
    const size = this.given.layout.stride * (this.keeps ? 2 : 1)
    return this.held ??= this.store.device.createBuffer({ label: "The numbers of a picture", size, usage: usage.rows })
  }
  take(data: Values, now: number) {
    const { fresh, freshFloats, words, was, given: { numbers, layout: { stride } }, store: { device: { queue } } } = this
    for (const { cell: { at, write }, of, key, counts } of numbers) {
      const value = present(data, of)
      if (counts) fresh[at] = counts(value)
      else write(freshFloats, fresh, at, key === undefined ? value : present(value, key))
    }
    // What the first picture shows has not moved.
    if (this.keeps && this.copy(this.begun ? words : fresh, was, this.catches, now)) queue.writeBuffer(this.buffer, stride, was)
    this.begun = true
    if (this.copy(fresh, words, this.changes, now)) queue.writeBuffer(this.buffer, 0, words)
  }
  /** Whether there was something else before. */
  private copy(from: Uint32Array, to: Uint32Array, changes: Map<string, number>, now: number) {
    let changed = false
    for (const { cell: { at, size, member } } of this.given.numbers) {
      for (let i = at; i < at + size; i++) {
        if (from[i] === to[i]) continue
        to[i] = from[i]!
        changes.set(member, now)
        changed = true
      }
    }
    return changed
  }
  /** A `"u32"` as the page gave it. */
  readonly valueOf = ({ cell }: NumberNode) => this.words[cell.at]!
  changed({ numbers, pastNumbers }: Binds) {
    let most = 0
    for (const member of numbers) most = Math.max(most, this.changes.get(member) ?? 0)
    for (const member of pastNumbers) most = Math.max(most, this.catches.get(member) ?? 0)
    return most
  }
  destroy() { this.held?.destroy() }
}

/** Which rows of a list reach where. */
class Cells {
  readonly room: Room
  private words = new Uint32Array(0)
  private made = -1

  constructor(store: Store, private readonly list: ListNode, readonly rows: Rows) {
    this.room = new Room(store, `The cells of ${JSON.stringify(list.name)}`, usage.rows)
  }
  update(now: number) {
    const { rows, list: { layout } } = this
    if (this.made >= rows.changed) return
    this.made = now
    this.words = cellsOf(rows.floats, rows.count, layout.stride / 4, cellOf(layout, "at")!.at, cellOf(layout, "reach")!.at)
    this.room.fit(this.words.byteLength)
    this.room.write(this.words)
  }
  rest() { if (this.room.rest()) this.room.write(this.words) }
}

/** Something that is painted in a picture. */
interface Stage {
  /** The picture in which it was last painted. */
  readonly changed: number
  readonly view: GPUTextureView
  readonly size: Size
  /** Find out whether it has to be painted, and get all ready for that. */
  readonly prepare: (now: number, screen: Size) => void
  readonly culls: readonly Counted[]
  readonly paint: () => void
  readonly rest?: () => void
  readonly destroy: () => void
}

/** A part of what an eye sees, with an image of its own. */
interface Part { target: Target | undefined; members: readonly Painting[]; paint: boolean }

class Seen implements Stage {
  changed = -1
  culls: readonly Counted[] = []
  /** A map has one part for what stands still and one for what moves. Everything else has one. */
  readonly parts: readonly Part[]

  constructor(
    private readonly store: Store, private readonly eye: EyeNode, private readonly look: View,
    private readonly paintings: readonly Painting[], private readonly paper: Paper
  ) {
    this.parts = Array.from({ length: paper.colors ? 1 : 2 }, () => ({ target: undefined, members: [], paint: false }))
  }
  get view() { return this.parts[0]!.target!.view }
  get size() { return this.look.size }

  prepare(now: number) {
    const { look, paintings, changed: before, eye, paper, store } = this, { size } = look, map = !paper.colors
    this.culls = []
    const moved = Math.max(look.shifts ? look.shifted : look.changed, paper.motion ? look.either : 0) > before
    const changes = paintings.map(one => one.changed)
    if (!moved && !changes.some(change => change > before)) return
    this.changed = now
    this.culls = this.parts.flatMap((part, i) => {
      // What has not changed since the first picture stands still from the start.
      const members = map ? paintings.filter((_, k) => (changes[k]! <= 1 || now - changes[k]! >= patience) === (i === 0)) : paintings
      // Nobody reads more than one pixel of a map that nothing is in.
      const room: Size = map && !members.length ? [1, 1] : size
      part.paint = !part.target || !same(part.target.size, room) || members.length > 0 && moved ||
        members.length !== part.members.length || members.some((one, k) => one !== part.members[k] || one.changed > before)
      part.members = members
      if (!part.paint) return []
      if (!part.target || !same(part.target.size, room)) {
        if (part.target) store.later(part.target)
        part.target = undefined
        part.target = target(store, `What ${JSON.stringify(eye.name)} sees`, room, paper)
      }
      return members.flatMap(one => one.prepare(look))
    })
  }
  paint() {
    for (const part of this.parts) {
      if (!part.paint) continue
      part.paint = false
      const { passes } = part.target!
      for (const [i, descriptor] of passes.entries()) {
        const pass = this.store.encoder.beginRenderPass(descriptor)
        for (const one of part.members) if (passes.length === 1 || one.solid === !i) one.paint(pass)
        pass.end()
      }
    }
  }
  rest() { for (const one of this.paintings) one.rest() }
  destroy() {
    for (const { target } of this.parts) target?.destroy()
    for (const one of this.paintings) one.destroy()
  }
}

class Painted implements Stage {
  changed = -1
  readonly culls = []
  /** One, or two that swap if it reads what it was before. The first one is the image of this picture. */
  private targets: readonly Target[] = []
  private readonly settings: GPUBuffer
  private readonly links: readonly Link[]
  private readonly group: Group
  private readonly pipeline: GPURenderPipeline
  private due = false

  constructor(
    private readonly store: Store, private readonly step: Extract<Step, { readonly kind: "paint" }>, ready: Ready,
    links: (binds: Binds, own: Link["resource"]) => readonly Link[]
  ) {
    const { layout, pipeline } = ready.drawings.get(step.draw)!
    this.settings = store.device.createBuffer({ label: step.draw.what, size: 16, usage: usage.settings })
    this.links = links(step.draw.binds, () => this.settings)
    this.group = new Group(store, layout, this.links)
    this.pipeline = pipeline
  }
  get view() { return this.targets[0]!.view }
  get before() { return this.targets[1]!.view }
  get size() { return this.targets[0]!.size }

  prepare(now: number, screen: Size) {
    const { store, targets, step: { draw, paint, before } } = this, size = sizeOf(paint.options.size, screen)
    const other = !targets.length || !same(this.size, size)
    if (!other && !before && newest(this.links) <= this.changed) return
    this.changed = now
    this.due = true
    if (!other) {
      if (before) this.targets = [targets[1]!, targets[0]!]
      return
    }
    for (const target of targets) store.later(target)
    this.targets = []
    // A new image is all 0, which is what it was before the first picture.
    this.targets = Array.from({ length: before ? 2 : 1 }, () => target(store, draw.what, size, flat))
    store.device.queue.writeBuffer(this.settings, 0, new Float32Array([...size, 0, 0]))
  }
  paint() {
    if (!this.due) return
    this.due = false
    const pass = this.store.encoder.beginRenderPass(this.targets[0]!.passes[0]!)
    pass.setPipeline(this.pipeline)
    pass.setBindGroup(0, this.group.get())
    pass.draw(3)
    pass.end()
  }
  destroy() {
    for (const target of this.targets) target.destroy()
    this.settings.destroy()
  }
}

class Blurred implements Stage {
  changed = -1
  readonly culls = []
  private blur: Blur | undefined
  private due = false

  constructor(private readonly card: Card, private readonly from: Stage) {}
  size: Size = [0, 0]
  get view() { return this.blur!.view }

  prepare(now: number) {
    const { from, card } = this, { size } = from
    if (from.changed <= this.changed) return
    this.changed = now
    this.due = true
    if (this.blur && same(size, this.size)) return
    if (this.blur) card.store.later(this.blur)
    this.blur = undefined
    this.blur = new Blur(card.store, card.glow, size)
    this.size = size
  }
  paint() {
    if (this.due) this.blur!.paint(this.from.view)
    this.due = false
  }
  destroy() { this.blur?.destroy() }
}

/** One picture that a node shows, with all that it holds on the card. It makes the next one out of what the page gives. */
export class Frame {
  /** The picture that is being made. */
  private now = 0
  private readonly numbers: Numbers
  private readonly rows = new Map<ListNode, Rows>()
  private readonly made = new Map<MadeNode, MadeRows>()
  private readonly makers: readonly Maker[]
  private readonly cells = new Map<ListNode, Cells>()
  private readonly tables = new Map<TableNode, Table>()
  private readonly posters = new Map<ImageNode, Poster>()
  private readonly views = new Map<EyeNode, View>()
  private readonly copies = new Map<ThingNode, Copies>()
  private readonly stages = new Map<SourceNode, Stage>()

  constructor(private readonly card: Card, private readonly plan: Plan, ready: Ready) {
    const { store } = card, { given, makes, steps } = plan
    this.numbers = new Numbers(store, given)
    for (const eye of given.eyes) this.views.set(eye, new View(store, eye.name))
    for (const { rows } of makes) this.made.set(rows, new MadeRows(store, rows))
    this.makers = makes.map(making =>
      new Maker(store, this.made.get(making.rows)!, making, ready.makings.get(making)!, this.links, this.numbers.valueOf))
    for (const step of steps) {
      switch (step.kind) {
        case "eye": {
          const { eye, paper, layers } = step
          const sightOf = (draw: ThingDrawing) => new Sight(
            store, eye, ready.drawings.get(draw)!, memo(this.copies, draw.thing, () => this.copiesOf(draw.thing)), draw.binds, this.links
          )
          const paintings = layers.flatMap(({ sorted, draws }): Painting | readonly Painting[] =>
            sorted ? new Sorted(draws.map(sightOf)) : draws.map(draw => new Counted(store, card.cull, paper, sightOf(draw))))
          const view = this.views.get(eye)!
          view.shifts = paper.colors && isShifting(eye)
          this.stages.set(eye, new Seen(store, eye, view, paintings, paper))
          break
        }
        case "paint":
          this.stages.set(step.paint, new Painted(store, step, ready, this.links))
          break
        case "blur":
          this.stages.set(step.blur, new Blurred(card, this.stages.get(step.blur.of)!))
          break
        default: {
          const never: never = step
          throw new TypeError(`Unknown step ${JSON.stringify(never)}`)
        }
      }
    }
  }

  private listOf(list: ListNode) { return memo(this.rows, list, () => new Rows(this.card.store, list)) }
  private rowsOf(rows: ListNode | MadeNode): RowSet { return rows.kind === "list" ? this.listOf(rows) : this.made.get(rows)! }
  private tableOf(table: TableNode) { return memo(this.tables, table, () => new Table(this.card.store, table)) }
  private copiesOf(thing: ThingNode) {
    return new Copies(this.card.store, this.card.meshes(thing.shape.corners), thing, thing.each && this.rowsOf(thing.each))
  }
  private readonly links = (binds: Binds, own: Link["resource"]) => Array.from(binds.all.values(), ({ place }): Link =>
    place.of === "own" ? { resource: own, changed: () => 0 } : this.link(place, binds))

  /** Where on this card a shader finds what it reads. */
  private link(place: Exclude<Place, { readonly of: "own" }>, binds: Binds): Link {
    switch (place.of) {
      case "world":
        if (binds.pastNumbers.size) this.numbers.keep()
        return { resource: () => this.numbers.buffer, changed: () => this.numbers.changed(binds) }
      case "rows": {
        const rows = this.rowsOf(place.list)
        return { resource: () => rows.buffer, changed: () => rows.changed }
      }
      case "past rows": {
        const rows = this.rowsOf(place.list)
        rows.keep()
        return { resource: () => rows.past, changed: () => rows.caught }
      }
      case "cells": {
        const { list } = place, cells = memo(this.cells, list, () => new Cells(this.card.store, list, this.listOf(list)))
        return { resource: () => cells.room.buffer, changed: () => cells.rows.changed }
      }
      case "table": {
        const table = this.tableOf(place.table)
        return { resource: () => table.buffer, changed: () => table.changed }
      }
      case "past table": {
        const table = this.tableOf(place.table)
        table.keep()
        return { resource: () => table.past, changed: () => table.caught }
      }
      case "images": {
        const rows = this.listOf(place.list), album = rows.albums.get(place.field)!
        return { resource: () => album.view, changed: () => rows.changed }
      }
      case "image": {
        const { image } = place, what = `The image ${JSON.stringify(this.plan.given.names.get(image))}`
        const poster = memo(this.posters, image, () => new Poster(this.card.store, what, image.options))
        return { resource: () => poster.view!, changed: () => poster.changed }
      }
      case "look": {
        const view = this.views.get(place.eye)!, past = binds.pastEyes.has(place.eye)
        if (past) view.keep()
        const shifts = binds.shifts.has(place.eye)
        return { resource: () => view.buffer, changed: () => Math.max(past ? view.either : view.changed, shifts ? view.shifted : 0) }
      }
      case "back": {
        const view = this.views.get(place.eye)!, { back } = view
        return { resource: () => back, changed: () => view.either }
      }
      case "still":
      case "moving": {
        const seen = this.seen(place.eye), part = seen.parts[place.of === "still" ? 0 : 1]!
        return { resource: () => part.target!.view, changed: () => seen.changed }
      }
      case "depth": {
        const seen = this.seen(place.eye)
        return { resource: () => seen.parts[0]!.target!.depth!, changed: () => seen.changed }
      }
      case "motion": {
        const seen = this.seen(place.eye)
        this.views.get(place.eye)!.keep()
        return { resource: () => seen.parts[0]!.target!.motion!, changed: () => seen.changed }
      }
      case "behind":
        // The eye is not there yet when the first of its things asks, and whatever changes this paints the thing anyway.
        return { resource: () => this.seen(place.eye).parts[0]!.target!.depth!, changed: () => 0 }
      case "source": {
        const stage = this.stages.get(place.source)!
        return { resource: () => stage.view, changed: () => stage.changed }
      }
      case "before": {
        // Whoever reads it is painted in every picture.
        const painted = () => cast<Painted>(this.stages.get(place.source))
        return { resource: () => painted().before, changed: () => 0 }
      }
      case "sampler": {
        const sampler = this.card.store.sampler(place.how)
        return { resource: () => sampler, changed: () => 0 }
      }
      default: {
        const never: never = place
        throw new TypeError(`Unknown place ${JSON.stringify(never)}`)
      }
    }
  }

  private seen(eye: EyeNode) {
    const seen = this.stages.get(eye)
    if (!(seen instanceof Seen)) throw new TypeError(`The eye ${JSON.stringify(eye.name)} is not painted`)
    return seen
  }

  /** The image that goes onto the canvas, and the picture in which it was last painted. */
  get shown(): Pick<Stage, "view" | "size" | "changed"> { return this.stages.get(this.plan.show)! }
  /** Whether that shows as squares when it is painted larger. */
  get hard() { return this.plan.show.kind === "eye" && this.plan.show.options.edges === "hard" }

  /** Take what the page gives and find out what has to be painted. */
  prepare(data: Values, screen: Size) {
    const now = ++this.now, { given } = this.plan
    this.numbers.take(data, now)
    for (const [list, rows] of this.rows) rows.give(cast(present(data, list.name)), now)
    for (const cells of this.cells.values()) cells.update(now)
    for (const [{ name }, table] of this.tables) table.give(cast(present(data, name)), now)
    for (const [image, poster] of this.posters) poster.show(cast<Pixels>(present(data, given.names.get(image)!)), now)
    for (const [eye, view] of this.views) view.look(cast<Look | null>(present(data, eye.name)), sizeOf(eye.options.size, screen), now)
    for (const maker of this.makers) maker.prepare(now)
    for (const [{ shape }, copies] of this.copies) {
      copies.update(shape.from === "code" ? shape.data : shape.from === "given" ? cast<MeshData | null>(present(data, shape.name)) : null, now)
    }
    for (const stage of this.stages.values()) stage.prepare(now, screen)
  }
  /** Rows that the card has to make first, each after what it reads. */
  get makes() { return this.makers.filter(maker => maker.works) }
  /** Things of which it then has to find out what an eye sees. */
  get culls() { return Array.from(this.stages.values()).flatMap(stage => stage.culls) }
  paint() { for (const stage of this.stages.values()) stage.paint() }

  /** After each picture. Room that has not been needed for long is given back. */
  rest() {
    const { rows, made, cells, tables, copies, stages } = this
    for (const held of [rows, made, cells, tables, copies, stages]) for (const one of held.values()) one.rest?.()
  }
  destroy() {
    const { stages, rows, made, tables, posters, views, copies } = this
    for (const held of [stages, rows, made, tables, posters, views, copies]) for (const one of held.values()) one.destroy()
    for (const { room } of this.cells.values()) room.destroy()
    this.numbers.destroy()
  }
}
