/** Reading a commit from outside its tree: a node is addressed by its contract, and by its key if it is a collection. */
import type * as Scene from "../../Scene.js"
import { compiledOf } from "./contract.js"
import { nodeAt, type State } from "./records.js"
import { partsOf } from "./world.js"

export type ShapeIn<C> = C extends Scene.Contract<infer S> ? S : never
export type Address<C> = ShapeIn<C>["key"] extends undefined ? [] : [key: ShapeIn<C>["key"]]

export interface Reads {
  /** The model of a node, or `undefined` when it does not exist. */
  readonly model: <C extends Scene.AnyContract>(scene: C, ...key: Address<C>) => ShapeIn<C>["model"] | undefined
  /** The committed ECS world of a node, or `undefined` when it does not exist or declared none. */
  readonly world: <C extends Scene.AnyContract>(scene: C, ...key: Address<C>) => ShapeIn<C>["world"] | undefined
  /** What the entity of a node holds, or `undefined` when the node does not exist or lives in no world. */
  readonly parts: <C extends Scene.AnyContract>(scene: C, ...key: Address<C>) => ShapeIn<C>["parts"] | undefined
}

/** What the entity of one node holds. Its world is the one of the nearest node above that owns the plan it names. */
export function partsAt(nodes: State["nodes"], scene: Scene.AnyContract, key?: string) {
  const { within, parts } = compiledOf(scene)?.options ?? {}, node = nodeAt({ nodes }, scene.name, key)
  if (!within || !parts || !node?.entity) return undefined
  const { owns, part } = within["~arcadekit/World"], { entity } = node
  const above = nodes.findLast(({ path, world }) => node.path.startsWith(`${path}/`) && world !== undefined && owns(world))
  return above && partsOf(parts, name => part(above.world, entity, parts[name]!))
}

const own = (key: readonly unknown[]) => key[0] === undefined ? undefined : String(key[0])

/** Reads of whatever commit `state` returns at the time of the call. */
export const reads = (state: () => Pick<State, "nodes">): Reads => ({
  model: (scene, ...key) => nodeAt(state(), scene.name, own(key))?.model as never,
  world: (scene, ...key) => nodeAt(state(), scene.name, own(key))?.world as never,
  parts: (scene, ...key) => partsAt(state().nodes, scene, own(key)) as never
})
