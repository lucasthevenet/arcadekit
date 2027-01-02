/** PROTOTYPE: the nodes of a game that a page may be told of. Both ends have this, and neither rule is in it. */
import * as Schema from "effect/Schema"
import type { Action } from "../input/actions.js"
import type { FromPlayer } from "../Message.js"
import type { Fielded, Placing } from "../Node.js"
import * as Node2D from "../Node2D.js"
import * as Node3D from "../Node3D.js"
import { Contract } from "./contract.js"

export type AnyNode = Fielded<any, any, string, Schema.Struct.Fields>
/** One node as somebody is told of it. */
export interface Row {
  readonly node: string
  /** It belongs to whoever is told. Of others, nobody is told whose it is. */
  readonly mine?: true
  readonly place?: unknown
  readonly fields: Readonly<Record<string, unknown>>
}
export interface SceneOptions<Id extends string> {
  readonly version: number
  /** The contracts of the nodes that may be told of. */
  readonly nodes: readonly AnyNode[]
  readonly input?: Readonly<Record<string, Action<Id>>>
  readonly accepts?: readonly FromPlayer[]
}
export interface Scene<out Key extends string, out Id extends string> extends Contract<Key, null, Row, never, Id> {
  readonly nodes: readonly AnyNode[]
}
export type AnyScene = Scene<string, string>

const at = Schema.Finite
/** A node of this contract is somewhere on a plane, and whoever sees it is told where. */
export const Place2D: Placing<Node2D.Pose> = { space: Node2D.space, pose: Schema.Struct({ x: at, y: at, angle: at }) }
/** The same in space. */
export const Place3D: Placing<Node3D.Pose> = {
  space: Node3D.space,
  pose: Schema.Struct({ x: at, y: at, z: at, rotation: Schema.Struct({ x: at, y: at, z: at, w: at }) }) as never
}

export const rowOf = ({ key, fields, place }: AnyNode) => Schema.Struct({
  node: Schema.Literal(key), mine: Schema.optionalKey(Schema.Literal(true)),
  ...(place && { place: place.pose }), fields: Schema.Struct(fields)
}) as unknown as Schema.ConstraintCodec<Row, unknown>

export function Scene<const Key extends string, const Id extends string = never>(key: Key, { nodes, ...rest }: SceneOptions<Id>): Scene<Key, Id> {
  if (new Set(nodes.map(({ key }) => key)).size !== nodes.length) throw new TypeError(`${key} lists two nodes of one name`)
  const entity = Schema.Union(nodes.map(rowOf) as never) as unknown as Schema.ConstraintCodec<Row, unknown>
  return Object.assign(Contract(key, { ...rest, shared: Schema.Null, entity }), { nodes }) as never
}
