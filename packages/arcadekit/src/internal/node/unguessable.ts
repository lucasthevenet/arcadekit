/** The ids and the random numbers of a game with `authority: "server"`. */
import { type Secret, Use } from "../secret.js"
import type { Source } from "./source.js"
import { least, type Live, type Tree } from "./tree.js"

export const unguessable = (secret: Secret) => (tree: Tree): Source => {
  /** What each node draws in this tick, by its id. So no draw says how many there were before it. */
  const drawing = new Map<number, () => number>()
  /** How many nodes each node added to each group in this tick, for the same reason. */
  const adding = new Map<Live, Map<number, number>>()
  /** What runs now, by its id. While a node is made, it is that node, whoever asked for it, so it can be made again. */
  const actorOf = () => tree.maker ?? tree.running?.id ?? 0
  /** Two nodes have the same number about once in 2 ** 53 times, and one in 2 ** 21 is too small. */
  const unused = (number: (turn: number) => number) => {
    let turn = 0, id = number(turn)
    while (id < least || tree.byId.has(id)) id = number(++turn)
    return id
  }
  const stream: Source["stream"] = (node, key) => secret.draws(Use.world, [node.id, tree.tick], key)
  return {
    secret: true,
    ordered: false,
    // The id says nothing of when the node was made, but it is a name for the node. So it is drawn who goes first.
    rank: (node, key) => Math.floor(stream(node, key)() * 2 ** 32),
    identify(parent, known) {
      // Everybody knows the root.
      if (!parent) return 1
      if (!parent.join) return unused(turn => secret.number(Use.child, parent.id, parent.children.length, turn))
      if (known !== undefined) return known
      const actor = actorOf(), counts = adding.get(parent) ?? new Map<number, number>(), before = counts.get(actor) ?? 0
      adding.set(parent, counts.set(actor, before + 1))
      return unused(turn => secret.number(Use.member, parent.id, tree.tick, actor, before, turn))
    },
    draw() {
      const actor = actorOf(), found = drawing.get(actor) ?? secret.draws(Use.tick, [actor, tree.tick])
      drawing.set(actor, found)
      return found()
    },
    stream,
    begin() {
      drawing.clear()
      adding.clear()
    }
  }
}
