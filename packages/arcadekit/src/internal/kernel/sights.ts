/**
 * Which views draw the children of one node.
 *
 * A scene can be on screen more than once: a race and its overview, or a track with a scoreboard beside it. Every one
 * of those views may place local children of its own, so the commit has to ask them all, and it asks each only about
 * the members it draws.
 */
import type { Child, Placement, Sight } from "./records.js"

/** One entry of `children`, or one member of it when the view named a key. */
const slotOf = (name: string, key: string | undefined) => key === undefined ? name : `${name}\0${key}`

/** Note that a view draws a child here, beside whatever else already draws it. */
export function draw(drawn: Map<string, Sight>, name: string, key: unknown, view: Sight): void {
  const slot = slotOf(name, key === undefined ? undefined : String(key))
  drawn.set(slot, together(drawn.get(slot), view))
}

/** Add what another view of the same node said. */
export function merge(drawn: Map<string, Sight>, more: ReadonlyMap<string, Sight>): void {
  for (const [slot, view] of more) drawn.set(slot, together(drawn.get(slot), view))
}

/** The view of one child: the one that named its key, or the one that named only the entry it came from. */
export const sightOf = (
  drawn: ReadonlyMap<string, Sight> | undefined, name: string | undefined, key: string | null | undefined
): Sight | undefined =>
  drawn === undefined || name === undefined ? undefined
    : (key == null ? undefined : drawn.get(slotOf(name, key))) ?? drawn.get(name)

/** Two views of one node, asked as one. A local child both of them place is one child with both of its views. */
function together(one: Sight | undefined, other: Sight): Sight {
  if (one === undefined || one === other) return other
  const surface = one.surface ?? other.surface
  return {
    scene: other.scene,
    ...(surface && { surface }),
    place(at): Placement {
      const first = one.place(at), second = other.place(at)
      const drawn = new Map(first.drawn)
      merge(drawn, second.drawn)
      const surface = first.surface ?? second.surface
      return { drawn, placed: shared(first.placed, second.placed), ...(surface && { surface }) }
    }
  }
}

/** The local children of two views of one node, each child once. */
export function shared(first: readonly Child[], second: readonly Child[]): Child[] {
  const placed = [...first]
  for (const child of second) {
    const at = first.findIndex(it => it.scene === child.scene && it.key === child.key)
    const same = first[at]
    if (same === undefined) placed.push(child)
    else if (child.view !== undefined) placed[at] = { ...same, view: together(same.view, child.view) }
  }
  return placed
}
