/**
 * The part of a game that some players may know.
 *
 * Who may know something follows from a commit alone. So nothing of it is saved, and a page that goes back in time finds
 * the same. A part is a commit of its own: it lacks the nodes that are hidden, and has {@link unseen} in the place of a
 * hidden value. A second tree stands at it, and views read that one as they read any other commit.
 */
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import type { unknown } from "../errors.js"
import type { State } from "../kernel/records.js"
import { type Hidden, unseen } from "./known.js"
import { worldKey } from "./look.js"
import { type Echo, type Image, least, type Live, type Run, type Saved, type Tree, View, within } from "./tree.js"

/** The players who may know something, by id. */
export type Knowers = "everybody" | ReadonlySet<string>

const nobody: Knowers = new Set()

/** Who may know what is hidden in one commit. Of all else it says nothing. */
interface Audience {
  /** The nodes that say who may know them, by id. Who may know a node also has to know what holds it. */
  readonly nodes: ReadonlyMap<number, Knowers>
  /** The cells that do, by the id of their node and by their place in it. */
  readonly cells: ReadonlyMap<number, ReadonlyMap<number, Knowers>>
  /** The nodes that have not ended, and those that have and are still held by the node that added them. */
  readonly there: ReadonlySet<number>
  readonly freed: readonly number[]
}

const knowers = (players: unknown): Knowers => players === "everybody" ? players : new Set(players as Iterable<string>)
/** Whom `who` of a node names right now. */
export const named = (node: Live, who: Hidden["who"]): Run<Knowers> =>
  Effect.map(node.tree.asking(within(node, () => who as Run<unknown>)), knowers)

const audiences = new WeakMap<View<unknown>, Audience>()
function audienceOf(view: View<unknown>): Audience {
  const found = audiences.get(view)
  if (found) return found
  const tree = view.tree.lease(view), nodes = new Map<number, Knowers>(), cells = new Map<number, Map<number, Knowers>>()
  const asks: Run[] = [], there = new Set<number>(), freed: number[] = []
  const visit = (node: Live) => {
    if (node.freed) freed.push(node.id)
    else there.add(node.id)
    for (const { cell, who } of node.hidden) {
      const put = (players: Knowers) => {
        if (cell === undefined) nodes.set(node.id, players)
        else cells.set(node.id, (cells.get(node.id) ?? new Map<number, Knowers>()).set(cell, players))
      }
      // A node that has ended answers nothing more, and its parent still offers what it was.
      if (node.freed) put(nobody)
      else asks.push(Effect.map(named(node, who), put))
    }
    node.children.forEach(visit)
  }
  visit(tree.root)
  tree.now(Effect.forEach(asks, ask => ask, { discard: true }))
  const made = { nodes, cells, there, freed }
  audiences.set(view, made)
  return made
}

// ---------------------------------------------------------------------------------------------------------------------
// References
// ---------------------------------------------------------------------------------------------------------------------

/** What `Node.self` of a node that is not known turns into. No node has this number, so it is found nowhere. */
const nowhere = Object.freeze({ node: 0 })

/** Whether a value is `Node.self` of a node in a game with secrets. A small number is something else of the game. */
export const isRef = (value: object): value is { readonly node: number } =>
  "node" in value && Number.isSafeInteger(value.node) && value.node as number >= least && Object.keys(value).length === 1

const refs = new WeakMap<object, readonly number[]>()
/** The nodes that a value refers to. A value never changes, so it is searched once. */
function refsIn(value: unknown): readonly number[] {
  if (typeof value !== "object" || value === null) return []
  const known = refs.get(value)
  if (known) return known
  // What refers to itself is not searched again.
  refs.set(value, [])
  const found = isRef(value) ? [value.node] : Object.values(value).flatMap(refsIn)
  refs.set(value, found)
  return found
}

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

const open = new WeakMap<Saved, boolean>()
/**
 * Whether everybody who knows a node sees it and all below it as it is. Most of a game is like that, such as its walls, so
 * nobody has to look at it for each player. What a node hides is said when it is made, so this never changes.
 */
function isOpen(saved: Saved, audience: Audience): boolean {
  const known = open.get(saved)
  if (known !== undefined) return known
  const own = !saved.freed && !audience.nodes.has(saved.id) && !audience.cells.has(saved.id) &&
    (saved.type === worldKey || saved.cells.every(value => refsIn(value).length === 0)) && refsIn(saved.props).length === 0
  // Each child is asked, so that the next commit finds the answer for those that stay.
  const made = saved.children.filter(child => !isOpen(child, audience)).length === 0 && own
  open.set(saved, made)
  return made
}

const owned = new WeakMap<Saved, readonly (readonly [player: string, node: number])[]>()
/** The branches of all players below a node. A node in which nothing changed is searched once. */
function branchesIn(saved: Saved): readonly (readonly [player: string, node: number])[] {
  const known = owned.get(saved)
  if (known) return known
  const own: readonly (readonly [string, number])[] = saved.owner && !saved.freed ? [[saved.owner.id, saved.id]] : []
  const all = [...own, ...saved.children.flatMap(branchesIn)]
  owned.set(saved, all)
  return all
}

/** Whether all of these players are among those who may know something. */
const among = (players: readonly string[], who: Knowers = "everybody") =>
  who === "everybody" || players.length > 0 && players.every(id => who.has(id))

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

/** The nodes of one commit that some players may know, with what they may know of each. */
export interface Known {
  readonly for: readonly string[]
  readonly root: Saved
  /** Whether a node is in it, by its id. */
  readonly has: (id: number) => boolean
  /** The ids of the nodes that are not. */
  readonly gone: ReadonlySet<number>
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
  /** What a node of a commit became the last time. A node in which nothing changed stays the same object. */
  private readonly last = new WeakMap<Saved, Saved>()
  private readonly changed = new WeakMap<object, { readonly has: string; readonly to: unknown }>()
  constructor(private readonly players: () => readonly string[]) {}

  /** This commit, as far as they may know it. */
  at(view: View<unknown>): Known {
    const players = this.players(), known = this.known.get(view)
    if (known && known.for.length === players.length && known.for.every((id, i) => id === players[i])) return known
    const audience = audienceOf(view), { root } = view.image, gone = new Set(audience.freed)
    const has = (id: number) => audience.there.has(id) && !gone.has(id)
    const hide = (saved: Saved) => {
      gone.add(saved.id)
      saved.children.forEach(hide)
    }
    const walk = (saved: Saved) => {
      if (saved.freed || !among(players, audience.nodes.get(saved.id))) hide(saved)
      else if (!isOpen(saved, audience)) saved.children.forEach(walk)
    }
    walk(root)
    const made = { for: [...players], root: this.cut(root, players, audience, has), has, gone }
    this.known.set(view, made)
    return made
  }

  private cut(saved: Saved, players: readonly string[], audience: Audience, has: (id: number) => boolean): Saved {
    if (isOpen(saved, audience)) return saved
    const hidden = audience.cells.get(saved.id)
    const cells = saved.type === worldKey ? saved.cells : saved.cells.map((value, at) =>
      among(players, hidden?.get(at)) ? this.bare(value, has) : unseen)
    // What `make` adds is still there when it has ended, and who knows its parent knows that.
    const children = saved.children.filter(child => child.freed || has(child.id)).map(child => this.cut(child, players, audience, has))
    const props = saved.born ? this.bare(saved.props, has) : saved.props, last = this.last.get(saved)
    const same = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && a.every((one, i) => one === b[i])
    if (last && last.props === props && same(last.cells, cells) && same(last.children, children)) return last
    const now = Object.freeze({ ...saved, props, cells: Object.freeze(cells), children: Object.freeze(children) })
    this.last.set(saved, now)
    return now
  }

  /**
   * How players steer of whom these know every branch and every node that asks for it. Somebody who knows only a part of
   * that would learn by it what the hidden part does.
   */
  steers(view: View<unknown>, held: State["held"]): ReadonlyMap<string, readonly number[]> {
    if (!held) return new Map()
    const { has } = this.at(view), own = this.players(), whole = new Map<string, boolean>()
    for (const [player, node] of branchesIn(view.image.root)) whole.set(player, whole.get(player) !== false && has(node))
    return new Map([...held].flatMap(([player, { now, by }]) =>
      whole.get(player) !== false && by.every(has) && !own.includes(player) ? [[player, now] as const] : []))
  }

  /** A value as those see it who know these nodes. It comes out as the same object for as long as those are the same. */
  bare<A>(value: A, has: (id: number) => boolean): A {
    const all = refsIn(value)
    if (all.length === 0) return value
    const those = all.map(id => has(id) ? 1 : 0).join(""), known = this.changed.get(value as object)
    if (known?.has === those) return known.to as A
    const to = without(value, has)
    this.changed.set(value as object, { has: those, to })
    return to
  }

  /**
   * What was said in the tick that led from one commit to the next, as they hear it, or nothing. They hear a node that they
   * know now, and one that ended in this tick when they knew it before.
   */
  hear<A>(before: View<unknown> | undefined, now: View<unknown>, { by, known }: Speaking, value: A): { readonly of: A } | undefined {
    const here = this.at(now), { there } = audienceOf(now)
    const has = (id: number) => here.has(id) || !there.has(id) && before !== undefined && this.at(before).has(id)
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
      tick: image.tick, dt: image.dt, next: 0, random: 0, players: image.players, root: known.root,
      servers: Object.freeze(Object.fromEntries(Object.entries(image.servers).map(([name, value]) =>
        [name, view.tree.servers.get(name)?.without?.(value, [...known.gone]) ?? value])))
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
