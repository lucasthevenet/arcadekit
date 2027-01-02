/**
 * The cursors of the menus that a page shows in HTML. A node owns each one: where it is, and what it may stop at. Keys and
 * gamepads move it in the order of a tick. The elements of a view say with a mark what they are for it, and the browser's
 * focus goes where it goes.
 */
import * as Effect from "effect/Effect"
import * as Equal from "effect/Equal"
import { connect, type Current, type Deferred, type Making, type OnPage, type Wiring } from "../../Node.js"
import type { Id as SeatId } from "../../Seat.js"
import type { IdsOf } from "../../input/actions.js"
import type { EachListens } from "../../input/controls.js"
import { cellOf, type Heard, signalOf } from "../node/cell.js"
import { captured, pressed, pressedAny } from "../node/controls.js"
import { Channel, type Live, making, pathOf, type Run, within } from "../node/tree.js"
import { hostOf } from "./host.js"
import { Keys } from "./hands.js"
import { seatOf } from "./seats.js"

/** The attribute of an element that stands for an item, which says of which cursor. */
export const itemMark = "data-arcadekit-item"
/** The attribute of one that a click goes to before a second click chooses it. */
export const firstMark = "data-arcadekit-first"

/**
 * What a cursor may stop at now, from the top down. An item by itself is a row of its own. A list is a row of several, from
 * the left to the right. What is left out, the player cannot use now.
 */
export type Rows<Id extends string> = readonly (Id | readonly Id[])[]

/** The cursor of one menu. Every way to use the menu goes through it. */
export interface Cursor<in out Id extends string> {
  /** The item it is at. Nothing, while there are no items. */
  readonly at: Effect.Effect<Id | undefined>
  /** It is at another item: the player or `go` went there, or the one it was at is gone and this one took its place. */
  readonly moved: Heard<Id>
  /**
   * The player chose an item, with `Keys.Accept`, a click, a tap or a screen reader. The cursor is there already. It says
   * whose key it was. A click is one of the seat whose branch this is in, or else of the first one.
   */
  readonly chosen: Heard<{ readonly id: Id; readonly by: SeatId }>
  /** `Keys.Left` or `Keys.Right` on an item that has its row for itself, or `turn`. The cursor is there already. */
  readonly turned: Heard<{ readonly id: Id; readonly way: -1 | 1 }>
  /** Go to an item. Nothing happens when it cannot be used now. */
  readonly go: (id: Id) => Effect.Effect<void>
  /** Go to an item and choose it. */
  readonly choose: (id: Id) => Effect.Effect<void>
  /** Go to an item and turn it, such as from a button for less in its row. */
  readonly turn: (id: Id, way: -1 | 1) => Effect.Effect<void>
  readonly "~arcadekit/UI/Cursor": Inner
}

interface Stand {
  readonly id: string | undefined
  readonly row: number
  /** The one in which it goes up and down. A shorter row on the way does not change it. */
  readonly column: number
}
interface Items {
  readonly rows: readonly (readonly string[])[]
  readonly usable: ReadonlySet<string>
}
export interface Now extends Items {
  readonly at: Stand | undefined
}
/** What the page needs of a cursor. */
interface Inner {
  readonly node: Live
  readonly now: () => Now
  /** What an element of an item does with it. */
  readonly go: (id: any) => Run
  readonly choose: (id: any) => Run
}
/** What used a cursor: a key or a gamepad, an element of an item, or the game itself. */
type Means = "key" | "element" | "game"

function itemsOf(node: Live, all: Rows<string>): Items {
  const rows = all.map(row => typeof row === "string" ? [row] : row).filter(row => row.length > 0), usable = new Set<string>()
  for (const id of rows.flat()) {
    if (usable.has(id)) throw new TypeError(`${pathOf(node)} has a cursor with two items ${JSON.stringify(id)}. Give each one an id of its own`)
    usable.add(id)
  }
  return { rows, usable }
}

const near = (at: number, { length }: { readonly length: number }) => Math.min(at, length - 1)

/** Where an item is now, or what took its place once it is gone. */
function stood(rows: Items["rows"], was: Stand): Stand | undefined {
  const own = rows.findIndex(items => items.includes(was.id!)), row = own < 0 ? near(was.row, rows) : own, items = rows[row]
  if (!items) return undefined
  const beside = near(was.column, items), at = own < 0 ? beside : items.indexOf(was.id!)
  return { id: items[at], row, column: at === beside ? was.column : at }
}

/** The player of the branch it is in. A menu that is in none is for everybody, as is any on a page with one seat. */
const playerOf = (node: Live) => hostOf(node).seats.length === 1 ? undefined : seatOf(node)?.toString()

export const mark = (node: Live, id: string) => JSON.stringify([node.id, id])

export const cursor = <const Id extends string, R = never>(
  items: Rows<Id> | Effect.Effect<Rows<Id>, never, R>, { start }: { readonly start?: NoInfer<Id> | undefined } = {}
): Effect.Effect<Cursor<Id>, never, Making | Current | OnPage | Wiring | Deferred<R> | EachListens<IdsOf<typeof Keys>>> => Effect.gen(function*() {
  const node = yield* making("UI.cursor"), { cursors, seats } = hostOf(node), own = (seatOf(node) ?? seats[0]) as SeatId
  /** Nothing, until there was an item to be at. */
  const stand = cellOf<Stand | undefined>(node, undefined)
  const heard = <A>() => signalOf<A>(new Channel({ node, at: node.signals++ }))
  const moved = heard<Id>(), chosen = heard<{ readonly id: Id; readonly by: SeatId }>(), turned = heard<{ readonly id: Id; readonly way: -1 | 1 }>()
  const all = Effect.isEffect(items) ? Effect.map(items as Run<Rows<Id>>, all => itemsOf(node, all)) : Effect.succeed(itemsOf(node, items))
  const now = Effect.zipWith(all, stand.get, (all, was) => ({ ...all, was, at: stood(all.rows, was ?? { id: start, row: 0, column: 0 }) }))
  /** Go there, and then do what comes of it. */
  const reach = (to: Stand, means: Means, then: Run = Effect.void) => Effect.gen(function*() {
    const { at, was = at } = yield* now
    yield* stand.set(to)
    cursors.touch(node, means)
    if (was?.id !== to.id) yield* moved.emit(to.id as Id)
    yield* then
  })
  const to = (id: Id, means: Means, then?: Run) => within(node, () => Effect.flatMap(now, ({ rows, usable }) =>
    usable.has(id) ? reach(stood(rows, { id, row: 0, column: 0 })!, means, then) : Effect.void)) as Effect.Effect<void>
  const go = (means: Means) => (id: Id) => to(id, means)
  const choose = (means: Means) => (id: Id) => to(id, means, chosen.emit({ id, by: own }))

  type Does = (at: Stand, rows: Items["rows"], by: SeatId) => Run
  const on = (action: typeof Keys[keyof typeof Keys], does: Does) => {
    const press = playerOf(node) === undefined ? pressedAny(action, Number) : pressed(action, playerOf)
    return connect(press as Effect.Effect<Heard<{ readonly by?: SeatId }>>, ({ by = own }) =>
      Effect.flatMap(now, ({ at, rows }) => at ? does(at, rows, by) : Effect.void))
  }
  const down = (way: -1 | 1): Does => ({ row, column }, rows) => {
    const next = (row + way + rows.length) % rows.length, items = rows[next]!
    return reach({ id: items[near(column, items)], row: next, column }, "key")
  }
  const along = (way: -1 | 1): Does => (at, rows) => {
    const items = rows[at.row]!, next = (near(at.column, items) + way + items.length) % items.length
    return items.length === 1 ? reach(at, "key", turned.emit({ id: at.id as Id, way })) : reach({ id: items[next], row: at.row, column: next }, "key")
  }
  // The keys are for the newest menu, and not for the game behind it.
  yield* captured([Keys], playerOf)
  yield* on(Keys.Up, down(-1))
  yield* on(Keys.Down, down(1))
  yield* on(Keys.Left, along(-1))
  yield* on(Keys.Right, along(1))
  yield* on(Keys.Accept, (at, _, by) => reach(at, "key", chosen.emit({ id: at.id as Id, by })))
  // The items are not its own, so any of them can go at any time, also while the time of the node stands still.
  node.processes.push(Effect.flatMap(now, ({ at, was }) => !at || Equal.equals(at, was) ? Effect.void
    : Effect.andThen(stand.set(at), was && was.id !== at.id ? moved.emit(at.id as Id) : Effect.void)))
  const inner: Inner = { node, now: () => node.tree.read(node, () => now), go: go("element"), choose: choose("element") }
  cursors.add(inner)
  return {
    at: within(node, () => Effect.map(now, ({ at }) => at?.id)), moved, chosen, turned,
    go: go("game"), choose: choose("game"), turn: (id: Id, way: -1 | 1) => to(id, "game", turned.emit({ id, way })),
    "~arcadekit/UI/Cursor": inner
  }
}) as never

/** The cursors of a page, for the browser. */
export class Cursors {
  private readonly all = new Map<number, { readonly inner: Inner; touched: number }>()
  /** Counts every time that somebody used a cursor, or that one came. */
  private touches = 0
  /** What did so since the focus of the browser went to the cursor last. */
  fresh: Means | undefined

  add(inner: Inner) {
    const { node } = inner
    if (this.all.has(node.id)) throw new TypeError(`${pathOf(node)} has a cursor already. Put all items into one, or give a part of the menu a node of its own`)
    this.all.set(node.id, { inner, touched: 0 })
    node.undo.push(() => this.all.delete(node.id))
    this.touch(node, "game")
  }
  touch(node: Live, means: Means) {
    const found = this.all.get(node.id)
    if (found) found.touched = ++this.touches
    // What the game does with it may come of a key.
    if (means === "game") this.fresh ??= means
    else {
      this.fresh = means
      hostOf(node).hands.used = true
    }
  }
  /** Whether a node has one, and so uses `Keys` itself. */
  has(node: Live) {
    return this.all.has(node.id)
  }
  /** What an element of an item asks for. The cursor can be gone by then. */
  use(node: number, what: "go" | "choose", id: string): Run | undefined {
    return this.all.get(node)?.inner[what](id)
  }
  /** The mark of the item that the focus belongs to: that of the cursor used last, among those that get their keys. */
  front(): string | undefined {
    const [front] = [...this.all.values()].filter(({ inner: { node } }) => {
      const player = playerOf(node), players = player === undefined ? hostOf(node).seats.map(String) : [player]
      return players.some(player => Object.values(Keys).some(({ id }) => node.tree.hears(node, player, id)))
    }).toSorted((a, b) => b.touched - a.touched)
    const at = front?.inner.now().at
    return at && mark(front!.inner.node, at.id!)
  }
}
