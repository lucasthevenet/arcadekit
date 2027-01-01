/**
 * The part of a game that a room tells this machine of, as commits that a page reads like any other.
 *
 * Each `make` of the game runs here too, so a node offers here what it offers on the server. What `make` draws at random or
 * reads from the clock of the match is not the same here, so what others have to know of that is in a state.
 *
 * There are two trees. One has what the room told, and no rule runs in it. The other one is ahead of it by the time that a
 * packet takes there and back. The rules run there on what this machine knows, with what its players do. When the room
 * tells of a tick and this machine was right about it, nothing has to be done. Otherwise that tree goes back to what the
 * room said and runs the ticks after it again.
 */
import * as Schema from "effect/Schema"
import { neutral } from "../input/frame.js"
import { freeze } from "../internal/data.js"
import { Refused } from "../internal/errors.js"
import { type Geometry, geometryIn, lackingIn, read as readGeometry } from "../internal/geometry.js"
import { jsonOf } from "../internal/json.js"
import { equal, type Place, Reader } from "../internal/kernel/bytes.js"
import { type Placed, Players } from "../internal/kernel/players.js"
import { maxMade } from "../internal/kernel/wire.js"
import type { Program } from "../internal/kernel/program.js"
import type { Fact } from "../internal/kernel/records.js"
import type { Correction, Progress } from "../internal/kernel/timeline.js"
import { unseen } from "../internal/node/known.js"
import { type Area, areaOf } from "../internal/node/missing.js"
import { piecesOf } from "../internal/node/pieces.js"
import { later } from "../internal/node/time.js"
import {
  bornOf, type Countdown, type Echo, type Image, least, type Live, type Owner, pathOf, touch, type Tree, View
} from "../internal/node/tree.js"
import { Downs } from "./downs.js"
import { foreseen, type Guess, right, type Steers } from "./guess.js"
import type { Frames } from "./pacing.js"
import { Taking } from "./parts.js"
import { type Count, Has, keepOf, nodesOf, paceOf, Tells } from "./units.js"

interface Unit {
  /** The node that joined a group, or the root. It is another object once the node was made again. */
  top: Live
  nodes: readonly Live[]
  timers: readonly { readonly node: number; readonly cell: number }[]
  /** What each cell of each node holds, as the room wrote it. */
  readonly json: unknown[][]
}

/** How far apart the numbers of two nodes are that joined one after the other, for those that turn out to be between them. */
const space = 2 ** 20

const readPlayers = Schema.decodeUnknownSync(Players)
const readSteers = Schema.decodeUnknownSync(Schema.Array(Schema.Finite))
const readArea = Schema.decodeUnknownSync(Schema.Array(Schema.Finite))
const readOwner = Schema.decodeUnknownSync(Schema.UndefinedOr(Schema.Tuple([Schema.String, Schema.Int])))

const damaged = (what: string) => new TypeError(`This packet is damaged: ${what}`)
const absent = "it is about a node that is not here"
const otherwise = (node: Live) => new Refused({
  reason: "version", detail: `${pathOf(node)} is made in another way here than in its room. ` +
    "What a `make` adds and declares can depend on its props, and not on a random number or the time"
})

/** A whole number and a yes or no that were written as one number. */
const half = (both: number): readonly [number, boolean] => [Math.floor(both / 2), both % 2 === 1]

const decoded = ({ kind }: Live, props: unknown) => kind.props ? jsonOf(kind.props).decode(props) : freeze(props)
const encoded = ({ kind, props }: Live) => kind.props ? jsonOf(kind.props).encode(props) : props

const timersOf = (nodes: readonly Live[]) => nodes.flatMap(({ timers }, node) => timers.map(({ cell }) => ({ node, cell })))
const unitOf = (top: Live): Unit => {
  const nodes = nodesOf(top)
  return { top, nodes, timers: timersOf(nodes), json: nodes.map(() => []) }
}

/** The game as those see it who look at one thing together. */
export class Eye {
  private tree: Tree | undefined
  private readonly units = new Map<number, Unit>()
  /** The numbers from here on are above those of all nodes. */
  private end = 0
  /** The newest tick that the room told of. */
  sure!: View<unknown>
  /** The ticks after it, as this machine thinks they go. */
  private guesses: readonly Guess[] = []
  /** Where the next guess goes on from. It has the same tick as `sure` when there is no guess, and what only a solver knows. */
  private from: View<unknown> | undefined
  /** Whether all nodes that came since the last correction were guessed too, so that the solver knows them. */
  private known = true
  /** What this machine guessed of the tick that the room told last, and whether its solver knew all bodies then. */
  private guessed: Image | undefined
  private solved = false
  private steers: Steers = new Map()
  /** Where the room has something that this machine lacks. */
  private missing: readonly Area[] = []
  /** The newest guess of before the last correction, and the one that took its place. */
  private corrected: Corrected | undefined
  /** What they heard since somebody asked last. */
  private echoes: Echo[] = []
  private facts: Fact[] = []

  /** The number that each node has on this link, by its id here. */
  private readonly numbers = new Map<number, number>()

  constructor(readonly ids: readonly string[], private readonly program: Program, private readonly count: Count) {}

  numberOf(id: number) { return this.numbers.get(id) }

  /** Forget what nodes said before this tick. */
  forget(tick: number) {
    this.echoes = this.echoes.filter(echo => echo.tick >= tick)
  }

  /** The newest tick, whether it was told or guessed. */
  get view() { return this.guesses.at(-1)?.view ?? this.sure }

  /** What there is to see, and what was said and corrected since the last call. */
  sees(): Sees {
    const { view, sure, echoes, facts, corrected } = this
    this.echoes = []
    this.facts = []
    this.corrected = undefined
    return { view, sure, echoes, facts, guessed: this.guesses.flatMap(guess => guess.view.echoes), ...(corrected && { corrected }) }
  }

  /** Go on from what the room told last, up to a tick for which there are frames. It says whether this machine was wrong. */
  correct(head: number, frames: (tick: number) => Frames): boolean {
    const { sure, guesses } = this, { tick } = sure.image
    if (this.ids.length === 0) return false
    const at = guesses.findIndex(({ view }) => view.image.tick === tick), guess = guesses[at], later = guesses.slice(at + 1)
    if (guess && this.known && right(sure, guess.view) && later.every(({ steers, missing }) => steers === this.steers && missing === this.missing)) {
      this.guesses = later
      this.from = guess.view
      return false
    }
    const was = this.newest()
    this.guesses = []
    this.from = undefined
    this.guessed = guess?.view.image
    this.solved = this.known
    this.known = true
    for (let next = tick + 1; next <= head; next++) this.run(frames(next))
    const now = this.newest()
    if (was && now && was.next.image.tick === now.next.image.tick) this.corrected = { was, now, depth: head - tick }
    return guess !== undefined
  }
  private ahead: Tree | undefined
  private readonly downs = new Downs()
  private newest() {
    const [last = this.from, next] = this.guesses.slice(-2).map(({ view }) => view)
    return next && last ? { last, next } : undefined
  }

  /** Run the next tick on what this machine knows. */
  run(frames: Frames) {
    if (this.ids.length === 0) return
    const { ids, sure, steers, missing } = this, { players } = sure.image
    this.ahead ??= sure.tree.second(sure.image, true, true)
    this.ahead.missing = missing
    const from = this.guesses.at(-1)?.view ?? (this.from ??= this.ahead.proceed(sure.image, this.guessed, this.solved))
    const own = ids.map(id => [id, frames.get(id) ?? neutral] as const)
    const others = players.flatMap(({ id, slot }) => {
      const now = steers.get(slot)
      return now ? [[id, this.program.steering(now)] as const] : []
    })
    const view = this.program.ahead(from, {
      players, frames: Object.fromEntries([...others, ...own]), works: player => ids.includes(player), downs: this.downs
    })
    this.downs.forget(view.image.tick)
    this.guesses = [...this.guesses, { view, steers, missing }]
  }

  private unit(alias: number): Unit {
    const unit = this.units.get(alias)
    if (!unit) throw damaged(absent)
    // A node that was made again has made again what is below it as well.
    const top = this.tree!.byId.get(unit.top.id)
    if (top && top !== unit.top) {
      unit.top = top
      unit.nodes = nodesOf(top)
      unit.timers = timersOf(unit.nodes)
    }
    return unit
  }

  read(from: Reader, tick: number) {
    this.before = this.tree?.tick ?? tick
    this.pass(tick)
    const gone = new Map<number, Unit>()
    const at = ([alias, node]: Place): Live => {
      const found = (gone.get(alias) ?? this.unit(alias)).nodes[node]
      if (!found) throw damaged(absent)
      return found
    }
    from.id = place => at(place).id

    const tells = from.byte()
    const players = tells & Tells.players ? freeze(readPlayers(from.value())) : this.tree?.players ?? []
    if (tells & Tells.steers) {
      const steers = new Map(this.steers)
      from.many(() => { steers.delete(from.whole()) })
      from.many(() => {
        const slot = from.whole()
        steers.set(slot, readSteers(from.value(steers.get(slot))))
      })
      this.steers = steers
    }
    if (tells & Tells.gone) {
      const { tree } = this
      if (!tree) throw damaged(absent)
      for (const alias of from.many(() => from.whole())) {
        const unit = this.unit(alias)
        gone.set(alias, unit)
        this.units.delete(alias)
        for (const { id } of unit.nodes) this.numbers.delete(id)
      }
      for (const { top } of gone.values()) if (tree.byId.get(top.id) === top) tree.leave(top)
    }
    if (tells & Tells.fresh) this.introduce(from, at, tick)
    const { tree } = this
    if (!tree) throw damaged("it has no game")
    tree.players = players
    if (tells & Tells.changes) from.many(() => this.change(from, tree))
    if (tells & Tells.said) from.many(() => {
      const [ago, signal] = half(from.whole())
      if (signal) {
        const node = at(from.spot()), which = from.whole()
        this.echoes.push({ tick: tick - ago, by: node.id, born: bornOf(node), at: which, value: freeze(from.value()) })
        return
      }
      const tag = from.text(), declared = this.program.compiled.emits.get(tag)
      if (!declared) throw damaged(`the game has no message ${tag}`)
      this.facts.push({ tag, message: freeze(jsonOf(declared, "ignore").decode(from.value())) as Fact["message"] })
    })
    if (tells & Tells.areas) {
      const over = new Set(from.many(() => from.whole()))
      tree.missing = this.missing = [...this.missing.filter((_, i) => !over.has(i)), ...from.many(() => {
        const area = areaOf(readArea(from.value()))
        if (!area) throw damaged("an area is no box")
        return area
      })]
    }
    this.sure = tree.at = new View<unknown>(tree, tree.save())
  }

  /** The pieces of values, such as tiles of land, that this machine made in the ticks that the room has not told of. */
  made(): readonly Geometry[] {
    const { ahead, guesses, sure } = this
    return !ahead || guesses.length === 0 ? [] : piecesOf(ahead).flatMap(({ node: { id, cells }, cell, pieces: { differing, geometry } }) => {
      const now = cells[cell], was = sure.tree.byId.get(id)?.cells[cell]
      return was === undefined || was === now ? [] : differing(now, was).map(piece => geometry(now, piece))
    })
  }

  /** All geometry in what the room told, which is what it takes to be here. */
  geometry(): readonly Geometry[] {
    return [...this.units.values()].flatMap(({ top, json }) => geometryIn([top.props, json]))
  }

  /** Go on to a tick. Timers count down by themselves, as fast as they went in the last commit. */
  private pass(tick: number) {
    const { tree } = this
    if (!tree) return
    const passed = tick - tree.tick
    const running = [...this.units.keys()].flatMap(alias => {
      const { nodes, timers, json } = this.unit(alias)
      return timers.map(({ node, cell }) => ({ node: nodes[node]!, cell, json: json[node]!, pace: paceOf(nodes[node]!, cell) }))
    })
    tree.turn(tick, tree.players)
    for (const { node, cell, json, pace } of running) {
      const was = json[cell], now = was === unseen ? was : later(was as Countdown, pace, passed)
      if (now !== was) this.put(node, cell, json[cell] = now)
    }
  }

  private put(node: Live, cell: number, json: unknown) {
    const codec = node.codecs[cell]
    touch(node)
    node.cells[cell] = json === unseen ? unseen : codec ? codec.decode(json, this.tree!.services) : freeze(json)
  }

  private change(from: Reader, tree: Tree) {
    const alias = from.whole()
    if (from.byte()) {
      const { top } = this.unit(alias)
      if (!top.parent) throw damaged("the game itself does not change its props")
      tree.renew(top, decoded(top, from.value()))
    }
    const { nodes, json } = this.unit(alias)
    from.many(() => {
      const [node, ended] = half(from.whole()), live = nodes[node], held = json[node]
      if (!live || !held) throw damaged(absent)
      from.many(() => {
        const cell = from.whole()
        if (cell >= held.length) throw damaged("it is about a state that is not here")
        this.put(live, cell, held[cell] = from.value(held[cell]))
      })
      if (ended && !live.freed) tree.leave(live)
    })
  }

  /** Make the nodes that are new to this machine, each after those that joined before it, and then give them what they hold. */
  private introduce(from: Reader, at: (place: Place) => Live, tick: number) {
    const fresh: Unit[] = [], groups = new Set<Live>()
    from.many(() => {
      const alias = from.whole()
      if (this.units.has(alias)) throw damaged("it names two nodes alike")
      let top: Live
      if (!this.tree) {
        this.tree = this.program.part(from.value(), tick)
        top = this.tree.root
        this.end = this.tree.next
      } else {
        const group = at(from.spot()), made = from.whole(), type = group.kind.of?.key ?? from.text(), owner = readOwner(from.value()), json = from.value()
        if (!group.join) throw damaged("a node joins one that is no group")
        const whose = owner && Object.freeze({ id: owner[0], slot: owner[1] })
        const props = group.kind.of?.props ? jsonOf(group.kind.of.props).decode(json) : freeze(json)
        top = this.adopt(group, made, json, whose) ?? this.enter(group, type, props, whose)
        groups.add(group)
      }
      const unit = unitOf(top)
      this.units.set(alias, unit)
      fresh.push(unit)
      for (const { id } of unit.nodes) this.numbers.set(id, this.count.nodes++)
    })
    const tree = this.tree!, known = new Set(Array.from(this.units.values(), ({ top }) => top.id))
    for (const { nodes } of fresh) for (const { made = [] } of nodes) {
      // What a `make` adds is here at once. The room says which of them are still there and may be known.
      for (const id of made) {
        const node = tree.byId.get(id)
        if (node && !known.has(id)) tree.leave(node)
      }
    }
    this.arrange(from, at, fresh)
    for (const group of groups) group.children = group.children.toSorted((a, b) => a.seq - b.seq)
    for (const { top, nodes, json } of fresh) {
      const ended = from.many(node => {
        const live = nodes[node], [cells, ended] = half(from.whole())
        if (live?.cells.length !== cells) throw otherwise(top)
        for (let cell = 0; cell < cells; cell++) this.put(live, cell, json[node]![cell] = from.value())
        return ended
      })
      if (ended.length !== nodes.length) throw otherwise(top)
      nodes.forEach((node, i) => { if (ended[i] && !node.freed) tree.leave(node) })
    }
  }

  /** A member that the `make` around its group has added here already, when it is the one that the room means. */
  private adopt(group: Live, made: number, json: unknown, owner: Owner | undefined): Live | undefined {
    const tree = this.tree!, id = group.made?.[made - 1], node = id === undefined ? undefined : tree.byId.get(id)
    if (!node) return undefined
    if (node.owner?.id === owner?.id && equal(encoded(node), json)) return node
    tree.leave(node)
    return undefined
  }

  private enter(group: Live, type: string, props: unknown, owner: Owner | undefined): Live {
    const tree = this.tree!, guess = this.guesses.find(({ view }) => view.image.tick === tree.tick)
    // A node that this machine saw coming is the same one, so what follows it on the page stays.
    const expected = guess && foreseen(guess.view.image, group.id, { type, props, owner }, ({ id, born }) =>
      born!.tick > this.before && !tree.byId.has(id) && !this.numbers.has(id))
    if (!expected) this.known = false
    const node = tree.enter(group, type, props, owner, this.end, expected)
    this.end = tree.next
    return node
  }
  /** The tick of the packet before the one that is read. */
  private before = 0

  /** Give the new nodes numbers that say when they joined, between those that this machine knew before. */
  private arrange(from: Reader, at: (place: Place) => Live, fresh: readonly Unit[]) {
    const give = (node: Live, seq: number) => {
      node.seq = seq
      if (!node.freed) touch(node)
    }
    const taken = fresh.map(() => 0), isNew = new Set(fresh), last: Live[] = [], before = new Map<Live, Live[]>()
    from.many(() => {
      const which = from.whole(), count = from.whole(), next = from.byte() ? at(from.spot()) : undefined
      const nodes = fresh[which]?.nodes.slice(taken[which], taken[which]! + count) ?? []
      if (nodes.length !== count) throw damaged(absent)
      taken[which]! += count
      const row = next ? before.get(next) ?? [] : last
      if (next) before.set(next, row)
      row.push(...nodes)
    })
    if (before.size === 0) {
      for (const node of last.length > 0 ? last : fresh.flatMap(({ nodes }) => nodes)) give(node, this.end += space)
      return
    }
    const known = [...this.units.keys()].map(alias => this.unit(alias)).filter(unit => !isNew.has(unit))
      .flatMap(({ nodes }) => nodes).sort((a, b) => a.seq - b.seq)
    let low = 0, room = true
    for (const node of known) {
      const row = before.get(node) ?? [], step = Math.floor((node.seq - low) / (row.length + 1))
      if (step === 0) room = false
      row.forEach((one, i) => { give(one, low + step * (i + 1)) })
      low = node.seq
    }
    for (const node of last) give(node, this.end += space)
    if (room) return
    // There is no number left between two of them, so all get others.
    const all = [...known.flatMap(node => [...before.get(node) ?? [], node]), ...last]
    all.forEach((node, i) => { give(node, (i + 1) * space) })
    this.end = all.length * space
  }
}

/** What this machine got does not fit what the room took it to have. */
const refused = (cause: unknown) => new Refused({ reason: "geometry", detail: cause instanceof Error ? cause.message : String(cause) })

/** What those see who look at one thing together, and what they heard since the beat before. */
export interface Sees {
  /** The newest tick, as this machine thinks it is. */
  readonly view: View<unknown>
  /** The newest tick that the room told of. */
  readonly sure: View<unknown>
  readonly echoes: readonly Echo[]
  /** What was said in the ticks after that, if this machine is right. */
  readonly guessed: readonly Echo[]
  readonly facts: readonly Fact[]
  readonly corrected?: Corrected
}
/** The newest tick as it was guessed before the page was corrected, and as it is after that, each with the one before it. */
export interface Corrected {
  readonly was: Newest
  readonly now: Newest
  /** How many ticks were run again. */
  readonly depth: number
}
interface Newest {
  readonly last: View<unknown>
  readonly next: View<unknown>
}

/** What a machine shows in one beat. */
export interface Beat {
  /** The newest tick, which this machine may only guess. */
  readonly tick: number
  /** The newest one that the room told of. */
  readonly sure: number
  readonly players: readonly Placed[]
  readonly all: readonly Sees[]
  /** What one player of this machine sees, or without one what all of them may see together. */
  readonly of: (player: string | undefined) => Sees | undefined
}

/** Everything that a room tells this machine. */
export class Showing {
  private readonly names: string[] = []
  /** The geometry that this machine has for this link, and the parts of it that are on their way. */
  private geometry: Map<string, Geometry>
  private readonly taking = new Taking()
  /** The tiles that it made itself, each with the last tick for which the room takes it that they are here. */
  private readonly made = new Map<string, { readonly geometry: Geometry; readonly until: number }>()
  /** How many bytes of geometry have come, how many had when nothing was on its way, and how many there will be. */
  private got = 0
  private since = 0
  private of = 0
  private eyes: readonly Eye[] = []
  private readonly count: Count = { nodes: 0 }
  /** What the players here did in the ticks that the room has not told of. */
  private readonly inputs = new Map<number, Frames>()
  /** The newest tick that the room told of, and the newest one that this machine ran. */
  tick = 0
  head = 0
  /** How far this machine may run ahead, and the newest tick for which the room had frames of it. */
  window = 0
  heard = 0
  /** How many ticks there are between two packets at most, when the link takes them. */
  apart = 1
  constructor(private readonly program: Program, private readonly dt: number, had: Iterable<Geometry> = []) {
    this.geometry = new Map(Array.from(had, one => [one.name, one]))
  }

  /** The geometry that this machine has now, for when it comes back. */
  get holds(): Iterable<Geometry> { return this.geometry.values() }
  /** The names of the tiles that this machine has made since it was asked last. They go out with the input of the newest tick. */
  guessed(): readonly string[] {
    const names: string[] = [], until = this.head + keepOf(this.dt)
    for (const geometry of this.eyes.flatMap(eye => eye.made())) {
      const { name } = geometry
      if (names.length === maxMade || this.geometry.has(name) || this.made.has(name)) continue
      this.made.set(name, { geometry, until })
      names.push(name)
    }
    return names
  }
  /** Geometry that the room takes to be here. What it names once stays, wherever it came from. */
  private find(name: string) {
    const found = this.geometry.get(name) ?? this.made.get(name)?.geometry
    if (found) this.geometry.set(name, found)
    return found
  }
  /** How much has come of the geometry that is on its way. */
  get loading() {
    const { got, of, since } = this
    return got < of ? { got: got - since, of: of - since } : undefined
  }

  /** What the room calls a node of this machine. Nothing, when it is no node that the room has told of. */
  named(id: number): number | undefined {
    for (const eye of this.eyes) {
      const number = eye.numberOf(id)
      if (number !== undefined) return least + number
    }
    return undefined
  }

  /** What there is to show now, and what was said since the last call. */
  beat(): Beat {
    const { eyes, tick, head } = this, all = eyes.map(eye => eye.sees())
    return {
      tick: all.some(({ view, sure }) => view !== sure) ? head : tick, sure: tick, all, players: eyes[0]?.sure.image.players ?? [],
      // The room tells of each player first, and then of all together. Those are the same where there is only one.
      of: player => player === undefined ? all.at(-1) : all[eyes.findIndex(({ ids }) => ids.length === 1 && ids[0] === player)]
    }
  }
  /** What these players see, who look at one thing together. Nothing, while the room has not told of it. */
  eye(ids: readonly string[]): Eye | undefined {
    return this.eyes.find(eye => eye.ids.length === ids.length && eye.ids.every((id, i) => id === ids[i]))
  }
  /** Whether the room has told of anything yet. */
  get any() { return this.eyes.length > 0 }

  /** Forget what nodes said longer ago than so many ticks. Nobody looked at the page then. */
  forget(ticks: number) {
    for (const eye of this.eyes) eye.forget(this.tick - ticks)
  }

  /** Run the next tick, with what the players here do in it. */
  run(frames: Frames) {
    this.inputs.set(++this.head, frames)
    for (const eye of this.eyes) eye.run(frames)
  }
  /** Go on from what the room told last. It is done once for all packets that came together. */
  correct() {
    this.head = Math.max(this.head, this.tick)
    for (const tick of this.inputs.keys()) if (tick <= this.tick) this.inputs.delete(tick)
    const wrong = this.eyes.map(eye => eye.correct(this.head, tick => this.inputs.get(tick) ?? new Map())).some(one => one)
    if (!wrong) return
    this.mispredicted++
    const depth = this.head - this.tick
    if (depth > 0) {
      this.rollbacks++
      this.corrected = { tick: this.tick + 1, depth }
    }
  }
  private mispredicted = 0
  private rollbacks = 0
  private corrected: Correction | undefined
  /** How well this machine runs ahead. */
  progress(): Progress {
    const { tick, head, rollbacks, mispredicted, corrected } = this
    return { confirmed: tick, predicted: Math.max(head, tick), rollbacks, mispredicted, corrected, missing: [] }
  }

  /** Take some of the geometry that goes ahead of the next packet. It answers with how many bytes have come in all. */
  take(packet: Uint8Array): number {
    try {
      const { got, of, whole } = this.taking.take(packet)
      for (const { name, bytes } of whole) this.geometry.set(name, readGeometry(name, bytes))
      if (got === of) this.since = got
      this.of = of
      return this.got = got
    } catch (cause) {
      throw refused(cause)
    }
  }

  read(packet: Uint8Array) {
    try {
      this.hear(packet)
    } catch (cause) {
      throw lackingIn(cause) ? refused(cause) : cause
    }
  }
  private hear(packet: Uint8Array) {
    const from = new Reader(packet, this.names, name => this.find(name)), has = from.byte(), tick = from.whole()
    if (tick < this.tick) throw damaged("it is older than the last one")
    if (has & Has.first) {
      const theirs = from.double()
      if (Math.abs(theirs - this.dt) > 1e-9) {
        throw new Refused({ reason: "version", detail: `Expected ${this.dt} seconds a tick, not ${theirs}` })
      }
      this.window = from.whole()
      this.apart = from.whole()
    }
    this.heard = Math.max(0, tick + this.window - from.whole())
    if (has & Has.eyes) {
      this.eyes = from.many(() => from.many(() => from.text())).map(ids => this.eye(ids) ?? new Eye(ids, this.program, this.count))
    }
    for (const eye of this.eyes) eye.read(from, tick)
    from.end()
    this.tick = tick
    for (const [name, { until }] of this.made) if (until < tick) this.made.delete(name)
    if (!(has & Has.forget)) return
    this.taking.forget()
    this.geometry = new Map(this.eyes.flatMap(eye => eye.geometry()).map(one => [one.name, one]))
  }
}
