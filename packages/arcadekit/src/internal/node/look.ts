/** What a development tool sees of a tree. */
import * as Context from "effect/Context"
import type { Geometry, Plan } from "../world.js"
import { Here, type Live, Me, type Owner, type Tree } from "./tree.js"

export interface Metrics {
  readonly nodes: number
  /** What the ECS worlds of the game hold together. */
  readonly entities: number
  readonly slots: number
  readonly columnBytes: number
  readonly physics: readonly Geometry[]
}

/** The world a node holds, when it is one of `World.add`. */
export interface Inside {
  readonly plan: Plan
  readonly view: unknown
}
/** What the key of such a node is. A class of a game can have the same one, so {@link isWorld} tells them apart. */
export const worldKey = "World"
/** Whether a node is one of `World.add`, which keeps its world in its only cell. */
export const isWorld = (node: Live) => node.parts.has(worldKey)
export function worldOf(node: Live): Inside | undefined {
  const plan = node.parts.get(worldKey) as Plan | undefined
  return plan && { plan, view: node.tree.whole(node.cells[0]) }
}

/** What a server lets a tool measure, such as a physics world. */
export interface Measured {
  readonly measure: () => Geometry
}

/** One value a node remembers. */
export interface Cell {
  /** What the node offers it as, `Timer` or `Pace` for one, or else the place it was declared at. */
  readonly name: string
  readonly value: unknown
}

/** One node, as a tool shows it. */
export interface Inspected {
  readonly id: number
  readonly path: string
  readonly type: string
  readonly props: unknown
  /** The player whose branch it is in, if it is in one. */
  readonly owner: Owner | undefined
  /** The seat whose branch it is in, on a page. */
  readonly seat: { readonly id: number } | undefined
  /** What its `Node.state` cells and its timers hold, and how fast its time goes, in the order they were declared. */
  readonly state: readonly Cell[]
  /** Where it is, for a node of `Node2D` or `Node3D`. */
  readonly pose: unknown
  /** The ECS world it holds, for a node of `World.add`. */
  readonly world: Inside | undefined
}

export function metricsOf(tree: Tree): Metrics {
  const worlds = tree.nodes().flatMap(node => {
    const held = worldOf(node), found = held?.plan["~arcadekit/World"].metrics?.(held.view)
    return found ? [found] : []
  })
  const sum = (of: "entities" | "slots" | "columnBytes") => worlds.reduce((total, world) => total + world[of], 0)
  return {
    nodes: tree.nodes().length, entities: sum("entities"), slots: sum("slots"), columnBytes: sum("columnBytes"),
    physics: [
      ...[...tree.servers.values()].flatMap(server =>
        "measure" in server ? [(server as unknown as Measured).measure()] : []),
      ...worlds.flatMap(world => world.physics)
    ]
  }
}

/** A name that says which member of a group a node is. */
export const placeOf = (node: Live): string =>
  `${node.parent ? `${placeOf(node.parent)}/` : ""}${node.name === "#" ? node.id : node.name}`

/** `Node.state` takes no name. A node that offers a state has given it one, whether it offers all of it or `get` alone. */
export function namesOf(node: Live): ReadonlyMap<unknown, string> {
  const names = new Map<unknown, string>()
  const offered = node.shape?.of
  if (typeof offered === "object" && offered !== null) {
    for (const [name, value] of Object.entries(offered)) {
      names.set(value, name)
      if (typeof value === "object" && value !== null && "get" in value) names.set(value.get, name)
    }
  }
  return names
}

export function cellsOf(node: Live): readonly (Cell & { readonly at: number })[] {
  const names = namesOf(node)
  const timers = new Set(node.timers.map(it => it.cell)), clock = node.scaled?.cell
  return node.cells.flatMap((now, at) => {
    if (at === node.place?.cell) return []
    const value = node.tree.whole(now)
    return [{
      name: names.get(node.reads[at]) ?? (timers.has(at) ? "Timer" : at === clock ? "Pace" : `State ${at}`),
      value: node.shows[at]?.(value) ?? value, at
    }]
  })
}

export const inspected = (tree: Tree): readonly Inspected[] => tree.nodes().map(node => ({
  id: node.id, path: placeOf(node), type: node.kind.key, props: node.props,
  owner: Context.getOrUndefined(node.services as Context.Context<Me>, Me),
  seat: Context.getOrUndefined(node.services as Context.Context<Here>, Here),
  state: worldOf(node) ? [] : cellsOf(node).map(({ name, value }) => ({ name, value })),
  pose: node.place?.own(), world: worldOf(node)
}))

