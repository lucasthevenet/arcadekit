/**
 * The nodes that a machine is shown, as a tree that its page can follow.
 *
 * They are the nodes of their contracts, with a cell for each field and nothing that runs. Below the root there is a part
 * for each viewer at this machine, because two of them may know something else of the same node. Each view becomes a
 * commit of that tree, so a page follows, compares and blends these nodes in the way it does those of a game.
 */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import type { Sight } from "../internal/page/driver.js"
import { cellOf } from "../internal/node/cell.js"
import { isOwnerOnly } from "../internal/node/fields.js"
import { type Born, type Kind, type Live, Making, opened, type Owner, type Saved, type Tree, View as Commit } from "../internal/node/tree.js"
import type { Fields } from "../Node.js"
import type { Contract, Listing, NodeOf, View } from "./model.js"
import type { Receiver } from "./receiver.js"

type Row = NodeOf<Contract>
/** What a page asks of a match that it is shown. */
export interface Known {
  /** The data of each node of a contract that a player knows, or without a player the first viewer here. */
  readonly all: (player: string | undefined, type: string) => readonly unknown[]
}
interface Entry {
  readonly row: Row
  readonly saved: Saved
}
/** What one viewer knows, as it was last put in the tree. */
interface Part {
  readonly view: View
  readonly saved: Saved
  readonly entries: ReadonlyMap<number, Entry>
}

const nothing: Readonly<Record<string, never>> = Object.freeze({}), none: readonly never[] = Object.freeze([])
/** A node that holds others, each of the kind that `of` finds by the props it was saved with. */
const holds = (node: Live, of: (props: unknown) => Kind) => {
  node.join = (props, whose) => node.tree.mount(of(props), "#", props, node, whose)
}
const unchanged = (a: readonly Saved[], b: readonly Saved[]) => a.length === b.length && a.every((one, i) => one === b[i])

function planted(nodes: readonly Contract[]): { readonly tree: Tree; readonly props: ReadonlyMap<string, unknown> } {
  const props = new Map(nodes.map(({ key }) => [key, Object.freeze({ type: key })]))
  const shown = new Map(nodes.map(({ key, data }): readonly [unknown, Kind] => [props.get(key), {
    key, make: () => Effect.map(Making, node => {
      holds(node, kind)
      return Object.fromEntries(Object.keys(data).map(name => [name, cellOf<unknown>(node, null).get]))
    })
  }]))
  const kind = (props: unknown) => shown.get(props)!
  const viewer: Kind = { key: "Replica/Viewer", make: () => Effect.map(Making, node => holds(node, kind)) }
  const root: Kind = { key: "Replica", make: () => Effect.map(Making, node => holds(node, () => viewer)) }
  // Nothing in it ever runs a tick, so it does not matter how long one is.
  return { tree: opened(root, nothing, Context.empty(), { dt: 1, tick: 0, random: 0 }), props }
}

/** Begin to put views in a tree. What comes back takes the newest one of each viewer here, and answers the same until one of them has another. */
export function staging({ nodes }: Listing): (viewers: readonly Receiver[]) => Sight {
  const { tree, props } = planted(nodes), bare = tree.save()
  const fields = new Map(nodes.map(({ key, data }) => [key, Object.entries(data as Fields)]))
  let parts = new Map<Receiver, Part>(), next = bare.next
  const born = (tick: number): { readonly id: number; readonly born: Born } => {
    const id = next++
    // A number is never used again here, so it is all that makes a node the one it is.
    return { id, born: Object.freeze({ tick, random: id }) }
  }

  function build(view: View, before: Part | undefined): Part {
    const { tick, player } = view, owner: Owner | undefined = player ?? undefined
    const top = before?.saved ?? born(tick), own = new Map(view.nodes.map(({ id }) => [id, before?.entries.get(id)?.saved ?? born(tick)]))
    const entries = new Map<number, Entry>(), below = new Map<number | null, Saved[]>()
    const taken = (id: number | null) => Object.freeze(below.get(id)?.reverse() ?? none)
    // The last ones first, so each node is made when all below it are.
    for (const row of view.nodes.toReversed()) {
      const { id, type, above, mine, data } = row, had = before?.entries.get(id), children = taken(id)
      const entry = had?.row === row && unchanged(had.saved.children, children) ? had : {
        row, saved: Object.freeze<Saved>({
          id: own.get(id)!.id, born: own.get(id)!.born, type, name: "#", props: props.get(type), children,
          // Whether it is the viewer's own says what is there, so the cell of a secret needs no Option.
          cells: Object.freeze(fields.get(type)!.map(([name, field]) => {
            const value = (data as Readonly<Record<string, unknown>>)[name]
            return isOwnerOnly(field) ? Option.getOrNull(value as Option.Option<unknown>) : value
          })),
          ...(mine && owner && { owner })
        })
      }
      entries.set(id, entry)
      const beside = below.get(above)
      if (beside) beside.push(entry.saved)
      else below.set(above, [entry.saved])
    }
    const children = taken(null)
    return {
      view, entries,
      saved: before && unchanged(before.saved.children, children) ? before.saved
        : Object.freeze<Saved>({ id: top.id, born: top.born, type: "Replica/Viewer", name: "#", props: nothing, cells: none, children })
    }
  }

  function show(now: readonly Part[]): Sight {
    const tick = now[0]?.view.tick ?? 0, saved = now.map(part => part.saved)
    const image = Object.freeze({
      ...bare, tick, next, root: unchanged(tree.root.last?.children ?? none, saved) ? tree.root.last! : Object.freeze({ ...bare.root, children: Object.freeze(saved) })
    })
    tree.at = undefined
    tree.restore(image)
    const find = (player: string | undefined) => player === undefined ? now[0] : now.find(({ view }) => view.player?.id === player)
    const asked = new Map<string, readonly unknown[]>()
    const model: Known = {
      all(player, type) {
        const key = JSON.stringify([player ?? null, type]), known = asked.get(key)
        if (known) return known
        const all = Object.freeze(find(player)?.view.nodes.filter(node => node.type === type).map(({ data }) => data) ?? [])
        asked.set(key, all)
        return all
      }
    }
    return {
      tick, model, game: tree.at = new Commit(tree, image),
      players: now.flatMap(({ view }) => view.player ?? []), of: player => find(player)?.saved
    }
  }

  let sight = show([])
  return viewers => {
    const seen = viewers.flatMap(viewer => viewer.latest ? [[viewer, viewer.latest] as const] : []), had = [...parts]
    if (seen.length === had.length && seen.every(([viewer, view], i) => viewer === had[i]![0] && view === had[i]![1].view)) return sight
    parts = new Map(seen.map(([viewer, view]) => {
      const before = parts.get(viewer)
      return [viewer, before?.view === view ? before : build(view, before)]
    }))
    return sight = show([...parts.values()])
  }
}
