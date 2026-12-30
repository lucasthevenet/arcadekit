/** Which node of one commit is the same as one of another commit. */
import type { Saved } from "../node/tree.js"

/** What makes a node of a commit the one it is: the nearest node that joined a group, and the ones that holds. */
export interface Origin {
  readonly saved: Saved
  readonly above: Origin | undefined
}
/** A node of a commit, with what makes it the one it is. */
export interface Origined {
  readonly saved: Saved
  readonly origin: Origin
}

const same = (a: Origin | undefined, b: Origin | undefined): boolean => {
  if (a === b) return true
  if (!a || !b) return false
  const one = a.saved, two = b.saved
  return (one === two || one.type === two.type && one.owner?.id === two.owner?.id && one.born!.tick === two.born!.tick && one.born!.random === two.born!.random
    && (one.props === two.props || JSON.stringify(one.props) === JSON.stringify(two.props))) && same(a.above, b.above)
}
/**
 * Whether two commits have the same game node here. Its number is no part of that: when a correction adds a node before
 * this one, all later ones get another number. Within what was made together the numbers always have the same distance.
 */
export const alike = (a: Origined, b: Origined): boolean =>
  a.saved.type === b.saved.type && a.saved.id - a.origin.saved.id === b.saved.id - b.origin.saved.id && same(a.origin, b.origin)
