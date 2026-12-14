import type * as Relation from "../Relation.js"

type Index = Map<number, Set<number>>
export interface Graph {
  readonly forward: Index
  readonly reverse: Index
}

export type Graphs = Map<Relation.Any, Graph>

export const emptyGraph = (): Graph => ({ forward: new Map(), reverse: new Map() })
const copy = (index: Index): Index => new Map(Array.from(index, ([id, links]) => [id, new Set(links)]))

export function graph(graphs: Graphs, relation: Relation.Any): Graph {
  const value = graphs.get(relation)
  if (!value) throw new TypeError(`Unregistered relation ${relation.name}`)
  return value
}

export function neighbors(index: Index, id: number) {
  return [...index.get(id) ?? []].sort((a, b) => a - b)
}

function add(index: Index, from: number, to: number) {
  const links = index.get(from)
  if (links) links.add(to)
  else index.set(from, new Set([to]))
}

function remove(index: Index, from: number, to: number) {
  const links = index.get(from)!
  links.delete(to)
  if (!links.size) index.delete(from)
}

export function link(g: Graph, relation: Relation.Any, from: number, to: number) {
  const links = g.forward.get(from)
  if (links?.has(to)) throw new Error(`Duplicate link in ${relation.name}`)
  if (links?.size && relation.kind !== "many") throw new Error(`${relation.name} allows only one target`)
  if (relation.kind === "parent") {
    let parent: number | undefined = to
    while (parent !== undefined) {
      if (parent === from) throw new Error(`Cycle in ${relation.name}`)
      parent = g.forward.get(parent)?.values().next().value
    }
  }
  add(g.forward, from, to)
  add(g.reverse, to, from)
}

export function unlink(g: Graph, from: number, to: number) {
  if (!g.forward.get(from)?.has(to)) throw new Error("Missing entity link")
  remove(g.forward, from, to)
  remove(g.reverse, to, from)
}

/** Clone a graph only if this transaction edits one of its edges. */
export class Links {
  private readonly owned = new Set<Relation.Any>()
  readonly graphs: Graphs

  constructor(graphs: Graphs) {
    this.graphs = new Map(graphs)
  }

  write(relation: Relation.Any) {
    const prior = graph(this.graphs, relation)
    if (this.owned.has(relation)) return prior
    const next = { forward: copy(prior.forward), reverse: copy(prior.reverse) }
    this.graphs.set(relation, next)
    this.owned.add(relation)
    return next
  }

  /** Compute the complete cascade before checking restrictions. No recursive traversal. */
  dropping(root: number): Set<number> {
    const removed = new Set([root])
    for (const id of removed) {
      for (const [relation, g] of this.graphs) {
        if (relation.onDelete !== "cascade") continue
        for (const source of neighbors(g.reverse, id)) removed.add(source)
      }
    }
    for (const [relation, g] of this.graphs) {
      if (relation.onDelete !== "restrict") continue
      for (const id of removed) {
        for (const source of g.reverse.get(id) ?? []) {
          if (!removed.has(source)) throw new Error(`Deletion restricted by ${relation.name}`)
        }
      }
    }
    for (const relation of this.graphs.keys()) {
      for (const id of removed) {
        const g = this.graphs.get(relation)!
        if (!g.forward.has(id) && !g.reverse.has(id)) continue
        const next = this.write(relation)
        for (const target of next.forward.get(id) ?? []) unlink(next, id, target)
        for (const source of next.reverse.get(id) ?? []) unlink(next, source, id)
      }
    }
    return removed
  }
}
