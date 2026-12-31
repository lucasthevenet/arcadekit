/**
 * The part of a game that some players may know.
 *
 * Who may know something follows from a commit alone. So nothing of it is saved, and a page that goes back in time finds
 * the same. A part is a commit of its own: it lacks the nodes that are hidden, and has {@link unseen} in the place of a
 * hidden value. A second tree stands at it, and views read that one as they read any other commit.
 *
 * Only land is different. A player keeps the ground that they saw last where they cannot see it now, so what they know of it
 * follows from the commits before too. A {@link Sight} remembers that, and for a commit that is older than the last one it
 * gives what they may know in that one alone.
 */
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import type { unknown } from "../errors.js"
import { landsOf, type Part as LandPart, part as landPart } from "../../land/ground.js"
import { differing, type Land, mixed, partsOf as inside, sameAt, squareOf, Value } from "../../land/value.js"
import type { State } from "../kernel/records.js"
import { type Hidden, quickOf, unseen } from "./known.js"
import { worldKey } from "./look.js"
import { type Echo, type Image, least, type Live, type Run, type Saved, type Tree, View, within } from "./tree.js"

/** The players who may know something, by id. */
export type Knowers = "everybody" | ReadonlySet<string>

const nobody: Knowers = new Set()

/** Whether all of these players are among those who may know something. */
const among = (players: readonly string[], who: Knowers = "everybody") =>
  who === "everybody" || players.length > 0 && players.every(id => who.has(id))

/** Those who are among both. */
function both(a: Knowers, b: Knowers): Knowers {
  if (a === "everybody") return b
  return b === "everybody" ? a : new Set([...a].filter(id => b.has(id)))
}

/**
 * Some things in their order, sorted by who may know each. That is done once for all players, because most of them know
 * little of a large game, and asking each about everything would take longer than the game itself.
 */
class Sorted<A> {
  /** Where the things are that everybody may know, and those that only some players may, by player. */
  private readonly open: number[] = []
  private readonly by = new Map<string, number[]>()
  constructor(private readonly all: readonly A[], private readonly who: (one: A) => Knowers) {
    all.forEach((one, i) => {
      const those = who(one)
      if (those === "everybody") this.open.push(i)
      else for (const id of those) {
        const known = this.by.get(id)
        if (known) known.push(i)
        else this.by.set(id, [i])
      }
    })
  }
  /** What all of these players may know. */
  for(players: readonly string[]): readonly A[] {
    const { all, open, who, by: { size } } = this, own = by(this.by, players, i => players.length < 2 || among(players, who(all[i]!)))
    if (size === 0 && open.length === all.length) return all
    const known: A[] = []
    let next = 0
    for (const i of own) {
      while (next < open.length && open[next]! < i) known.push(all[open[next++]!]!)
      known.push(all[i]!)
    }
    while (next < open.length) known.push(all[open[next++]!]!)
    return known
  }
}
const by = (lists: ReadonlyMap<string, readonly number[]>, players: readonly string[], test: (i: number) => boolean) =>
  (players.length === 0 ? undefined : lists.get(players[0]!))?.filter(test) ?? []

/** A node that says who may know it. Whoever may also has to know what holds it, and `all` are those who do. */
interface Veil {
  readonly above: Veil | undefined
  who: Knowers
  all: Knowers
}

/** A node of which players can know different parts. */
interface Apart {
  /** Who may know each part. */
  readonly parts: readonly Knowers[]
  /** All whom one of them names. */
  readonly names: ReadonlySet<string>
  /** How all others see it, once one of them has asked. They are most of the players. */
  rest?: Saved
}

/** A land of which players may know different parts, in one commit. */
interface Ground {
  readonly cell: number
  readonly tick: number
  readonly first: Land
  readonly now: Land
  /** Who may know what is in a tile now. It is asked once for all players. */
  readonly who: (tile: number) => Knowers
  /** The changed tiles that are asked about since a tick, sorted by who may know each. */
  readonly due: Map<number, Sorted<number>>
}
/** After how many ticks a tile is asked about again. */
const again = 6
/** Whether it was the turn of a tile since a tick. Not all have theirs at once, and when it is does not depend on what is in it. */
const isDue = (tile: number, since: number, tick: number) => Math.floor((tick + tile) / again) > Math.floor((since + tile) / again)

/** What some players know of a land since they looked last. */
interface Seen {
  readonly players: string
  readonly tick: number
  /** The land as it was, and as they know it. */
  readonly now: Land
  readonly told: Land
}

/** Who may know what in one commit. It is worked out once for all players. */
interface Audience {
  /** The land that says who may know its changes, by the id of its node. */
  readonly lands: ReadonlyMap<number, Ground>
  /** The nodes that have not ended, by id, each with the nearest veil that it is under or has itself. */
  readonly there: ReadonlyMap<number, Veil | undefined>
  /** The nodes that have ended and are still held by the node that added them. */
  readonly freed: readonly number[]
  /** The nodes that are the top of a branch, each with its player. */
  readonly branches: readonly (readonly [player: string, node: number])[]
  /** Who may know the cells that say so, by the id of their node and by their place in it. */
  readonly cells: ReadonlyMap<number, ReadonlyMap<number, Knowers>>
  /** What is in each group, by the id of the group. */
  readonly members: Map<number, Sorted<Saved>>
  /** Of the nodes that hide a part of themselves, who may know each such part, by the id of the node. */
  readonly apart: Map<number, Apart>
  /** How players steer, for those who may know it. */
  steering?: { readonly held: NonNullable<State["held"]>; readonly sorted: Sorted<readonly [player: string, now: readonly number[]]> }
}

/** The players in an answer of the game. It is copied, because a game can fill the same set again for the next node. */
const knowers = (players: unknown): Knowers => players === "everybody" ? players : new Set(players as Iterable<string>)
/** Whom `who` of a node names right now. */
export const named = (node: Live, who: Hidden["who"]): Run<Knowers> =>
  Effect.map(node.tree.asking(within(node, () => who as Run<unknown>)), knowers)

function groundsOf(view: View<unknown>, tree: Tree): ReadonlyMap<number, Ground> {
  return new Map(landsOf(tree).flatMap(({ id, freed, parts, cells }) => {
    const { known, cell: { at: cell }, first } = parts.get(landPart) as LandPart
    if (!known) return []
    const now = cells[cell] as Land, { grid } = inside(first), answers = new Map<number, Knowers>()
    const who = (tile: number) => {
      const found = answers.get(tile)
      if (found) return found
      // The tree can stand at another commit by now. A land that is gone answers nothing more.
      const at = view.tree.lease(view), node = at.byId.get(id)!, asked = known(squareOf(grid, tile)), quick = quickOf(asked)
      const made = freed ? nobody : quick ? knowers(quick(node)) : at.now(named(node, asked))
      answers.set(tile, made)
      return made
    }
    return [[id, { cell, tick: view.image.tick, first, now, who, due: new Map() }]]
  }))
}

const audiences = new WeakMap<View<unknown>, Audience>()
function audienceOf(view: View<unknown>): Audience {
  const found = audiences.get(view)
  if (found) return found
  const tree = view.tree.lease(view), cells = new Map<number, Map<number, Knowers>>(), veils: Veil[] = []
  const asks: Run[] = [], there = new Map<number, Veil | undefined>(), freed: number[] = []
  const branches: (readonly [string, number])[] = []
  const visit = (node: Live, around: Veil | undefined) => {
    let veil = around
    for (const { cell, who } of node.hidden) {
      let put: (players: Knowers) => void
      if (cell === undefined) {
        const own = veil = { above: around, who: nobody, all: nobody }
        veils.push(own)
        put = players => { own.who = players }
      } else {
        const those = cells.get(node.id) ?? new Map<number, Knowers>()
        cells.set(node.id, those)
        put = players => { those.set(cell, players) }
      }
      // A node that has ended answers nothing more, and its parent still offers what it was.
      if (node.freed) {
        put(nobody)
        continue
      }
      const quick = quickOf(who)
      if (quick) {
        // What the library answers by itself is a new one each time.
        const players = quick(node)
        put(players instanceof Set ? players : knowers(players))
      }
      else asks.push(Effect.map(named(node, who), put))
    }
    if (node.freed) freed.push(node.id)
    else {
      there.set(node.id, veil)
      if (node.owner) branches.push([node.owner.id, node.id])
    }
    for (const child of node.children) visit(child, veil)
  }
  visit(tree.root, undefined)
  tree.now(Effect.forEach(asks, ask => ask, { discard: true }))
  // Each is behind the one that it is under.
  for (const veil of veils) veil.all = both(veil.who, veil.above?.all ?? "everybody")
  const made: Audience = { lands: groundsOf(view, tree), there, freed, branches, cells, members: new Map(), apart: new Map() }
  audiences.set(view, made)
  return made
}
/** Who may know a node with all that holds it. Nobody, when it is not there. */
const whoKnows = ({ there }: Audience, id: number): Knowers => there.has(id) ? there.get(id)?.all ?? "everybody" : nobody

// ---------------------------------------------------------------------------------------------------------------------
// References
// ---------------------------------------------------------------------------------------------------------------------

/** What `Node.self` of a node that is not known turns into. No node has this number, so it is found nowhere. */
const nowhere = Object.freeze({ node: 0 })

/** Whether a value is `Node.self` of a node in a game with secrets. A small number is something else of the game. */
export const isRef = (value: object): value is { readonly node: number } =>
  "node" in value && Number.isSafeInteger(value.node) && value.node as number >= least && Object.keys(value).length === 1

const none: readonly number[] = []
/** Whether a value has nothing but numbers and texts, such as where something is. That is seen faster than looked up. */
export function isFlat(value: object) {
  for (const key in value) {
    const one: unknown = value[key as never]
    if (typeof one === "object" && one !== null || key === "node") return false
  }
  return true
}

const refs = new WeakMap<object, readonly number[]>()
/** The nodes that a value refers to. A value never changes, so it is searched once. */
export function refsIn(value: unknown): readonly number[] {
  // A land refers to nothing, and to look through it would take all of its heights.
  if (typeof value !== "object" || value === null || value instanceof Value || !Array.isArray(value) && isFlat(value)) return none
  const known = refs.get(value)
  if (known) return known
  // What refers to itself is not searched again.
  refs.set(value, [])
  const found = isRef(value) ? [value.node] : Object.values(value).flatMap(refsIn)
  refs.set(value, found)
  return found
}

const hasRefs = (value: unknown) => typeof value === "object" && value !== null && refsIn(value).length > 0

/** A value without the references to nodes that are not known. Who that is would be a secret, and so would be that two are the same. */
function without<A>(value: A, has: (id: number) => boolean): A {
  if (typeof value !== "object" || value === null || refsIn(value).every(has)) return value
  if (isRef(value)) return nowhere as A
  if (Array.isArray(value)) return Object.freeze(value.map(one => without(one, has))) as A
  return Object.freeze(Object.assign(Object.create(Object.getPrototypeOf(value) as object | null),
    Object.fromEntries(Object.entries(value).map(([key, one]) => [key, without(one, has)])))) as A
}

/** A value of a message with other numbers for the nodes that it refers to. One that has none refers to nothing. */
export function renumbered<A>(value: A, to: (id: number) => number | undefined): A {
  if (typeof value !== "object" || value === null || refsIn(value).length === 0) return value
  if (isRef(value)) return Object.freeze({ node: to(value.node) ?? nowhere.node }) as A
  if (Array.isArray(value)) return Object.freeze(value.map(one => renumbered(one, to))) as A
  return Object.freeze(Object.fromEntries(Object.entries(value).map(([key, one]) => [key, renumbered(one, to)]))) as A
}

/**
 * How far those who know a node see the same of it. Everybody sees a node that is `open` as it is, with all below it. Of one
 * that is `apart` it depends on a few cells and references, so there are only a few ways to see it. And of a group each
 * player may know other members.
 */
type Openness = "open" | "apart" | "group"

const openness = new WeakMap<Saved, Openness>()
/** What a node hides is said when it is made, so this never changes. */
function opennessOf(saved: Saved, audience: Audience): Openness {
  const known = openness.get(saved)
  if (known !== undefined) return known
  let made: Openness = audience.lands.has(saved.id) ? "group" : audience.cells.has(saved.id) || hasRefs(saved.props) || saved.type !== worldKey && saved.cells.some(hasRefs) ? "apart" : "open"
  const around = saved.children.length > 0 ? audience.there.get(saved.id) : undefined
  if (made !== "group") for (const child of saved.children) {
    // What nobody knows of is not looked at. In a large game that is most of it.
    const veiled = child.born !== undefined && audience.there.get(child.id) !== around, below = veiled ? "group" : opennessOf(child, audience)
    if (below === "group" || child.born && below === "apart") {
      made = "group"
      break
    }
    if (below === "apart") made = below
  }
  openness.set(saved, made)
  return made
}

/** The ways in which a value or a node is seen, by what is known of it. */
const ways = new WeakMap<object, Map<string, unknown>>()
/** More than that many ways are not kept. A value that names many players can have one for each set of them. */
const mostWays = 64
function way<A>(of: object, which: string, make: () => A): A {
  const all = ways.get(of) ?? new Map<string, unknown>(), known = all.get(which)
  if (known !== undefined) return known as A
  if (all.size >= mostWays) all.clear()
  const made = make()
  ways.set(of, all.set(which, made))
  return made
}

// ---------------------------------------------------------------------------------------------------------------------
// Parts
// ---------------------------------------------------------------------------------------------------------------------

/** Ask a node something. What is not known is nothing. */
export const ask = <A>(tree: Tree, node: Live, what: (shape: never) => A | Effect.Effect<A, unknown, any>): Option.Option<A> =>
  tree.read(node, shape => {
    const made = what(shape)
    if (!Effect.isEffect(made)) return Option.some(made)
    const known = Effect.map(made as Effect.Effect<A, typeof unknown, any>, Option.some)
    return (tree.part ? Effect.catchTag(known, "Unknown", () => Effect.succeedNone) : known) as Run<Option.Option<A>>
  })

/** The members of a group. What `make` adds is still there when it has ended, and who knows its parent knows that. */
function membersOf(saved: Saved, audience: Audience): Sorted<Saved> {
  const known = audience.members.get(saved.id)
  if (known) return known
  const made = new Sorted(saved.children, child => child.freed ? "everybody" : whoKnows(audience, child.id))
  audience.members.set(saved.id, made)
  return made
}

/** Who may know each cell and reference of a node, and of the nodes below it. */
function partsOf(saved: Saved, audience: Audience): readonly Knowers[] {
  if (opennessOf(saved, audience) === "open") return []
  const refs = [...saved.type === worldKey ? [] : saved.cells.flatMap(refsIn), ...saved.born ? refsIn(saved.props) : []]
  return [
    ...audience.cells.get(saved.id)?.values() ?? [], ...refs.map(id => whoKnows(audience, id)),
    ...saved.children.flatMap(child => partsOf(child, audience))
  ]
}
function apartOf(saved: Saved, audience: Audience): Apart {
  const known = audience.apart.get(saved.id)
  if (known) return known
  const parts = partsOf(saved, audience), made: Apart = { parts, names: new Set(parts.flatMap(who => who === "everybody" ? [] : [...who])) }
  audience.apart.set(saved.id, made)
  return made
}

/** The nodes of one commit that some players may know, with what they may know of each. */
export interface Known {
  readonly for: readonly string[]
  readonly root: () => Saved
  /** Whether a node is in it, by its id. */
  readonly has: (id: number) => boolean
  /** Whether they may know what a cell of such a node holds. */
  readonly sees: (id: number, cell: number) => boolean
  /** The land of a node as they know it. */
  readonly land: (node: Live) => Land
  /** The ids of the nodes that are not. */
  readonly gone: () => readonly number[]
}

/** What a node or the game said in one tick, for whoever may hear it. */
export interface Speaking {
  /** The id of the node that said it. */
  readonly by: number
  /** Who may hear it, where that was said. Without it, those who know the node. */
  readonly known?: Knowers | undefined
}

/**
 * What some players may know of a game, for a screen that all of them look at. What only one of two may know is not on it.
 * With no player it is what everybody may know, for somebody who only watches.
 */
export class Sight {
  private readonly known = new WeakMap<View<unknown>, Known>()
  /** What they knew last of each land that says who may know its changes. */
  private readonly lands = new Map<number, Seen>()
  /** What a node of a commit became the last time. A node in which nothing changed stays the same object. */
  private readonly last = new WeakMap<Saved, Saved>()
  constructor(private readonly players: () => readonly string[]) {}

  /** This commit, as far as they may know it. */
  at(view: View<unknown>): Known {
    const players = this.players(), known = this.known.get(view)
    if (known && known.for.length === players.length && known.for.every((id, i) => id === players[i])) return known
    const audience = audienceOf(view), { there, freed } = audience, those = [...players]
    const has = (id: number) => among(those, whoKnows(audience, id))
    // Who only asks whether they know a node, as for each signal, does not need the rest.
    let root: Saved | undefined
    const made: Known = {
      for: those, has, sees: (id, cell) => among(those, audience.cells.get(id)?.get(cell)),
      land: ({ id, parts, cells }) => {
        const own = audience.lands.get(id)
        return own ? this.ground(id, own, those) : cells[(parts.get(landPart) as LandPart).cell.at] as Land
      },
      root: () => root ??= this.cut(view.image.root, those, audience, has),
      gone: () => [...freed, ...[...there.keys()].filter(id => !has(id))]
    }
    this.known.set(view, made)
    return made
  }

  private cut(saved: Saved, players: readonly string[], audience: Audience, has: (id: number) => boolean): Saved {
    const how = opennessOf(saved, audience)
    if (how === "open") return saved
    const hidden = audience.cells.get(saved.id), land = audience.lands.get(saved.id)
    const make = (last?: Saved): Saved => {
      const cells = saved.type === worldKey ? saved.cells : saved.cells.map((value, at) => land?.cell === at ? this.ground(saved.id, land, players) :
        among(players, hidden?.get(at)) ? this.bare(value, has) : unseen)
      const children = (how === "group" ? membersOf(saved, audience).for(players) : saved.children)
        .map(child => this.cut(child, players, audience, has))
      const props = saved.born ? this.bare(saved.props, has) : saved.props
      const same = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && a.every((one, i) => one === b[i])
      // Whoever knows all of it is told the same as others who do.
      for (const one of [saved, last]) if (one && one.props === props && same(one.cells, cells) && same(one.children, children)) return one
      return Object.freeze({ ...saved, props, cells: Object.freeze(cells), children: Object.freeze(children) })
    }
    if (how === "apart") {
      const apart = apartOf(saved, audience), see = () => way(saved, apart.parts.map(who => among(players, who) ? 1 : 0).join(""), make)
      return players.length > 0 && players.every(id => apart.names.has(id)) ? see() : apart.rest ??= see()
    }
    const now = make(this.last.get(saved))
    this.last.set(saved, now)
    return now
  }

  /** A land as they know it: the ground that they saw last where they may not know what it is now. */
  private ground(node: number, { tick, first, now, who, due }: Ground, players: readonly string[]): Land {
    const all = players.join(), before = this.lands.get(node), seen = before?.players === all && before.tick <= tick ? before : undefined
    const { told } = seen ?? { told: first }, since = seen?.tick ?? -Infinity
    const knows = (tile: number) => among(players, who(tile))
    const tiles = () => {
      const changed = differing(now, first), turn = due.get(since) ?? new Sorted(changed.filter(tile => isDue(tile, since, tick)), who)
      due.set(since, turn)
      return new Set([
        // What has changed is asked about at once.
        ...differing(now, seen?.now ?? first).filter(knows), ...turn.for(players),
        // A tile can be as it was at first again.
        ...differing(told, first).filter(tile => isDue(tile, since, tick) && sameAt(now, first, tile) && knows(tile))
      ].filter(tile => !sameAt(now, told, tile)))
    }
    const more = told === now ? none : [...tiles()], next = more.length === 0 ? told : mixed(told, now, more)
    const made = differing(next, now).length === 0 ? now : next
    if (!before || before.players !== all || before.tick <= tick) this.lands.set(node, { players: all, tick, now, told: made })
    return made
  }

  /**
   * How players steer of whom these know every branch and every node that asks for it. Somebody who knows only a part of
   * that would learn by it what the hidden part does.
   */
  steers(view: View<unknown>, held: State["held"]): ReadonlyMap<string, readonly number[]> {
    if (!held) return new Map()
    const audience = audienceOf(view), own = this.players()
    if (audience.steering?.held !== held) {
      const whole = new Map<string, Knowers>(), narrow = (player: string, node: number) =>
        void whole.set(player, both(whole.get(player) ?? "everybody", whoKnows(audience, node)))
      for (const [player, node] of audience.branches) if (held.has(player)) narrow(player, node)
      for (const [player, { by }] of held) for (const node of by) narrow(player, node)
      audience.steering = {
        held, sorted: new Sorted(Array.from(held, ([player, { now }]) => [player, now] as const), ([player]) => whole.get(player) ?? "everybody")
      }
    }
    return new Map(audience.steering.sorted.for(own).filter(([player]) => !own.includes(player)))
  }

  /** A value as those see it who know these nodes. It comes out as the same object for as long as those are the same. */
  bare<A>(value: A, has: (id: number) => boolean): A {
    const all = refsIn(value)
    return all.length === 0 ? value : way(value as object, all.map(id => has(id) ? 1 : 0).join(""), () => without(value, has))
  }

  /**
   * What was said in the tick that led from one commit to the next, as they hear it, or nothing. They hear a node that they
   * know now, and one that ended in this tick when they knew it before.
   */
  hear<A>(before: View<unknown> | undefined, now: View<unknown>, { by, known }: Speaking, value: A): { readonly of: A } | undefined {
    const here = this.at(now), { there } = audienceOf(now)
    const has = (id: number) => there.has(id) ? here.has(id) : before !== undefined && this.at(before).has(id)
    if (known ? !among(this.players(), known) : !has(by)) return undefined
    // Something that touches a node, and that they may not know of, is nothing they feel either.
    if (typeof value === "object" && value !== null && isRef(value) && !has(value.node)) return undefined
    return { of: without(value, has) }
  }
  /** The same for a signal. */
  heard(before: View<unknown> | undefined, now: View<unknown>, echo: Echo): readonly Echo[] {
    const said = this.hear(before, now, { by: echo.by }, echo.value)
    return said ? [said.of === echo.value ? echo : { ...echo, value: said.of }] : []
  }
}

/** The same as commits, for views that read them on this machine. */
export class Part extends Sight {
  private readonly made = new WeakMap<Known, View<unknown>>()
  private tree: Tree | undefined

  of(view: View<unknown>): View<unknown> {
    const known = this.at(view), found = this.made.get(known)
    if (found) return found
    const { image } = view, tree = this.tree ??= view.tree.second(image, true)
    const part: Image = Object.freeze({
      tick: image.tick, dt: image.dt, next: 0, random: 0, players: image.players, root: known.root(),
      servers: Object.freeze(Object.fromEntries(Object.entries(image.servers).map(([name, value]) =>
        [name, view.tree.servers.get(name)?.without?.(value, known.gone()) ?? value])))
    })
    const made = new View<unknown>(tree, part)
    // Most questions are about the newest commit, so that is where the tree stands.
    if (!tree.at || tree.at.image.tick <= part.tick) {
      tree.at = undefined
      tree.restore(part)
      tree.at = made
    }
    this.made.set(known, made)
    return made
  }
}
