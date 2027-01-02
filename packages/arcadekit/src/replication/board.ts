/**
 * What a commit has for the viewers of a match, read and encoded once for all of them. What is different for each of them,
 * such as who is shown a node and by which number, is for their own publisher.
 */
import * as Effect from "effect/Effect"
import type * as Schema from "effect/Schema"
import { type Live, type Run, type Tree, type View } from "../internal/node/tree.js"
import { diff } from "../internal/values.js"
import { type Synced, syncOf } from "./sync.js"
import type { Codec } from "./wire.js"

export type Said = Readonly<Record<string, Schema.Json>>

/** One field as it was last read. */
interface Slot {
  readonly value: unknown
  readonly json: Schema.Json
}

/** Whether the same value is sure to hold the same as before. */
const settled = (value: unknown) => typeof value !== "object" || value === null || Object.isFrozen(value)

/** What one synchronizer says. Nothing is read before a viewer wants it, because it may be that nobody does. */
class Page {
  private readonly slots: Slot[] = []
  private last: { readonly at: View<unknown>; readonly tick: number; readonly said: Said } | undefined
  constructor(readonly codec: Codec, readonly every: number) {}

  /** What it says in this commit, if that has been read. Between two looks for news it says what it did before. */
  known(at: View<unknown>, tick: number): Said | undefined {
    const { last, every } = this
    return last && (last.at === at || tick >= last.tick && Math.floor(tick / every) === Math.floor(last.tick / every)) ? last.said : undefined
  }

  /** Read that. It is for the node to run. */
  read(node: Live, at: View<unknown>, tick: number): Run {
    const { codec: { fields }, slots } = this, offered = node.shape!.of as Readonly<Record<string, Run<unknown>>>
    const before = this.last?.said
    let i = 0, same = before !== undefined
    return Effect.map(Effect.whileLoop({
      while: () => i < fields.length,
      body: () => offered[fields[i]!.name]!,
      step(value) {
        const { encode } = fields[i]!, slot = slots[i]
        if (!slot || slot.value !== value || !settled(value)) {
          const json = encode(value), moved = !slot || diff(slot.json, json)
          slots[i] = { value, json: moved ? json : slot.json }
          if (moved) same = false
        }
        i++
      }
    }), () => {
      // Nothing new is made while it stays the same.
      const said = same ? before! : Object.fromEntries(fields.map(({ name }, i) => [name, slots[i]!.json]))
      this.last = { at, tick, said }
    })
  }
}

/** A synchronizer that a viewer may be shown. */
export interface Stop {
  readonly live: Live
  /** The place of the one that it is below, or -1. */
  readonly above: number
  /** The place of the first one after it that is not below it. */
  end: number
  /** The player in whose branch it is. */
  readonly owner: string | undefined
  readonly visibleTo: Synced["visibleTo"]
  readonly page: Page
}

/** All of them in one commit, each before those below it. */
export interface Board {
  readonly tree: Tree
  readonly at: View<unknown>
  readonly stops: readonly Stop[]
}

/** Lay out the commits of any match for the synchronizers of one listing. */
export function boards(codecs: ReadonlyMap<string, Codec>): (at: View<unknown>, players: readonly { readonly id: string }[]) => Board {
  const last = new WeakMap<Tree, Board>()
  return (at, players) => {
    const tree = at.tree.lease(at), before = last.get(at.tree)
    // Somebody else may have taken that tree to another commit and back, which can make some of the nodes again.
    if (before?.at === at && before.tree === tree && before.stops.every(({ live }) => !live.freed)) return before
    const had = new Map(before?.stops.map(({ live, page }) => [live.id, page]))
    const stops: Stop[] = []
    const stop = (live: Live, codec: Codec, above: number, owner: string | undefined) => {
      const sync = syncOf(live)
      if (sync?.fields !== codec.said) {
        throw new TypeError(`The game has a node named ${codec.key} that is not the listed synchronizer. Give one of them another name`)
      }
      const { visibleTo, every } = sync, page = had.get(live.id)
      return stops.push({
        live, above, end: stops.length + 1, owner, visibleTo, page: page?.codec === codec && page.every === every ? page : new Page(codec, every)
      }) - 1
    }
    const listed = (live: Live) => live.freed ? undefined : codecs.get(live.kind.key)
    const visit = (live: Live, above: number, around: string | undefined) => {
      if (live.freed) return
      const owner = live.owner?.id ?? around
      // The first one stands for this node, so all others that are somewhere in it are below that.
      const first = live.children.find(listed), place = first ? stop(first, listed(first)!, above, owner) : above
      for (const child of live.children) {
        if (child === first) continue
        const codec = listed(child)
        if (codec) stop(child, codec, place, owner)
        else visit(child, place, owner)
      }
      if (first) stops[place]!.end = stops.length
    }
    // All of a game for one player is in the branch of that player.
    visit(tree.root, -1, tree.solo ? players[0]?.id : undefined)
    const board = { tree, at, stops }
    last.set(at.tree, board)
    return board
  }
}
