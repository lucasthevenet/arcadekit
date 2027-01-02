/** PROTOTYPE: how the contract of a node goes over the wire, with those of the nodes in it. Both ends have it, and no rule is in it. */
import * as Schema from "effect/Schema"
import { capacity } from "../internal/runtime.js"
import type { Space } from "../internal/node/tree.js"
import type { Described, Many, Members } from "../Node.js"
import * as Node2D from "../Node2D.js"
import * as Node3D from "../Node3D.js"
import { Contract } from "./contract.js"

export type AnyNode = Described<any, any, string, any, any>
/** One node as somebody is told of it. */
export interface Row {
  readonly node: string
  /** It belongs to whoever is told. Of others, nobody is told whose it is. */
  readonly mine?: true
  readonly fields: Readonly<Record<string, unknown>>
}
export interface Scene<out Id extends string = string> extends Contract<string, null, Row, never, Id> {
  /** The contract that it began with, and then those of the nodes in it. */
  readonly nodes: readonly AnyNode[]
}
type Listening<C> = C extends Described<any, any, any, any, infer Id> ? Id : never
export type SceneOf<C> = Scene<Listening<C>>

const at = Schema.Finite, placing = <S extends Schema.Top>(pose: S, space: Space<any>): S => Object.assign(pose, { space })
/** A field that says where the node is. What follows the node on a page is there as well. */
export const Place2D = placing(Schema.Struct({ x: at, y: at, angle: at }), Node2D.space)
/** The same in space. */
export const Place3D = placing(Schema.Struct({
  x: at, y: at, z: at, rotation: Schema.Struct({ x: at, y: at, z: at, w: at })
}), Node3D.space)

export const fieldsOf = ({ members }: AnyNode) =>
  Object.entries(members as Members).filter((one): one is [string, Schema.Top] => Schema.isSchema(one[1]))
export const spaceOf = (field: Schema.Top) => (field as { readonly space?: Space<unknown> }).space

export const rowOf = (node: AnyNode) => Schema.Struct({
  node: Schema.Literal(node.key), mine: Schema.optionalKey(Schema.Literal(true)), fields: Schema.Struct(Object.fromEntries(fieldsOf(node)))
}) as unknown as Schema.ConstraintCodec<Row, unknown>

function nodesOf(root: AnyNode): readonly AnyNode[] {
  const found = new Map<string, AnyNode>()
  const visit = (node: AnyNode, from: string) => {
    if (!("members" in node)) throw new TypeError(`${from} has ${(node as AnyNode).key}, whose contract does not say what it has`)
    const had = found.get(node.key)
    if (had === node) return
    if (had) throw new TypeError(`${root.key} has two contracts named ${node.key}`)
    if (fieldsOf(node).filter(([, field]) => spaceOf(field)).length > 1) throw new TypeError(`${node.key} is in two places`)
    found.set(node.key, node)
    for (const one of Object.values(node.members as Members)) {
      if (!Schema.isSchema(one)) visit(("many" in one ? (one as Many<AnyNode>).many : one) as AnyNode, node.key)
    }
  }
  visit(root, root.key)
  return [...found.values()]
}

const scenes = new WeakMap<object, Scene>()
export function sceneOf(root: AnyNode): Scene {
  const made = scenes.get(root)
  if (made) return made
  const nodes = nodesOf(root), { version = 1, ...rest } = root.options
  const entity = Schema.Union(nodes.map(rowOf) as never) as unknown as Schema.ConstraintCodec<Row, unknown>
  const scene = Object.assign(Contract(root.key, { ...rest, version: capacity(version), shared: Schema.Null, entity }), { nodes }) as unknown as Scene
  scenes.set(root, scene)
  return scene
}
