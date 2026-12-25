/** What a development tool sees of a tree. */
import type { Geometry, Plan } from "../world.js"
import type { Live, Tree } from "./tree.js"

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
export const worldKey = "World"
export function worldOf(node: Live): Inside | undefined {
  const plan = node.parts.get(worldKey) as Plan | undefined
  return plan && { plan, view: node.cells[0] }
}

/** What a server lets a tool measure, such as a physics world. */
export interface Measured {
  readonly measure: () => Geometry
}

/** One node, as a tool shows it. */
export interface Inspected {
  readonly id: number
  readonly path: string
  readonly type: string
  readonly props: unknown
  /** What its `Node.state` cells hold, in the order they were declared. */
  readonly state: readonly unknown[]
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

export const inspected = (tree: Tree): readonly Inspected[] => tree.nodes().map(node => ({
  id: node.id, path: placeOf(node), type: node.kind.key, props: node.props,
  state: worldOf(node) ? [] : node.cells.filter((_, at) => at !== node.place?.cell),
  pose: node.place && node.cells[node.place.cell], world: worldOf(node)
}))

