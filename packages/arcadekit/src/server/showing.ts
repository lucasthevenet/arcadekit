/**
 * The part of a game that a room tells this machine of, as commits that a page reads like any other.
 *
 * Each `make` of the game runs here too, so a node offers here what it offers on the server. No handler, timer or process
 * runs. What `make` draws at random or reads from the clock of the match is not the same here, so what others have to
 * know of that is in a state.
 */
import * as Schema from "effect/Schema"
import { freeze } from "../internal/data.js"
import { Refused } from "../internal/errors.js"
import { jsonOf } from "../internal/json.js"
import { equal, type Place, Reader } from "../internal/kernel/bytes.js"
import { type Placed, Players } from "../internal/kernel/players.js"
import type { Program } from "../internal/kernel/program.js"
import type { Fact } from "../internal/kernel/records.js"
import { unseen } from "../internal/node/known.js"
import { later } from "../internal/node/time.js"
import {
  bornOf, type Countdown, type Echo, type Live, type Owner, pathOf, touch, type Tree, View
} from "../internal/node/tree.js"
import { Has, nodesOf, paceOf, Tells } from "./units.js"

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
  view!: View<unknown>
  /** What they heard since somebody asked last. */
  private echoes: Echo[] = []
  private facts: Fact[] = []

  constructor(readonly ids: readonly string[], private readonly program: Program) {}

  /** What was said since the last call. */
  heard() {
    const { echoes, facts } = this
    this.echoes = []
    this.facts = []
    return { echoes, facts }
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
    if (tells & Tells.gone) {
      const { tree } = this
      if (!tree) throw damaged(absent)
      for (const alias of from.many(() => from.whole())) {
        gone.set(alias, this.unit(alias))
        this.units.delete(alias)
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
        this.echoes.push({ tick: tick - ago, node: node.seq, born: bornOf(node), at: which, value: freeze(from.value()), by: node.id })
        return
      }
      const tag = from.text(), declared = this.program.compiled.emits.get(tag)
      if (!declared) throw damaged(`the game has no message ${tag}`)
      this.facts.push({ tag, message: freeze(jsonOf(declared, "ignore").decode(from.value())) as Fact["message"] })
    })
    this.view = tree.at = new View<unknown>(tree, tree.save())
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
        const group = at(from.spot()), made = from.whole(), before = from.whole(), owner = readOwner(from.value()), json = from.value()
        if (!group.join) throw damaged("a node joins one that is no group")
        const whose = owner && Object.freeze({ id: owner[0], slot: owner[1] })
        top = this.adopt(group, made, json, whose) ?? this.enter(group, decoded({ kind: group.kind.of! } as Live, json), whose, before)
        groups.add(group)
      }
      const unit = unitOf(top)
      this.units.set(alias, unit)
      fresh.push(unit)
    })
    const tree = this.tree!, known = new Set(Array.from(this.units.values(), ({ top }) => top.id))
    for (const { nodes } of fresh) for (const { made = [] } of nodes) {
      // What a `make` adds is here at once. The room says which of them are still there and may be known.
      for (const id of made) {
        const node = tree.byId.get(id)
        if (node && !known.has(id)) tree.leave(node)
      }
    }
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

  /** Make a node that joined right before another one, or after all of them. */
  private enter(group: Live, props: unknown, owner: Owner | undefined, before: number): Live {
    const tree = this.tree!
    if (before === 0) {
      const node = tree.enter(group, props, owner, this.end + space)
      this.end = tree.next
      return node
    }
    const next = this.unit(before - 1).top
    const below = () => Math.max(...Array.from(tree.byId.values(), ({ seq }) => seq < next.seq ? seq : 0))
    if (next.seq - below() < 4) this.spread()
    const low = below(), node = tree.enter(group, props, owner, Math.floor((low + next.seq) / 2))
    if (tree.next > next.seq) this.spread()
    return node
  }

  /** Give the nodes other numbers in the same order, with room between them. */
  private spread() {
    const units = [...this.units.keys()].map(alias => this.unit(alias)).sort((a, b) => a.top.seq - b.top.seq)
    units.forEach(({ top: { seq }, nodes }, i) => {
      for (const node of nodes) {
        node.seq += 1 + i * space - seq
        if (!node.freed) touch(node)
      }
    })
    this.end = units.length * space
  }
}

/** What those see who look at one thing together, and what they heard since the beat before. */
export interface Sees {
  readonly view: View<unknown>
  readonly echoes: readonly Echo[]
  readonly facts: readonly Fact[]
}

/** What a machine shows in one beat. */
export interface Beat {
  readonly tick: number
  readonly players: readonly Placed[]
  readonly all: readonly Sees[]
  /** What one player of this machine sees, or without one what all of them may see together. */
  readonly of: (player: string | undefined) => Sees | undefined
}

/** Everything that a room tells this machine. */
export class Showing {
  private readonly names: string[] = []
  private eyes: readonly Eye[] = []
  tick = 0
  constructor(private readonly program: Program, private readonly dt: number) {}

  /** What there is to show now, and what was said since the last call. */
  beat(): Beat {
    const { eyes, tick } = this, all = eyes.map(eye => ({ view: eye.view, ...eye.heard() }))
    return {
      tick, all, players: eyes[0]?.view.image.players ?? [],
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

  read(packet: Uint8Array) {
    const from = new Reader(packet, this.names), tick = from.whole(), has = from.byte()
    if (tick < this.tick) throw damaged("it is older than the last one")
    if (has & Has.first) {
      const theirs = from.double()
      if (Math.abs(theirs - this.dt) > 1e-9) {
        throw new Refused({ reason: "version", detail: `Expected ${this.dt} seconds a tick, not ${theirs}` })
      }
    }
    if (has & Has.eyes) {
      this.eyes = from.many(() => from.many(() => from.text())).map(ids => this.eye(ids) ?? new Eye(ids, this.program))
    }
    for (const eye of this.eyes) eye.read(from, tick)
    from.end()
    this.tick = tick
  }
}
