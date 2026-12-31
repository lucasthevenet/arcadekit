/**
 * What a room tells one machine of a game with secrets: what its players know now, as what changed since they were told
 * last. It holds no more than that.
 *
 * - No number that a node has on this machine. A node is named by the unit it belongs to, and a unit by a small number
 *   that is only good on this link.
 * - No reason why a node came or went. One that is out of sight goes in the same way as one that ended, and when it is
 *   back it is another one.
 * - Nothing that says how the match draws its random numbers, how many nodes there are, or since when one of them is. What
 *   a rule itself puts into a state is told as it is.
 */
import { NodeFailed } from "../internal/errors.js"
import { Sent } from "../internal/geometry.js"
import { jsonOf } from "../internal/json.js"
import { equal, type Place, Writer } from "../internal/kernel/bytes.js"
import type { Compiled } from "../internal/kernel/game.js"
import type { Placed } from "../internal/kernel/players.js"
import type { Fact, State } from "../internal/kernel/records.js"
import { unseen } from "../internal/node/known.js"
import { worldKey } from "../internal/node/look.js"
import { Sight } from "../internal/node/part.js"
import { later } from "../internal/node/time.js"
import { type Codec, type Countdown, type Echo, least, type Live, type Saved, seqOf, type View } from "../internal/node/tree.js"
import { type Count, countdown, Has, nodesOf, paceOf, Tells, together } from "./units.js"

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

/** A timer of a unit. The other end counts it down by itself, so it is compared also while its node stays the same. */
interface Timer {
  readonly node: number
  readonly cell: number
}
/** The nodes of a unit of the room, and their timers. */
interface Made {
  readonly lives: readonly Live[]
  readonly timers: readonly Timer[]
}
const mades = new WeakMap<Live, Made>()
/** What a `make` adds is always the same, so each unit is looked through once. */
function madeOf(top: Live): Made {
  const known = mades.get(top)
  if (known) return known
  const lives = nodesOf(top), made = { lives, timers: lives.flatMap(({ timers }, node) => timers.map(({ cell }) => ({ node, cell }))) }
  mades.set(top, made)
  return made
}
const pacesOf = ({ lives, timers }: Made) => timers.map(({ node, cell }) => paceOf(lives[node]!, cell))

/** A world of a unit. Which nodes a player knows can change while the world stays the same. */
interface World {
  readonly node: number
  /** What the other end has. */
  json: unknown
}

/** A unit as the other end knows it. */
interface Unit {
  readonly alias: number
  /** The number of its first node on this link. The others follow it. */
  number: number
  nodes: readonly Saved[]
  readonly timers: readonly Timer[]
  /** How fast each of its timers went when the other end was told of it last. */
  paces: readonly number[]
  readonly worlds: readonly World[]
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
    if (saved.type === worldKey) continue
    const { cells } = saved, had = old.cells
    for (let cell = 0; cell < cells.length; cell++) {
      if (cells[cell] === had[cell] || live.timers.some(timer => timer.cell === cell)) continue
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
  private readonly places = new Map<number, Place>()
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

  constructor(readonly ids: readonly string[], private readonly emits: Compiled["emits"], private readonly count: Count) {
    this.sight = new Sight(() => ids)
  }

  /** The node that has this number on this link, for as long as the other end knows it. */
  meant(number: number) { return this.numbers.get(number) }

  hear({ before, now, facts }: Confirmed) {
    for (const { tag, message, from } of facts) {
      const said = this.sight.hear(before.game, now.game, from!, message)
      if (said) this.said.push({ tick: now.tick, fact: { tag, json: jsonOf(this.emits.get(tag)!, "ignore").encode(said.of) } })
    }
    for (const echo of now.game.echoes) {
      for (const heard of this.sight.heard(before.game, now.game, echo)) this.said.push({ tick: now.tick, echo: heard })
    }
  }

  tell(to: Writer, { tick, players, game, held }: State) {
    const known = this.sight.at(game), { has } = known, root = known.root(), tree = game.tree.lease(game), before = this.root
    const until: Differences = differences.get(game) ?? new Map()
    differences.set(game, until)
    const fresh: Fresh[] = [], gone: Unit[] = [], changes: { readonly unit: Unit; readonly made: Difference }[] = []
    /** What a world holds now. It is JSON of its own, and only here somebody looks for the nodes in that. */
    const worldIn = (live: Live, saved: Saved) => this.sight.bare(jsonAt(live, saved, 0), has)

    const come = (saved: Saved, live: Live, group: Fresh["group"]) => {
      const nodes = nodesOf(saved), all = madeOf(live), { lives, timers } = all, alias = this.free.pop() ?? this.unused++
      const unit: Unit = {
        alias, number: 0, nodes, timers, paces: pacesOf(all), tick,
        worlds: lives.flatMap((live, node) => live.kind.key === worldKey ? [{ node, json: worldIn(live, nodes[node]!) }] : [])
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
      const { live } = became, { nodes: was, worlds, alias } = unit, now = unit.nodes = became.nodes
      let made = differenceOf(became, was, unit.paces, tick - this.tick)
      unit.paces = made.paces
      unit.tick = tick
      for (const world of worlds) {
        const { node, json } = world
        world.json = worldIn(madeOf(live).lives[node]!, now[node]!)
        // The same world is another one for each player who knows other nodes, so nobody shares what became of it.
        if (!equal(json, world.json)) {
          made = { ...made, nodes: new Map(made.nodes).set(node, { freed: now[node]!.freed === true, cells: [{ cell: 0, was: json, now: world.json }] }) }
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
        if (unit.tick !== tick && (unit.worlds.length > 0 || unit.timers.some(({ node, cell }) => unit.nodes[node]!.cells[cell]))) compare(unit, unit.nodes[0]!)
      }
    }
    else come(root, tree.root, undefined)

    fresh.sort((a, b) => seqOf(a.unit.nodes[0]!) - seqOf(b.unit.nodes[0]!))
    const isNew = new Set(fresh.map(({ unit }) => unit))

    to.place = id => this.places.get(id)
    const news = !equal(this.players, players)
    const steers = this.sight.steers(game, held), slotOf = slots(players), slotWas = slots(this.players ?? players)
    const stays = (id: string) => slotOf.get(id) === slotWas.get(id)
    const others = [...steers].filter(([id, now]) => !stays(id) || !equal(this.steers.get(id), now))
    const quiet = [...this.steers.keys()].filter(id => !steers.has(id) || !stays(id))
    // A node that came and went between two packets was never told of, and so nor is what it said.
    const freshly = new Set(fresh.flatMap(({ unit }) => unit.nodes.map(({ id }) => id)))
    const said = this.said.filter(({ echo }) => !echo || this.places.has(echo.by) || freshly.has(echo.by))
    to.byte((news ? Tells.players : 0) | (gone.length > 0 ? Tells.gone : 0) | (fresh.length > 0 ? Tells.fresh : 0) |
      (changes.length > 0 ? Tells.changes : 0) | (said.length > 0 ? Tells.said : 0) | (others.length + quiet.length > 0 ? Tells.steers : 0))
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
          to.spot(this.places.get(echo.by)!)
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
        this.places.set(id, [alias, node])
        this.numbers.set(this.count.nodes++, id)
      })
    })
    to.list(this.orderOf(fresh, isNew), ({ which, nodes, before }) => {
      to.whole(which)
      to.whole(nodes)
      to.byte(Number(before !== undefined))
      if (before) to.spot(before)
    })
    for (const { unit: { nodes, timers, worlds }, live } of fresh) {
      const { lives } = madeOf(live)
      to.list(nodes, (saved, node) => {
        to.whole(saved.cells.length * 2 + Number(saved.freed === true))
        saved.cells.forEach((_, cell) => {
          const world = worlds.find(one => one.node === node), timer = timers.some(one => one.node === node && one.cell === cell)
          to.value(world ? world.json : timer ? countdown(saved.cells[cell]) : jsonAt(lives[node]!, saved, cell))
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
  private readonly sent = new Sent<true>()
  private eyes: readonly Eye[] = []
  private tick = -1
  private readonly count: Count = { nodes: 0 }
  /** Whether the other end has yet to be told whose eyes these are. */
  turned = false
  /** A link gets a packet every `apart` ticks at least, when it takes them. */
  constructor(private readonly emits: Compiled["emits"], private readonly dt: number, private readonly window: number, private readonly apart = 1) {}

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
    const eyes = wanted.map(ids =>
      this.eyes.find(eye => eye.ids.length === ids.length && eye.ids.every((id, i) => id === ids[i])) ?? new Eye(ids, this.emits, this.count))
    if (eyes.length === this.eyes.length && eyes.every((eye, i) => eye === this.eyes[i])) return
    this.eyes = eyes
    this.turned = true
  }

  /**
   * The next packet. There is none when the other end has all of this commit, and none before a commit has its first
   * players. `heard` is the newest tick that a frame of that machine came for, by which it knows how far to run ahead.
   */
  packet(state: State, heard = 0): Uint8Array | undefined {
    const { eyes, turned } = this
    if (eyes.length === 0 || !turned && state.tick <= this.tick) return undefined
    const to = new Writer(this.names, this.sent), first = this.tick < 0
    to.whole(state.tick)
    to.byte((first ? Has.first : 0) | (turned ? Has.eyes : 0))
    if (first) {
      to.double(this.dt)
      to.whole(this.window)
      to.whole(this.apart)
    }
    to.whole(Math.max(0, state.tick + this.window - heard))
    if (turned) to.list(eyes, ({ ids }) => to.list(ids, id => to.text(id)))
    for (const eye of eyes) eye.tell(to, state)
    this.turned = false
    this.tick = state.tick
    return to.done()
  }
}
