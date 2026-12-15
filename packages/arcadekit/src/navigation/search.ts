import * as HashMap from "effect/HashMap"
import * as Option from "effect/Option"
import { finite } from "../math/internal.js"
import type { Graph } from "./surface.js"

interface Visit {
  readonly id: number
  readonly cost: number
  readonly parent: number
  readonly closed: boolean
}

interface Heap {
  readonly node: Visit
  readonly score: number
  readonly rank: number
  readonly left: Heap | undefined
  readonly right: Heap | undefined
}

// Leftist heaps keep the right spine logarithmic. A merge only copies that
// spine, so different simulation branches can share their remaining work.
function merge(a: Heap, b: Heap): Heap
function merge(a: Heap | undefined, b: Heap | undefined): Heap | undefined
function merge(a: Heap | undefined, b: Heap | undefined): Heap | undefined {
  if (!a) return b
  if (!b) return a
  // Prefer the lowest f, then the highest g (nearest to the goal), then map order.
  if ((a.score - b.score || b.node.cost - a.node.cost || a.node.id - b.node.id) > 0) {
    const other = a
    a = b
    b = other
  }
  const tail = merge(a.right, b)!
  const [left, right] = (a.left?.rank ?? 0) < tail.rank ? [tail, a.left] : [a.left, tail]
  return { node: a.node, score: a.score, rank: (right?.rank ?? 0) + 1, left, right }
}

function entry(node: Visit, estimate: number): Heap {
  return { node, score: finite(node.cost + estimate), rank: 1, left: undefined, right: undefined }
}

export interface Cursor {
  readonly goal: number
  readonly open: Heap
  readonly visits: HashMap.HashMap<number, Visit>
}

export function initial(start: number, goal: number): Cursor {
  const node = { id: start, parent: -1, cost: 0, closed: false }
  return { goal, open: entry(node, 0), visits: HashMap.make([start, node]) }
}

export function explored(cursor: Cursor, graph: Graph) {
  const ids: number[] = []
  for (const node of HashMap.values(cursor.visits)) if (node.closed) ids.push(node.id)
  return Object.freeze(ids.sort((a, b) => a - b).map(graph.point))
}

export function run(graph: Graph, cursor: Cursor, expanded: number, budget: number) {
  const goal = cursor.goal
  const visits = HashMap.beginMutation(cursor.visits)
  let open: Heap | undefined = cursor.open
  while (open) {
    const node = open.node
    // A cheaper entry supersedes the old one. Discard obsolete entries before
    // charging for an expansion or deciding whether another tick is needed.
    if (HashMap.getUnsafe(visits, node.id) !== node) {
      open = merge(open.left, open.right)
      continue
    }
    if (budget === 0) {
      return { _tag: "Searching", expanded, cursor: { goal, open, visits: HashMap.endMutation(visits) } } as const
    }
    budget--
    expanded++
    if (node.id === goal) {
      const ids: number[] = []
      for (let id = goal; id !== -1; id = HashMap.getUnsafe(visits, id).parent) ids.push(id)
      return { _tag: "Found", expanded, ids: ids.reverse(), cost: node.cost } as const
    }
    open = merge(open.left, open.right)
    HashMap.set(visits, node.id, { ...node, closed: true })
    graph.visit(node.id, (id, weight) => {
      const cost = finite(node.cost + weight)
      const previous = HashMap.get(visits, id)
      if (Option.isSome(previous) && (previous.value.closed || previous.value.cost <= cost)) return
      const candidate = { id, cost, parent: node.id, closed: false }
      HashMap.set(visits, id, candidate)
      open = merge(open, entry(candidate, graph.estimate(id, goal)))
    })
  }
  return { _tag: "Unreachable", reason: "Disconnected", expanded } as const
}
