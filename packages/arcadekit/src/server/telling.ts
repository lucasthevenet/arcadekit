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
import { jsonOf } from "../internal/json.js"
import { equal, type Place, Writer } from "../internal/kernel/bytes.js"
import type { Compiled } from "../internal/kernel/game.js"
import type { Placed } from "../internal/kernel/players.js"
import type { Fact, State } from "../internal/kernel/records.js"
import { unseen } from "../internal/node/known.js"
import { worldKey } from "../internal/node/look.js"
import { Sight } from "../internal/node/part.js"
import { later } from "../internal/node/time.js"
import { type Codec, type Countdown, type Echo, least, type Live, type Saved, seqOf } from "../internal/node/tree.js"
import { type Count, countdown, Has, nodesOf, paceOf, Tells } from "./units.js"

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

/** A cell that is compared in every packet, because it can differ from what the other end has while its node stays the same. */
interface Kept {
  readonly node: number
  readonly cell: number
  readonly what: "timer" | "world"
  /** What the other end has. */
  json: unknown
  /** How fast a timer goes. The other end counts it down by itself. */
  pace: number
}

/** A unit as the other end knows it. */
interface Unit {
  readonly alias: number
  /** The number of its first node on this link. The others follow it. */
  number: number
  nodes: readonly Saved[]
  readonly kept: readonly Kept[]
}

/** A unit that the other end hears of for the first time. */
interface Fresh {
  readonly unit: Unit
  readonly live: Live
  /** The group that it joined. The root has none. */
  readonly group: { readonly at: Place; readonly live: Live } | undefined
}

interface Changed {
  props?: { readonly now: unknown }
  readonly nodes: Map<number, { readonly cell: number; readonly was: unknown; readonly now: unknown }[]>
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
  private said: { readonly tick: number; readonly echo?: Echo; readonly fact?: { readonly tag: string; readonly json: unknown } }[] = []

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
    const { root, has } = this.sight.at(game), tree = game.tree.lease(game), before = this.root
    const fresh: Fresh[] = [], gone: Unit[] = [], changes = new Map<Unit, Changed>()
    const changed = (unit: Unit) => {
      const found: Changed = changes.get(unit) ?? { nodes: new Map() }
      changes.set(unit, found)
      return found
    }
    const cellsOf = (unit: Unit, node: number) => {
      const { nodes } = changed(unit), found = nodes.get(node) ?? []
      nodes.set(node, found)
      return found
    }
    /** What a cell holds now. A world is JSON of its own, and only here somebody looks for the nodes in that. */
    const read = (live: Live, { type, cells }: Saved, cell: number): unknown => {
      try {
        const json = jsonIn(live.codecs[cell], cells[cell])
        return type === worldKey ? this.sight.bare(json, has) : json
      } catch (cause) {
        throw new NodeFailed({ node: live.kind.key, cause })
      }
    }
    const kept = (live: Live, saved: Saved, { what, cell }: Kept) => what === "timer" ? countdown(saved.cells[cell]) : read(live, saved, cell)
    const propsOf = ({ kind }: Live, { props }: Saved) => jsonIn(kind.props && jsonOf(kind.props), props)

    const come = (saved: Saved, live: Live, group: Fresh["group"]) => {
      const nodes = nodesOf(saved), lives = nodesOf(live), alias = this.free.pop() ?? this.unused++
      const unit: Unit = {
        alias, number: 0, nodes, kept: lives.flatMap((live, node): readonly Kept[] => live.kind.key === worldKey
          ? [{ node, cell: 0, what: "world", json: undefined, pace: 0 }]
          : live.timers.map(({ cell }) => ({ node, cell, what: "timer", json: undefined, pace: 0 })))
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
    const compare = (top: Saved) => {
      const unit = this.units.get(top.id)!, { nodes: was } = unit
      if (was[0] === top) return
      const live = tree.byId.get(top.id)!, lives = nodesOf(live), now = unit.nodes = nodesOf(top)
      if (was[0]!.props !== top.props && top !== root) {
        const props = propsOf(live, top)
        if (!equal(propsOf(live, was[0]!), props)) changed(unit).props = { now: props }
      }
      now.forEach((saved, node) => {
        const old = was[node]!, live = lives[node]!
        if (old === saved) return
        if (live.join) {
          const had = new Map(old.children.map(child => [child.id, child]))
          for (const child of saved.children) {
            if (had.delete(child.id)) compare(child)
            else come(child, tree.byId.get(child.id)!, { at: [unit.alias, node], live })
          }
          for (const child of had.values()) go(child)
        }
        if (saved.freed && !old.freed) cellsOf(unit, node)
        saved.cells.forEach((value, cell) => {
          if (value === old.cells[cell] || unit.kept.some(one => one.node === node && one.cell === cell)) return
          const before = read(live, old, cell), json = read(live, saved, cell)
          if (!equal(before, json)) cellsOf(unit, node).push({ cell, was: before, now: json })
        })
      })
    }
    if (before) compare(root)
    else come(root, tree.root, undefined)

    fresh.sort((a, b) => seqOf(a.unit.nodes[0]!) - seqOf(b.unit.nodes[0]!))
    const isNew = new Set(fresh.map(({ unit }) => unit))
    for (const [id, unit] of this.units) {
      if (unit.kept.length === 0) continue
      const lives = nodesOf(tree.byId.get(id)!)
      for (const one of unit.kept) {
        const { node, cell, what } = one, live = lives[node]!, now = kept(live, unit.nodes[node]!, one)
        if (!isNew.has(unit)) {
          const was = what === "timer" && one.json !== unseen ? later(one.json as Countdown, one.pace, tick - this.tick) : one.json
          if (!equal(was, now)) cellsOf(unit, node).push({ cell, was, now })
        }
        one.json = now
        if (what === "timer") one.pace = paceOf(live, cell)
      }
    }

    to.place = id => this.places.get(id)
    const news = !equal(this.players, players)
    const steers = this.sight.steers(game, held), slots = (all = players) => new Map(all.map(({ id, slot }) => [id, slot]))
    const slotOf = slots(), slotWas = slots(this.players), stays = (id: string) => slotOf.get(id) === slotWas.get(id)
    const others = [...steers].filter(([id, now]) => !stays(id) || !equal(this.steers.get(id), now))
    const quiet = [...this.steers.keys()].filter(id => !steers.has(id) || !stays(id))
    // A node that came and went between two packets was never told of, and so nor is what it said.
    const freshly = new Set(fresh.flatMap(({ unit }) => unit.nodes.map(({ id }) => id)))
    const said = this.said.filter(({ echo }) => !echo || this.places.has(echo.by) || freshly.has(echo.by))
    to.byte((news ? Tells.players : 0) | (gone.length > 0 ? Tells.gone : 0) | (fresh.length > 0 ? Tells.fresh : 0) |
      (changes.size > 0 ? Tells.changes : 0) | (said.length > 0 ? Tells.said : 0) | (others.length + quiet.length > 0 ? Tells.steers : 0))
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
    if (fresh.length > 0) this.introduce(to, fresh, isNew, read, propsOf)
    if (changes.size > 0) {
      to.list([...changes], ([{ alias, nodes: now }, { props, nodes }]) => {
        to.whole(alias)
        to.byte(Number(props !== undefined))
        if (props) to.value(props.now)
        to.list([...nodes], ([node, cells]) => {
          to.whole(node * 2 + Number(now[node]!.freed === true))
          to.list(cells, ({ cell, was, now }) => {
            to.whole(cell)
            to.change(was, now)
          })
        })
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
  private introduce(
    to: Writer, fresh: readonly Fresh[], isNew: ReadonlySet<Unit>,
    read: (live: Live, saved: Saved, cell: number) => unknown, propsOf: (live: Live, saved: Saved) => unknown
  ) {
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
    for (const { unit: { nodes, kept }, live } of fresh) {
      const lives = nodesOf(live)
      to.list(nodes, (saved, node) => {
        to.whole(saved.cells.length * 2 + Number(saved.freed === true))
        saved.cells.forEach((_, cell) => {
          const own = kept.find(one => one.node === node && one.cell === cell)
          to.value(own ? own.json : read(lives[node]!, saved, cell))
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
  private eyes: readonly Eye[] = []
  private tick = -1
  private readonly count: Count = { nodes: 0 }
  constructor(private readonly emits: Compiled["emits"], private readonly dt: number, private readonly window: number) {}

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

  hear(confirmed: readonly Confirmed[]) {
    for (const one of confirmed) if (one.facts.length + one.now.game.echoes.length > 0) for (const eye of this.eyes) eye.hear(one)
  }

  /**
   * The next packet, for a machine that plays these. There is none when it has all of this commit, and none before the
   * commit has its first players. Who sits alone sees one thing, and where several do each sees their own, and all of
   * them see what is drawn outside of their parts of the screen. `heard` is the newest tick that a frame of that machine
   * came for, by which it knows how far to run ahead.
   */
  packet(playing: readonly string[], state: State, heard = 0): Uint8Array | undefined {
    const wanted = playing.length < 2 ? [playing] : [...playing.map(id => [id]), playing]
    const there = playing.every(id => state.roster.includes(id))
    const eyes = !there ? this.eyes : wanted.map(ids =>
      this.eyes.find(eye => eye.ids.length === ids.length && eye.ids.every((id, i) => id === ids[i])) ?? new Eye(ids, this.emits, this.count))
    const others = eyes.length !== this.eyes.length || eyes.some((eye, i) => eye !== this.eyes[i])
    if (eyes.length === 0 || !others && state.tick <= this.tick) return undefined
    const to = new Writer(this.names), first = this.tick < 0
    to.whole(state.tick)
    to.byte((first ? Has.first : 0) | (others ? Has.eyes : 0))
    if (first) {
      to.double(this.dt)
      to.whole(this.window)
    }
    to.whole(Math.max(0, state.tick + this.window - heard))
    if (others) to.list(eyes, ({ ids }) => to.list(ids, id => to.text(id)))
    for (const eye of eyes) eye.tell(to, state)
    this.eyes = eyes
    this.tick = state.tick
    return to.done()
  }
}
