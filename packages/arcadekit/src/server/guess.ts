/** What a page thinks of the ticks that its room has not told it of, and whether it was right. */
import * as Equal from "effect/Equal"
import { equal } from "../internal/kernel/bytes.js"
import { unseen } from "../internal/node/known.js"
import { isWorld } from "../internal/node/look.js"
import type { Area } from "../internal/node/missing.js"
import { differing, Value } from "../land/value.js"
import type { Image, Owner, Saved, Tree, View } from "../internal/node/tree.js"

/** How others steer whom the room tells of, by their slot: where each of the shared actions stands. */
export type Steers = ReadonlyMap<number, readonly number[]>

/** One tick that the page ran by itself. */
export interface Guess {
  readonly view: View<unknown>
  /** What it took the others to do in it. */
  readonly steers: Steers
  /** Where something was missing. */
  readonly missing: readonly Area[]
}

const isPlain = (value: object) => {
  const made = Object.getPrototypeOf(value) as unknown
  return made === Object.prototype || made === null || Array.isArray(value)
}
/** How far apart two numbers of the solver can be and nobody sees it. Ids and what somebody counts are whole, and those are exact. */
const least = 1e-6
/** The same for large numbers, of which some are no places but money. */
const most = 1e-3
/** Whether two values are the same. With `loose` they may have any two fractions, such as where something is. */
function alike(a: unknown, b: unknown, loose = false): boolean {
  if (Object.is(a, b)) return true
  if (typeof a === "number" && typeof b === "number") {
    // Nobody can tell 0 from -0, and the room does not say which one it is.
    return a === b || !(Number.isInteger(a) && Number.isInteger(b)) &&
      (loose || Math.abs(a - b) <= Math.min(most, least * Math.max(1, Math.abs(a))))
  }
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null || a === unseen || b === unseen) return false
  // To compare the names of two lands would take all of their heights.
  if (a instanceof Value && b instanceof Value) return differing(a, b).length === 0
  if (!isPlain(a) || !isPlain(b)) return Equal.equals(a, b)
  const names = Object.keys(a)
  return Array.isArray(a) === Array.isArray(b) && names.length === Object.keys(b).length &&
    names.every(name => Object.hasOwn(b, name) && alike(a[name as never], b[name as never], loose))
}

/** What was found to be the same before. Most nodes do not change in a tick. */
const proven = new WeakMap<Saved, Saved>()
function sameNode(tree: Tree, told: Saved, guessed: Saved): boolean {
  if (told === guessed || proven.get(told) === guessed) return true
  const same = told.id === guessed.id && told.type === guessed.type && told.freed === guessed.freed &&
    told.cells.length === guessed.cells.length && told.children.length === guessed.children.length &&
    alike(told.props, guessed.props) && told.cells.every((cell, at) => {
      const other = guessed.cells[at]
      if (cell === other) return true
      const node = tree.holding(told.id)!
      if (!isWorld(node)) return alike(cell, other)
      // A world has an order of its own, so what counts is how it is written.
      const { encode } = node.codecs[at]!
      return equal(encode(cell), encode(other))
    }) && told.children.every((child, at) => sameNode(tree, child, guessed.children[at]!))
  if (same) proven.set(told, guessed)
  return same
}

/** Whether the page was right about a tick that the room has told of. */
export const right = (told: View<unknown>, guessed: View<unknown>) =>
  equal(told.image.players, guessed.image.players) && sameNode(told.tree, told.image.root, guessed.image.root)

const find = (saved: Saved, id: number): Saved | undefined => {
  if (saved.id === id) return saved
  for (const child of saved.children) {
    const found = find(child, id)
    if (found) return found
  }
  return undefined
}

/**
 * The node that the page thought would come, when the room tells of one that joined this group. Where something is may be
 * a little off. `is` leaves out those that the page has already.
 */
export const foreseen = (
  { root }: Image, group: number, { type, props, owner }: { readonly type: string; readonly props: unknown; readonly owner: Owner | undefined },
  is: (saved: Saved) => boolean
): Saved | undefined => find(root, group)?.children.find(it =>
  it.type === type && it.owner?.id === owner?.id && is(it) && alike(it.props, props, true))
