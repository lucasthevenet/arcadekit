/** Where a tree has the ids of its nodes and its random numbers from. */
import { draw, hash } from "../kernel/records.js"
import type { Live, Tree } from "./tree.js"

export interface Source {
  /** Set when nobody can work out its ids and numbers from those that they have seen. */
  readonly secret?: true | undefined
  /** Whether a node that is made later has a greater id. */
  readonly ordered: boolean
  /** Which of several nodes goes first, as a number that everybody may know. */
  readonly rank: (node: Live, key: string) => number
  /** The id of a node that is about to be made. `known` is the one it had, if it is a member that is made again. */
  readonly identify: (parent: Live | undefined, known: number | undefined) => number
  /** The next random number, from 0 up to 1. */
  readonly draw: () => number
  /** Draws of their own for a key of a node, which begin anew in each tick. */
  readonly stream: (node: Live, key: string) => () => number
  /** A tick begins, or the tree goes to another commit. What the source remembers of the tick before is over. */
  readonly begin: () => void
}

/**
 * Counts the nodes, and draws one number after another. Where both are is part of the state of the match, so every machine
 * and every replay gets the same.
 */
export function counted(tree: Tree): Source {
  /** What the random numbers of the game began with. */
  const seed = tree.random
  return {
    ordered: true,
    rank: ({ id }) => id,
    identify: () => tree.next,
    draw() {
      const [value, state] = draw(tree.random)
      tree.random = state
      return value
    },
    stream(node, key) {
      let state = hash(`${seed}/${node.id}/${tree.tick}/${key}`)
      return () => {
        const [value, next] = draw(state)
        state = next
        return value
      }
    },
    begin() {}
  }
}
