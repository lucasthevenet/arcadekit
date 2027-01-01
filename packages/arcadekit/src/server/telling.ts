/**
 * What a room tells one machine of a game with `authority: "server"`: what its players know now, as what changed since they
 * were told last. It holds no more than that.
 *
 * - No number that a node has on this machine. A node is named by the unit it belongs to, and a unit by a small number
 *   that is only good on this link.
 * - No reason why a node came or went. One that is out of sight goes in the same way as one that ended, and when it is
 *   back it is another one.
 * - Nothing that says how the match draws its random numbers, how many nodes there are, or since when one of them is. What
 *   a rule itself puts into a state is told as it is.
 *
 * A value is told at once, and of geometry no more than the name. The numbers go out beside that, and until they are there
 * the other end knows by the name that it lacks them, and has the value from before. A new node has no such value, and its
 * `make` may read what is in its props. So one that names a mesh in its props or in a state is told of later, with all in it.
 * In place of it the other end is told of what class it is and where its bodies are. A land comes at once, in the form that
 * its `make` gives it, because the areas say which tiles are late.
 */
import { NodeFailed } from "../internal/errors.js"
import { anyMesh, eachIn, type Geometry, geometryIn, type Named, namedIn } from "../internal/geometry.js"
import { jsonOf } from "../internal/json.js"
import { equal, type Place, Writer } from "../internal/kernel/bytes.js"
import type { Compiled } from "../internal/kernel/game.js"
import type { Placed } from "../internal/kernel/players.js"
import type { Fact, State } from "../internal/kernel/records.js"
import { unseen } from "../internal/node/known.js"
import { areaAround, numbersOf, ofClass } from "../internal/node/missing.js"
import { isFlat, isRef, refsIn, Sight } from "../internal/node/part.js"
import { piecesIn, piecesOf } from "../internal/node/pieces.js"
import { stood } from "../internal/node/place.js"
import { later } from "../internal/node/time.js"
import { actor, type Codec, type Countdown, type Echo, held, least, type Live, type Saved, seqOf, type Tree, type View } from "../internal/node/tree.js"
import type { Vec3 } from "../math/Vec3.js"
import { space } from "../Node3D.js"
import { bodyOf, radiusOf } from "../physics/internal/missing.js"
import { awayFrom, awayFromBox, eyesOf, reachOf } from "./dues.js"
import { Sending } from "./parts.js"
import { type Count, countdown, Has, keepOf, nodesOf, paceOf, Tells, together } from "./units.js"

/** One confirmed tick, and the one before it. */
export interface Confirmed {
  readonly before: State
  readonly now: State
  readonly facts: readonly Fact[]
}

const written = new WeakMap<object, WeakMap<object, unknown>>()
/** A value as JSON. It never changes, so it is written once for all who may know it. */
function jsonIn(codec: Pick<Codec, "encode"> | undefined, value: unknown): unknown {
  if (!codec || value === unseen) return value
  if (typeof value !== "object" || value === null) return codec.encode(value)
  const known = written.get(codec) ?? new WeakMap<object, unknown>()
  written.set(codec, known)
  if (!known.has(value)) known.set(value, codec.encode(value))
  return known.get(value)
}

/** A cell of a unit, by the place of its node in that. */
interface Spot {
  readonly node: number
  readonly cell: number
}
/** The nodes of a unit of the room. */
interface Made {
  readonly lives: readonly Live[]
  /** Their timers. The other end counts them down by itself, so they are compared also while their nodes stay the same. */
  readonly timers: readonly Spot[]
  readonly stores: readonly Spot[]
}
const mades = new WeakMap<Live, Made>()
/** What a `make` adds is always the same, so each unit is looked through once. */
function madeOf(top: Live): Made {
  const known = mades.get(top)
  if (known) return known
  const lives = nodesOf(top), made = {
    lives, timers: lives.flatMap(({ timers }, node) => timers.map(({ cell }) => ({ node, cell }))),
    stores: lives.flatMap(({ codecs }, node) => codecs.flatMap((codec, cell) => codec?.store ? [{ node, cell }] : []))
  }
  mades.set(top, made)
  return made
}
const pacesOf = ({ lives, timers }: Made) => timers.map(({ node, cell }) => paceOf(lives[node]!, cell))

/** A store of a unit. Which nodes a player knows can change while the store stays the same. */
interface Store extends Spot {
  /** What the other end has. */
  json: unknown
}
const storeAt = ({ stores }: Unit, node: number, cell: number) => stores.find(one => one.node === node && one.cell === cell)

/** A unit as the other end knows it. */
interface Unit {
  readonly alias: number
  /** The number of its first node on this link. The others follow it. */
  number: number
  nodes: readonly Saved[]
  readonly timers: readonly Spot[]
  /** How fast each of its timers went when the other end was told of it last. */
  paces: readonly number[]
  readonly stores: readonly Store[]
  /** The tick that it was compared in last. */
  tick: number
}

interface Cell {
  readonly cell: number
  readonly was: unknown
  readonly now: unknown
}
type Nodes = ReadonlyMap<number, { readonly freed: boolean; readonly cells: readonly Cell[] }>
/** What became of a unit from one tick to another. */
interface Difference {
  readonly props: { readonly now: unknown } | undefined
  readonly nodes: Nodes
  /** The groups in it that may have other members now, by their place in the unit. */
  readonly groups: readonly number[]
  readonly paces: readonly number[]
  /** How it is written, or null when that is another way on each link. */
  bytes?: Uint8Array | null
}
/**
 * What became of the units until one commit. Many links are told of the same unit, so all of them share it. It goes with the
 * commit. If it belonged to the nodes, each would hold the one before it, and so the whole match.
 */
interface Became {
  readonly live: Live
  /** Its nodes in this commit. */
  readonly nodes: readonly Saved[]
  /** What became of it since an earlier one. */
  readonly since: { readonly then: Saved; readonly paces: readonly number[]; readonly ticks: number; readonly made: Difference }[]
}
type Differences = Map<Saved, Became>
const differences = new WeakMap<View<unknown>, Differences>()

const jsonAt = (live: Live, { cells }: Saved, cell: number): unknown => {
  try {
    return jsonIn(live.codecs[cell], cells[cell])
  } catch (cause) {
    throw new NodeFailed({ node: live.kind.key, cause })
  }
}
const propsOf = ({ kind }: Live, { props }: Saved) => jsonIn(kind.props && jsonOf(kind.props), props)

/** A value of a node that names meshes: in a cell, or in the props that the other end is told. */
interface Naming {
  readonly node: number
  readonly cell: number | undefined
  readonly value: Named<string | readonly string[]>
}
const none: readonly Naming[] = [], namings = new WeakMap<Saved, readonly Naming[]>(), named = new WeakMap<object, readonly Naming["value"][]>()
/** What names meshes in a node and all below it. A node that did not change is looked through once. */
function namingsIn(saved: Saved, tree: Tree): readonly Naming[] {
  const known = namings.get(saved)
  if (known) return known
  const live = tree.holding(saved.id)!, within = (value: unknown, cell?: number) => {
    if (typeof value !== "object" || value === null || value === unseen || isFlat(value)) return none
    const all = named.get(value) ?? [...namedIn(value)]
    named.set(value, all)
    return all.map((value): Naming => ({ node: saved.id, cell, value }))
  }
  const own = [
    ...live.parent && !live.born ? none : within(saved.props),
    ...saved.cells.flatMap((value, cell) => within(live.codecs[cell]?.store ? jsonAt(live, saved, cell) : value, cell))
  ]
  const all = saved.children.reduce((all, child) => {
    const below = namingsIn(child, tree)
    return below.length === 0 ? all : all.length === 0 ? below : [...all, ...below]
  }, own.length === 0 ? none : own)
  namings.set(saved, all)
  return all
}

/** Geometry that somebody may know of and that the other end lacks. */
interface Need {
  readonly geometry: Geometry
  readonly node: number
  /** The cell that names it. Without one it is in the props. */
  readonly cell: number | undefined
  /** Which piece of the value in that cell it is, if that comes in pieces. */
  readonly piece?: number
  /** How far it is from those who look. */
  readonly away: number
}
type Held = (name: string) => boolean

/** What was told last in place of a node, to those from whom some of its members are held back. Links that lack the same share how it is written. */
const without = new WeakMap<Saved, readonly Saved[]>(), keptWithout = 16
const same = (some: readonly unknown[], others: readonly unknown[]) => some.length === others.length && some.every((one, i) => one === others[i])

/** The unit of a node: the node that joined a group, or the root. */
function topOf(node: Live) {
  let top = node
  while (top.parent && !top.born) top = top.parent
  return top
}

/** What became of a unit in so many ticks. */
function differenceOf({ live: top, nodes: after, since }: Became, before: readonly Saved[], paces: readonly number[], ticks: number): Difference {
  const then = before[0]!, now = after[0]!
  for (const one of since) {
    if (one.then === then && one.ticks === ticks && (one.paces === paces || one.paces.every((pace, i) => pace === paces[i]))) return one.made
  }
  const all = madeOf(top), { lives, timers } = all
  const nodes = new Map<number, { readonly freed: boolean; readonly cells: Cell[] }>(), groups: number[] = []
  const cellsOf = (node: number) => {
    const found = nodes.get(node) ?? { freed: after[node]!.freed === true, cells: [] }
    nodes.set(node, found)
    return found.cells
  }
  // The root is made on the other end with the props that it has there.
  const props = then.props === now.props || !top.parent || equal(propsOf(top, then), propsOf(top, now)) ? undefined : { now: propsOf(top, now) }
  for (let node = 0; node < after.length; node++) {
    const saved = after[node]!, old = before[node]!, live = lives[node]!
    if (old === saved) continue
    if (live.join && old.children !== saved.children) groups.push(node)
    if (saved.freed && !old.freed) cellsOf(node)
    const { cells } = saved, had = old.cells
    for (let cell = 0; cell < cells.length; cell++) {
      if (cells[cell] === had[cell] || live.codecs[cell]?.store || live.timers.some(timer => timer.cell === cell)) continue
      const was = jsonAt(live, old, cell), now = jsonAt(live, saved, cell)
      if (!equal(was, now)) cellsOf(node).push({ cell, was, now })
    }
  }
  timers.forEach(({ node, cell }, i) => {
    const had = before[node]!.cells[cell], now = after[node]!.cells[cell], was = had === unseen ? had : later(had as Countdown, paces[i]!, ticks)
    if (!together(was, now)) cellsOf(node).push({ cell, was: countdown(was), now: countdown(now) })
  })
  const next = pacesOf(all)
  const made: Difference = { props, nodes, groups, paces: next.every((pace, i) => pace === paces[i]) ? paces : next }
  since.push({ then, paces, ticks, made })
  return made
}
/** Write what became of a unit, all but its name. */
function writeChanges(to: Writer, props: Difference["props"], nodes: Nodes) {
  to.byte(Number(props !== undefined))
  if (props) to.value(props.now)
  to.list([...nodes], ([node, { freed, cells }]) => {
    to.whole(node * 2 + Number(freed))
    to.list(cells, ({ cell, was, now }) => {
      to.whole(cell)
      to.change(was, now)
    })
  })
}

/** A unit that the other end hears of for the first time. */
interface Fresh {
  readonly unit: Unit
  readonly live: Live
  /** The group that it joined. The root has none. */
  readonly group: { readonly at: Place; readonly live: Live } | undefined
}

const slotsOf = new WeakMap<readonly Placed[], ReadonlyMap<string, number>>()
/** The slot of each player, by id. */
function slots(players: readonly Placed[]) {
  const known = slotsOf.get(players)
  if (known) return known
  const made = new Map(players.map(({ id, slot }) => [id, slot]))
  slotsOf.set(players, made)
  return made
}

/** What some players of a machine are told, who look at one thing together: each of its seats, and all of them at once. */
class Eye {
  private readonly sight: Sight
  private readonly units = new Map<number, Unit>()
  /** Where each node is that the other end knows, by its id here. */
  private readonly places = new Map<number, { readonly at: Place; readonly unit: Unit }>()
  /** The nodes that they may know, and that wait for the geometry of their unit. */
  private untold: ReadonlySet<number> = new Set()
  /** What those waited for when the other end was told last, and what it was told in their place. */
  private lacks: readonly Need[] = []
  private instead: ReadonlyMap<string, string | readonly number[]> = new Map()
  /** The nodes with a value in pieces of which the other end lacked some. */
  private patchy: ReadonlySet<number> = new Set()
  private looked: { readonly game: View<unknown>; readonly needs: readonly Need[] } | undefined
  /** Names that were given back. */
  private readonly free: number[] = []
  private unused = 0
  /** Which node it is that has a number on this link. */
  private readonly numbers = new Map<number, number>()
  /** The last one that joined of all that the other end was told of. */
  private newest = -1
  private root: Saved | undefined
  private players: readonly Placed[] | undefined
  /** How others steer, as the other end knows it. */
  private steers: ReadonlyMap<string, readonly number[]> = new Map()
  private tick = 0
  /** What they heard since the last packet. */
  said: { readonly tick: number; readonly echo?: Echo; readonly fact?: { readonly tag: string; readonly json: unknown } }[] = []

  /** `kept` says which geometry the other end has for good. */
  constructor(readonly ids: readonly string[], private readonly emits: Compiled["emits"], private readonly count: Count, private readonly kept: Held) {
    this.sight = new Sight(() => ids)
  }

  /** The node that has this number on this link, for as long as the other end knows it. */
  meant(number: number) { return this.numbers.get(number) }

  /** The geometry that they may know of, and that the other end does not have for good. */
  needs(state: State): readonly Need[] {
    const { game } = state, known = this.sight.at(game), tree = game.tree.lease(game)
    if (this.looked?.game === game) return this.looked.needs
    const needs: Need[] = []
    let from: readonly Vec3[] | undefined
    const eyes = () => from ??= eyesOf(state, this.ids)
    for (const { node: { id: node, cells }, cell, pieces } of piecesOf(tree)) {
      // What was told says nothing of what is there, while some of it has yet to go out.
      const { first } = pieces, now = cells[cell], had = this.patchy.has(node) ? first : this.told(node)?.cells[cell] ?? first
      for (const piece of pieces.differing(now, had)) {
        const geometry = pieces.geometry(now, piece), { name } = geometry
        if (this.kept(name) || name === pieces.geometry(first, piece).name) continue
        needs.push({ geometry, node, cell, piece, away: awayFromBox(eyes(), pieces.box(now, piece)) })
      }
    }
    // What has ended belongs to whoever still holds it.
    const mayKnow = (node: Live) => {
      let there = node
      while (there.freed && there.parent) there = there.parent
      return known.has(there.id)
    }
    if (anyMesh()) for (const { node, cell, value } of namingsIn(game.image.root, tree)) {
      for (const [name, geometry] of eachIn(value)) {
        if (!geometry || this.kept(name)) continue
        const live = tree.holding(node)!
        if (!mayKnow(live) || cell !== undefined && !known.sees(node, cell)) continue
        const at = stood(live, space)
        needs.push({ geometry, node, cell, away: at ? Math.max(0, awayFrom(eyes(), at) - reachOf(value)) : Infinity })
      }
    }
    this.looked = { game, needs }
    return needs
  }
  /** Whether the other end cannot begin to look yet, because the game itself names what it lacks. */
  waits(state: State, has: Held) {
    const tree = state.game.tree.lease(state.game)
    return !this.root && this.needs(state).some(({ node, geometry, piece }) => piece === undefined && !has(geometry.name) && !topOf(tree.holding(node)!).parent)
  }
  /** Whether something has gone out by now for which a node waited when the other end was told last. */
  eager(has: Held) { return this.lacks.some(({ geometry }) => has(geometry.name)) }
  /** Whether the other end was told of a node. */
  knows(id: number) { return this.places.has(id) }
  /** A node as the other end was told of it last. */
  private told(id: number): Saved | undefined {
    const spot = this.places.get(id)
    return spot?.unit.nodes[spot.at[1]]
  }

  /** The names of all geometry in what the other end was told. */
  names(tree: Tree): readonly string[] {
    return [...this.units.values()].flatMap(unit => unit.nodes.flatMap((saved, node) => {
      const live = tree.holding(saved.id)!, json = (cell: number) => {
        const store = storeAt(unit, node, cell)
        return store ? store.json : jsonAt(live, saved, cell)
      }
      return geometryIn([node === 0 ? saved.props : null, saved.cells.map((_, cell) => json(cell))])
    })).map(({ name }) => name)
  }

  /** Look what the other end lacks, and hold back each new unit that names some of that. It answers with what is told in place of those. */
  private hold(state: State, there: Held, knows: (id: number) => boolean): Eye["instead"] {
    const tree = state.game.tree.lease(state.game), needs = this.needs(state).filter(({ geometry }) => !there(geometry.name))
    const tops = new Set<Live>(), untold = new Set<number>(), told = new Map<string, string | readonly number[]>()
    this.patchy = new Set(needs.flatMap(({ node, piece }) => piece === undefined ? [] : [node]))
    this.lacks = needs.filter(({ node, piece }) => {
      // The root is always there, and tells at once what its states hold.
      const top = topOf(tree.holding(node)!), waits = piece === undefined && top.parent !== undefined && !this.units.has(top.id)
      if (waits) tops.add(top)
      return waits
    })
    this.untold = untold
    for (const top of tops) for (const node of held(top)) {
      if (untold.has(node.id)) continue
      untold.add(node.id)
      // Somebody can know a node and not all that is in it.
      if (!knows(node.id) || node.freed) continue
      const body = bodyOf(node), areas = piecesIn(node).map(({ cell, pieces }) => pieces.around(node.cells[cell]))
      if (body) areas.push(areaAround(stood(node, space)!, radiusOf(body.definition().shape)))
      for (const name of [node.kind.key, ...[...node.parts.keys()].flatMap(part => [part, ofClass(part, actor(node).kind.key)])]) told.set(name, name)
      for (const area of areas) told.set(numbersOf(area).join(), numbersOf(area))
    }
    return told
  }

  /** What they may know without the units that are held back. */
  private able(root: Saved, tree: Tree): Saved {
    const { lacks, untold } = this, on = new Set<number>()
    if (untold.size === 0) return root
    for (const { node } of lacks) for (let at: Live | undefined = tree.holding(node); at; at = at.parent) on.add(at.id)
    const able = (saved: Saved): Saved => {
      if (!on.has(saved.id)) return saved
      const children = saved.children.filter(({ id }) => !untold.has(id)).map(able), made = without.get(saved) ?? []
      const found = made.find(one => same(one.children, children))
      if (found) return found
      const one = Object.freeze({ ...saved, children: Object.freeze(children) })
      without.set(saved, [...made, one].slice(-keptWithout))
      return one
    }
    return able(root)
  }

  hear({ before, now, facts }: Confirmed) {
    for (const { tag, message, from } of facts) {
      const said = this.sight.hear(before.game, now.game, from!, message)
      if (said) this.said.push({ tick: now.tick, fact: { tag, json: jsonOf(this.emits.get(tag)!, "ignore").encode(said.of) } })
    }
    for (const echo of now.game.echoes) {
      for (const heard of this.sight.heard(before.game, now.game, echo)) this.said.push({ tick: now.tick, echo: heard })
    }
  }

  /** Say what they know now. `there` is what the other end has by the time that it reads this. */
  tell(to: Writer, state: State, there: Held) {
    const { tick, players, game, held } = state, known = this.sight.at(game), tree = game.tree.lease(game), before = this.root
    const waited = this.untold, instead = this.hold(state, there, known.has)
    this.looked = undefined
    const root = this.able(known.root(), tree), { untold } = this, has = (id: number) => known.has(id) && !untold.has(id)
    const until: Differences = differences.get(game) ?? new Map()
    differences.set(game, until)
    const fresh: Fresh[] = [], gone: Unit[] = [], changes: { readonly unit: Unit; readonly made: Difference }[] = []
    /** What a store holds now, for these players. Only here somebody looks for the nodes in that. */
    const storeIn = (live: Live, saved: Saved, cell: number) => this.sight.bare(jsonAt(live, saved, cell), has)

    const come = (saved: Saved, live: Live, group: Fresh["group"]) => {
      const nodes = nodesOf(saved), all = madeOf(live), { lives, timers, stores } = all, alias = this.free.pop() ?? this.unused++
      const unit: Unit = {
        alias, number: 0, nodes, timers, paces: pacesOf(all), tick,
        stores: stores.map(({ node, cell }) => ({ node, cell, json: storeIn(lives[node]!, nodes[node]!, cell) }))
      }
      this.units.set(saved.id, unit)
      fresh.push({ unit, live, group })
      lives.forEach((live, node) => {
        if (live.join) for (const child of nodes[node]!.children) come(child, tree.byId.get(child.id)!, { at: [alias, node], live })
      })
    }
    const go = ({ id }: Saved) => {
      const unit = this.units.get(id)!
      this.units.delete(id)
      gone.push(unit)
      for (const { children } of unit.nodes) for (const child of children) if (child.born) go(child)
    }
    const compare = (unit: Unit, top: Saved) => {
      let became = until.get(top)
      if (!became) until.set(top, became = { live: tree.byId.get(top.id)!, nodes: nodesOf(top), since: [] })
      const { live } = became, { nodes: was, stores, alias } = unit, now = unit.nodes = became.nodes
      let made = differenceOf(became, was, unit.paces, tick - this.tick)
      unit.paces = made.paces
      unit.tick = tick
      for (const store of stores) {
        const { node, cell, json } = store
        store.json = storeIn(madeOf(live).lives[node]!, now[node]!, cell)
        // The same store is another one for each player who knows other nodes, so nobody shares what became of it.
        if (!equal(json, store.json)) {
          const cells = [...made.nodes.get(node)?.cells ?? [], { cell, was: json, now: store.json }]
          made = { ...made, nodes: new Map(made.nodes).set(node, { freed: now[node]!.freed === true, cells }) }
          made.bytes = null
        }
      }
      if (made.props || made.nodes.size > 0) changes.push({ unit, made })
      for (const node of made.groups) this.members(was[node]!.children, now[node]!.children, {
        stays: child => {
          const unit = this.units.get(child.id)!
          if (unit.nodes[0] !== child) compare(unit, child)
        },
        comes: child => come(child, tree.byId.get(child.id)!, { at: [alias, node], live: madeOf(live).lives[node]! }),
        goes: go
      })
    }
    if (before) {
      const unit = this.units.get(root.id)!
      if (before !== root) compare(unit, root)
      // Those in which nothing changed are not compared above. A timer that stands still does not change here, and the other
      // end may think that it runs.
      for (const unit of this.units.values()) {
        if (unit.tick !== tick && (unit.stores.length > 0 || unit.timers.some(({ node, cell }) => unit.nodes[node]!.cells[cell]))) compare(unit, unit.nodes[0]!)
      }
    }
    else come(root, tree.root, undefined)

    const isNew = new Set(fresh.map(({ unit }) => unit)), came = new Set([...waited].filter(id => !untold.has(id)))
    // What refers to a node was told as if that were nowhere, so it is told again when the node is there.
    if (came.size > 0) for (const unit of this.units.values()) {
      if (isNew.has(unit)) continue
      const nodes = new Map<number, { readonly freed: boolean; readonly cells: readonly Cell[] }>(), names = (value: unknown) => refsIn(value).some(id => came.has(id))
      unit.nodes.forEach((saved, node) => {
        const cells = saved.cells.flatMap((value, cell) => names(value) ? [{ cell, was: undefined, now: jsonAt(tree.holding(saved.id)!, saved, cell) }] : [])
        if (cells.length > 0) nodes.set(node, { freed: saved.freed === true, cells })
      })
      const top = unit.nodes[0]!, live = tree.byId.get(top.id)!
      const props = live.parent && names(top.props) ? { now: propsOf(live, top) } : undefined
      if (props || nodes.size > 0) changes.push({ unit, made: { props, nodes, groups: [], paces: unit.paces } })
    }

    fresh.sort((a, b) => seqOf(a.unit.nodes[0]!) - seqOf(b.unit.nodes[0]!))

    to.place = id => this.places.get(id)?.at
    const news = !equal(this.players, players)
    const steers = this.sight.steers(game, held), slotOf = slots(players), slotWas = slots(this.players ?? players)
    const stays = (id: string) => slotOf.get(id) === slotWas.get(id)
    const others = [...steers].filter(([id, now]) => !stays(id) || !equal(this.steers.get(id), now))
    const quiet = [...this.steers.keys()].filter(id => !steers.has(id) || !stays(id))
    // A node that came and went between two packets was never told of, and so nor is what it said.
    const freshly = new Set(fresh.flatMap(({ unit }) => unit.nodes.map(({ id }) => id)))
    const said = this.said.filter(({ echo }) => {
      if (!echo) return true
      const { by, value } = echo
      if (!this.places.has(by) && !freshly.has(by)) return false
      // Nobody feels what touches a node that is not there yet, and a signal brings no geometry along.
      return typeof value !== "object" || value === null || !(isRef(value) && untold.has(value.node)) &&
        !(anyMesh() && geometryIn(value).some(({ name }) => !there(name)))
    })
    const over = [...this.instead.keys()].flatMap((name, i) => instead.has(name) ? [] : [i]), more = [...instead].filter(([name]) => !this.instead.has(name))
    to.byte((news ? Tells.players : 0) | (gone.length > 0 ? Tells.gone : 0) | (fresh.length > 0 ? Tells.fresh : 0) |
      (changes.length > 0 ? Tells.changes : 0) | (said.length > 0 ? Tells.said : 0) | (others.length + quiet.length > 0 ? Tells.steers : 0) |
      (over.length + more.length > 0 ? Tells.held : 0))
    if (news) to.value(players)
    if (others.length + quiet.length > 0) {
      // A slot can be given to somebody else, so what is over comes first.
      to.list(quiet, id => to.whole(slotWas.get(id)!))
      to.list(others, ([id, now]) => {
        to.whole(slotOf.get(id)!)
        to.change(stays(id) ? this.steers.get(id) : undefined, now)
      })
    }
    if (gone.length > 0) to.list(gone, ({ alias }) => to.whole(alias))
    if (fresh.length > 0) this.introduce(to, fresh, isNew)
    if (changes.length > 0) {
      to.list(changes, ({ unit: { alias }, made }) => {
        const { props, nodes } = made
        to.whole(alias)
        const bytes = made.bytes === undefined ? made.bytes = Writer.alike(to => writeChanges(to, props, nodes)) ?? null : made.bytes
        if (bytes) to.copy(bytes)
        else writeChanges(to, props, nodes)
      })
    }
    if (said.length > 0) {
      to.list(said, ({ tick: then, echo, fact }) => {
        to.whole((tick - then) * 2 + Number(echo !== undefined))
        if (echo) {
          to.spot(this.places.get(echo.by)!.at)
          to.whole(echo.at)
          try {
            to.value(echo.value)
          } catch (cause) {
            throw new NodeFailed({ node: `a signal of ${tree.byId.get(echo.by)?.kind.key ?? "a node that has ended"}`, cause })
          }
        } else {
          to.text(fact!.tag)
          to.value(fact!.json)
        }
      })
    }

    if (over.length + more.length > 0) {
      to.list(over, i => to.whole(i))
      to.list(more, ([, what]) => to.value(what))
      // As the other end has them: those that stay in their order, and then the new ones.
      this.instead = new Map([...[...this.instead].filter(([name]) => instead.has(name)), ...more])
    }

    // The names that were given back were good until here, because what was said could still be about one of them.
    for (const { alias, number, nodes } of gone) {
      this.free.push(alias)
      nodes.forEach((_, node) => this.numbers.delete(number + node))
      for (const { id } of nodes) this.places.delete(id)
    }
    this.root = root
    this.players = players
    this.steers = steers
    this.tick = tick
    this.said = []
  }

  /** Go through the members that a group had and has. Most of the time they are the same ones. */
  private members(had: readonly Saved[], has: readonly Saved[], { stays, comes, goes }: Readonly<Record<"stays" | "comes" | "goes", (child: Saved) => void>>) {
    if (had.length === has.length && has.every(({ id }, i) => id === had[i]!.id)) return has.forEach(stays)
    const left = new Map(had.map(child => [child.id, child]))
    for (const child of has) (left.delete(child.id) ? stays : comes)(child)
    left.forEach(goes)
  }

  /**
   * Where the nodes of new units are in the order in which all of them joined. Most of the time each unit joined at once and
   * after all others, which is what the other end takes for granted when this is empty.
   */
  private orderOf(fresh: readonly Fresh[], isNew: ReadonlySet<Unit>): readonly Row[] {
    const all = fresh.flatMap(({ unit: { nodes } }, which) => nodes.map(node => ({ which, seq: seqOf(node) })))
    const inTurn = all.every(({ seq }, i) => seq > (i === 0 ? this.newest : all[i - 1]!.seq))
    this.newest = all.reduce((most, { seq }) => Math.max(most, seq), this.newest)
    if (inTurn) return []
    const others = [...this.units.values()].filter(unit => !isNew.has(unit))
      .flatMap(({ alias, nodes }) => nodes.map((node, i) => ({ seq: seqOf(node), at: [alias, i] as const }))).sort((a, b) => a.seq - b.seq)
    const rows: Row[] = []
    let next = 0
    for (const { which, seq } of all.sort((a, b) => a.seq - b.seq)) {
      while (next < others.length && others[next]!.seq < seq) next++
      const before = others[next]?.at, last = rows.at(-1)
      if (last && last.which === which && last.before === before) last.nodes++
      else rows.push({ which, nodes: 1, before })
    }
    return rows
  }

  /** Tell of nodes that are new to the other end: first that they are there, then in which order they joined, and then what they hold. */
  private introduce(to: Writer, fresh: readonly Fresh[], isNew: ReadonlySet<Unit>) {
    to.list(fresh, ({ unit, live, group }) => {
      const { alias, nodes } = unit, top = nodes[0]!
      to.whole(alias)
      if (group) {
        to.spot(group.at)
        // Which of the nodes it is that the `make` around the group adds. The other end has made those already.
        to.whole((group.live.made?.indexOf(top.id) ?? -1) + 1)
        // All members of a group are of one class, and what holds a mode has one for each of them.
        if (!group.live.kind.of) to.text(top.type)
        to.value(top.owner && [top.owner.id, top.owner.slot])
      }
      to.value(propsOf(live, top))
      unit.number = this.count.nodes
      nodes.forEach(({ id }, node) => {
        this.places.set(id, { at: [alias, node], unit })
        this.numbers.set(this.count.nodes++, id)
      })
    })
    to.list(this.orderOf(fresh, isNew), ({ which, nodes, before }) => {
      to.whole(which)
      to.whole(nodes)
      to.byte(Number(before !== undefined))
      if (before) to.spot(before)
    })
    for (const { unit, live } of fresh) {
      const { lives } = madeOf(live), { nodes, timers } = unit
      to.list(nodes, (saved, node) => {
        to.whole(saved.cells.length * 2 + Number(saved.freed === true))
        saved.cells.forEach((_, cell) => {
          const store = storeAt(unit, node, cell), timer = timers.some(one => one.node === node && one.cell === cell)
          to.value(store ? store.json : timer ? countdown(saved.cells[cell]) : jsonAt(lives[node]!, saved, cell))
        })
      })
    }
  }
}

/** Some nodes of one new unit that joined one after the other, and the node known before that joined right after them. */
interface Row {
  readonly which: number
  nodes: number
  readonly before: Place | undefined
}

/** Everything that one link is told. */
export class Telling {
  private readonly names = new Map<string, number>()
  private readonly sending: Sending
  /** The tiles that the other end says it has made, each with the last tick for which it keeps that. */
  private readonly guesses = new Map<string, number>()
  private eyes: readonly Eye[] = []
  /** Those who shall look, once the other end has the geometry of the game itself. */
  private coming: readonly Eye[] = []
  private playing: readonly string[] = []
  private tick = -1
  private readonly count: Count = { nodes: 0 }
  /** Whether the other end has yet to be told whose eyes these are. */
  turned = false
  /**
   * A link gets a packet every `apart` ticks at least, when it takes them. `clock` gives the seconds of the room, also while
   * the match stands still. After `most` bytes of geometry both ends forget what is not in use.
   */
  constructor(
    private readonly emits: Compiled["emits"], private readonly dt: number, private readonly window: number, private readonly apart = 1,
    clock: () => number = () => this.tick * dt, private readonly most = 2 ** 26
  ) {
    this.sending = new Sending([], clock)
  }

  /** The other end has the geometry with these names, wherever it got that. */
  holds(names: Iterable<string>) { this.sending.add(names) }
  /** The other end has made these tiles for a tick that it ran ahead, and keeps them for a while. */
  made(names: Iterable<string>, tick: number) {
    const until = tick + keepOf(this.dt)
    for (const name of names) this.guesses.set(name, Math.max(until, this.guesses.get(name) ?? 0))
  }
  /** The other end says how many bytes of geometry have come. */
  got(bytes: number) { this.sending.hear(bytes) }
  private readonly kept: Held = name => this.sending.has(name)

  /** The geometry that goes out before the next packet. */
  parts(state: State): readonly Uint8Array[] {
    const due = new Map<string, Need>()
    for (const eye of new Set([...this.eyes, ...this.coming])) for (const need of eye.needs(state)) {
      const { geometry: { name }, away } = need
      if (!this.has(name, state.tick) && !(due.get(name)?.away! <= away)) due.set(name, need)
    }
    this.sending.want(Array.from(due.values(), ({ geometry: { name, bytes }, away }) => ({ name, bytes, away })))
    return this.sending.packets()
  }
  private has(name: string, tick: number) { return this.sending.has(name) || (this.guesses.get(name) ?? -1) >= tick }

  /**
   * Another beat has gone by. Says for how many the other end has taken nothing of the geometry that it waits for. That is
   * none once it has something to show, because then it plays.
   */
  waited(): number { return this.tick < 0 ? this.sending.waited() : 0 }

  /** The tick of the last packet. */
  get last() { return this.tick }

  /** Which node a message of the other end means. Nothing, when the other end does not know it any more. */
  meant(name: number): number | undefined {
    for (const eye of this.eyes) {
      const id = eye.meant(name - least)
      if (id !== undefined) return id
    }
    return undefined
  }

  /** What was said, for a machine that plays these. `state` is the newest commit. */
  hear(confirmed: readonly Confirmed[], playing: readonly string[], state: State) {
    this.playing = playing
    const first = this.tick < 0
    // Whoever takes a seat hears from that tick on. What was said before a link has its first packet is not for it.
    if (!first) this.turn(playing, state)
    for (const one of confirmed) if (one.facts.length + one.now.game.echoes.length > 0) for (const eye of this.eyes) eye.hear(one)
    if (first) this.turn(playing, state)
  }

  /**
   * See with the eyes of these from now on. Who sits alone sees one thing, and where several do each sees their own, and
   * all of them see what is drawn outside of their parts of the screen. The eyes stay as they are until the commit has
   * these players, and until the other end was told of the last ones and of all that was said to them.
   */
  private turn(playing: readonly string[], state: State) {
    if (!playing.every(id => state.roster.includes(id))) return
    if (this.tick >= 0 && (this.turned || this.eyes.some(eye => eye.said.length > 0))) return
    const wanted = playing.length < 2 ? [playing] : [...playing.map(id => [id]), playing]
    const eyes = wanted.map(ids => [...this.eyes, ...this.coming].find(eye => eye.ids.length === ids.length && eye.ids.every((id, i) => id === ids[i])) ??
      new Eye(ids, this.emits, this.count, this.kept))
    this.coming = eyes.some(eye => eye.waits(state, name => this.has(name, state.tick))) ? eyes : []
    if (this.coming.length > 0) return
    if (eyes.length === this.eyes.length && eyes.every((eye, i) => eye === this.eyes[i])) return
    this.eyes = eyes
    this.turned = true
  }

  /**
   * The next packet. There is none when the other end has all of this commit, and none before a commit has its first
   * players. `heard` is the newest tick that a frame of that machine came for, by which it knows how far to run ahead.
   */
  packet(state: State, heard = 0): Uint8Array | undefined {
    // What they waited for can have gone out in this beat.
    if (this.coming.length > 0) this.turn(this.playing, state)
    const { eyes, turned, sending } = this, there: Held = name => this.has(name, state.tick)
    if (eyes.length === 0 || !turned && state.tick <= this.tick && !eyes.some(eye => eye.eager(there))) return undefined
    const to = new Writer(this.names), first = this.tick < 0, forget = sending.size > this.most && !sending.amid
    to.byte((first ? Has.first : 0) | (turned ? Has.eyes : 0) | (forget ? Has.forget : 0))
    to.whole(state.tick)
    if (first) {
      to.double(this.dt)
      to.whole(this.window)
      to.whole(this.apart)
    }
    to.whole(Math.max(0, state.tick + this.window - heard))
    if (turned) to.list(eyes, ({ ids }) => to.list(ids, id => to.text(id)))
    for (const eye of eyes) {
      const guessed = eye.needs(state).filter(({ geometry: { name } }) => there(name) && !sending.has(name))
      eye.tell(to, state, there)
      // What a value names that was told stays there like all else.
      for (const { geometry: { name, bytes }, node } of guessed) if (eye.knows(node)) sending.add([name], bytes.length)
    }
    // What was named may have yet to go out.
    if (forget) sending.keep(eyes.flatMap(eye => eye.names(state.game.tree.lease(state.game))).filter(this.kept))
    for (const [name, until] of this.guesses) if (until < state.tick) this.guesses.delete(name)
    this.turned = false
    this.tick = state.tick
    return to.done()
  }
}
