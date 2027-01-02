/**
 * What a commit has for the viewers of a match, read and encoded once for all of them. What is different for each of them,
 * such as who knows of a node and by which number, is for their own publisher.
 */
import * as Effect from "effect/Effect"
import type * as Schema from "effect/Schema"
import { type Live, type Run, type Tree, type View } from "../internal/node/tree.js"
import { diff } from "../internal/values.js"
import { type Rule, ruleOf } from "./audience.js"
import type { Codec } from "./wire.js"

export type Fields = Readonly<Record<string, Schema.Json>>

/** One field as it was last read. */
interface Slot {
  value: unknown
  json: Schema.Json
}

/** Whether the same value is sure to hold the same as before. */
const settled = (value: unknown) => typeof value !== "object" || value === null || Object.isFrozen(value)

/** What is sent of one node. Nothing is read before a viewer wants it, because it may be that nobody does. */
class Page {
  private readonly slots = new Map<string, Slot>()
  /** The commit that each of the two was read from, and what it was. Nothing new is made while that stays the same. */
  private open: { at: View<unknown>; fields: Fields } | undefined
  private all: typeof this.open
  constructor(readonly codec: Codec) {}

  /** What a viewer gets to know of the node in this commit, if that has been read. */
  known(at: View<unknown>, mine: boolean): Fields | undefined {
    const { secrets } = this, known = mine && secrets ? this.all : this.open
    return known?.at === at ? known.fields : undefined
  }
  private get secrets() {
    return this.codec.all.length > this.codec.open.length
  }

  /** Read that. It is for the node to run. */
  read(node: Live, at: View<unknown>, mine: boolean): Run {
    const { codec, secrets, slots } = this, own = mine && secrets, last = own ? this.all : this.open
    const offered = node.shape!.of as Readonly<Record<string, unknown>>
    const fields = own ? codec.all : codec.open, values: unknown[] = []
    let i = 0
    return Effect.map(Effect.whileLoop({
      while: () => i < fields.length,
      body() {
        const { name } = fields[i]!, ask = offered[name]
        if (!Effect.isEffect(ask)) throw new TypeError(`${codec.key} offers no Effect for its field ${name}`)
        return ask as Run<unknown>
      },
      step(value) { values[i++] = value }
    }), () => {
      let same = last !== undefined
      for (const [i, { name, encode }] of fields.entries()) {
        const value = values[i], slot = slots.get(name)
        if (!slot) slots.set(name, { value, json: encode(value) })
        else if (slot.value !== value || !settled(value)) {
          const json = encode(value)
          slot.value = value
          if (diff(slot.json, json)) slot.json = json
        }
        same &&= last!.fields[name] === slots.get(name)!.json
      }
      const now = { at, fields: same ? last!.fields : Object.fromEntries(fields.map(({ name }) => [name, slots.get(name)!.json])) }
      if (own) this.all = now
      else this.open = now
    })
  }
}

/** A node that a viewer may be shown, or that says who is shown what is below it. */
export interface Stop {
  readonly live: Live
  /** The place of the nearest stop above it, or -1. */
  readonly above: number
  /** The place of the first stop after it that is not below it. */
  end: number
  /** The player in whose branch it is. */
  readonly owner: string | undefined
  readonly rule: Rule | undefined
  /** Nothing for a node that is on no list. */
  readonly page: Page | undefined
}

/** All of them in one commit, each before those below it. */
export interface Board {
  readonly tree: Tree
  readonly at: View<unknown>
  readonly stops: readonly Stop[]
}

/** Lay out the commits of any match for the contracts of one listing. */
export function boards(codecs: ReadonlyMap<string, Codec>): (at: View<unknown>, players: readonly { readonly id: string }[]) => Board {
  const last = new WeakMap<Tree, Board>()
  return (at, players) => {
    const tree = at.tree.lease(at), before = last.get(at.tree)
    // Somebody else may have taken that tree to another commit and back, which can make some of the nodes again.
    if (before?.at === at && before.tree === tree && before.stops.every(({ live }) => !live.freed)) return before
    const had = new Map(before?.stops.map(({ live, page }) => [live.id, page]))
    const stops: Stop[] = []
    const visit = (live: Live, above: number, around: string | undefined) => {
      if (live.freed) return
      const { kind } = live, codec = codecs.get(kind.key), rule = ruleOf(live), owner = live.owner?.id ?? around
      if (codec && kind.data !== codec.data) {
        throw new TypeError(`The game has a ${kind.key} that does not implement the listed contract. Make it with Node.implement(${kind.key}, …)`)
      }
      let place = above
      if (codec || rule) {
        const page = had.get(live.id)
        place = stops.push({ live, above, end: 0, owner, rule, page: page && page.codec === codec ? page : codec && new Page(codec) }) - 1
      }
      for (const child of live.children) visit(child, place, owner)
      if (place !== above) stops[place]!.end = stops.length
    }
    // All of a game for one player is in the branch of that player.
    visit(tree.root, -1, tree.solo ? players[0]?.id : undefined)
    const board = { tree, at, stops }
    last.set(at.tree, board)
    return board
  }
}
