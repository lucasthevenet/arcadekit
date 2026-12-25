/** Reading a commit from outside its tree: a node is addressed by its contract, and by its key if it is a collection. */
import type * as Scene from "../../Scene.js"
import { nodeAt, type State } from "./records.js"

export type ShapeIn<C> = C extends Scene.Contract<infer S> ? S : never
export type Address<C> = ShapeIn<C>["key"] extends undefined ? [] : [key: ShapeIn<C>["key"]]

export interface Reads {
  /** The model of a node, or `undefined` when it does not exist. */
  readonly model: <C extends Scene.AnyContract>(scene: C, ...key: Address<C>) => ShapeIn<C>["model"] | undefined
  /** The committed ECS world of a node, or `undefined` when it does not exist or declared none. */
  readonly world: <C extends Scene.AnyContract>(scene: C, ...key: Address<C>) => ShapeIn<C>["world"] | undefined
}

const own = (key: readonly unknown[]) => key[0] === undefined ? undefined : String(key[0])

/** Reads of whatever commit `state` returns at the time of the call. */
export const reads = (state: () => Pick<State, "nodes">): Reads => ({
  model: (scene, ...key) => nodeAt(state(), scene.name, own(key))?.model as never,
  world: (scene, ...key) => nodeAt(state(), scene.name, own(key))?.world as never
})
