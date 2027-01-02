/** PROTOTYPE: how the nodes of some contracts go over the wire. Both ends have it, and no rule is in it. */
import * as Schema from "effect/Schema"
import type { Action } from "../input/actions.js"
import type { Space } from "../internal/node/tree.js"
import type { FromPlayer } from "../Message.js"
import type { Described, Many, Members } from "../Node.js"
import * as Node2D from "../Node2D.js"
import * as Node3D from "../Node3D.js"
import { Contract } from "./contract.js"

export type AnyNode = Described<any, any, string, any, any>
/** One node as somebody is told of it. */
export interface Row {
  readonly node: string
  /** The one that it is in, if that is one that somebody is told of too. */
  readonly in?: string
  /** It belongs to whoever is told. Of others, nobody is told whose it is. */
  readonly mine?: true
  readonly fields: Readonly<Record<string, unknown>>
}
export interface Scene<out Id extends string = string> extends Contract<string, null, Row, never, Id> {
  readonly nodes: readonly AnyNode[]
}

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
  node: Schema.Literal(node.key), in: Schema.optionalKey(Schema.String), mine: Schema.optionalKey(Schema.Literal(true)), fields: Schema.Struct(Object.fromEntries(fieldsOf(node)))
}) as unknown as Schema.ConstraintCodec<Row, unknown>

/** The contracts of the nodes that a node of this contract has. */
export const within = ({ members }: AnyNode) => Object.values(members as Members).flatMap(one =>
  Schema.isSchema(one) ? [] : [("many" in one ? (one as Many<AnyNode>).many : one) as AnyNode])

function closed(name: string, contracts: readonly AnyNode[]): readonly AnyNode[] {
  const found = new Map<string, AnyNode>()
  const visit = (node: AnyNode) => {
    const had = found.get(node.key)
    if (had === node || !("members" in node)) return
    if (had) throw new TypeError(`${name} has two contracts named ${node.key}`)
    if (fieldsOf(node).filter(([, field]) => spaceOf(field)).length > 1) throw new TypeError(`${node.key} is in two places`)
    found.set(node.key, node)
    within(node).forEach(visit)
  }
  contracts.forEach(visit)
  return [...found.values()]
}

/** What goes over the wire of a match, as far as this side knows its contracts. It passes over the nodes of others. */
export function sceneOf(name: string, contracts: readonly AnyNode[]): Scene {
  const nodes = closed(name, contracts), known = new Set(nodes.map(({ key }) => key))
  const other = Schema.Struct({
    node: Schema.String.check(Schema.makeFilter(key => !known.has(key) || `This is no ${key} of its contract`)),
    in: Schema.optionalKey(Schema.String), mine: Schema.optionalKey(Schema.Literal(true)), fields: Schema.Json
  })
  const input = Object.fromEntries(nodes.flatMap(({ options }) => Object.values((options.input ?? {}) as Readonly<Record<string, Action<string>>>)).map(action => [action.id, action]))
  const accepts = [...new Set(nodes.flatMap(({ options }) => (options.accepts ?? []) as readonly FromPlayer[]))]
  const entity = Schema.Union([...nodes.map(rowOf), other] as never) as unknown as Schema.ConstraintCodec<Row, unknown>
  return Object.assign(Contract(name, { version: 1, shared: Schema.Null, entity, input, accepts }), { nodes }) as unknown as Scene
}
