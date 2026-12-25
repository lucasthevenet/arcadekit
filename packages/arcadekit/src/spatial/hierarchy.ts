import * as Option from "effect/Option"
import type * as Component from "../ecs/Component.js"
import { type Id, same } from "../ecs/Id.js"
import * as Query from "../ecs/Query.js"
import type * as Relation from "../ecs/Relation.js"

type Parent = Relation.Any & { readonly kind: "parent" }
export interface Reader<C extends Component.Struct, P extends Parent> {
  readonly get: (entity: Id, component: C) => Component.Data<C> | undefined
  readonly targets: (entity: Id, relation: P) => readonly Id[]
}
interface Writer<C extends Component.Struct, P extends Parent> extends Reader<C, P> {
  readonly set: (entity: Id, component: C, data: Component.Data<C>) => undefined
  readonly relate: (source: Id, relation: P, target: Id) => undefined
  readonly unrelate: (source: Id, relation: P, target: Id) => undefined
}

export type Reparent<C extends Component.Struct, P extends Parent> = (
  writer: Writer<C, P>, child: Id, parent: Id | undefined, options?: { readonly keepWorld?: boolean }
) => undefined

export type Locals<C extends Component.Struct> = { readonly read: readonly [C] }
export type Source<C extends Component.Struct, P extends Parent> = Pick<Reader<C, P>, "targets"> & {
  readonly rows: ((query: Locals<C>) => readonly Query.Snapshot<Locals<C>>[]) | Pick<Query.Rows<Locals<C>>, "forEach">
}

export interface Hierarchy<M, B> {
  readonly entries: readonly { readonly entity: Id; readonly matrix: M }[]
  readonly world: (entity: Id) => M
  /** Transform local boxes into entries for a grid or BVH. Return undefined to omit an entity. */
  readonly bounds: (box: B | ((entity: Id) => B | undefined)) => readonly { readonly entity: Id; readonly bounds: B }[]
}

export function transforms<C extends Component.Struct, P extends Parent, M extends readonly number[], B extends { readonly min: object }>(
  Local: C, Parent: P, ops: {
    readonly matrix: (local: Component.Data<C>) => M
    readonly fromMatrix: (m: M) => Component.Data<C>
    readonly multiply: (a: M, b: M) => M
    readonly inverse: (m: M) => Option.Option<M>
    readonly transform: (box: B, m: M) => B
  }
) {
  const query: Locals<C> = Query.make({ read: [Local] as const } as never)
  const missing = (entity: Id) => new TypeError(`Missing ${Local.name} for entity ${entity.index}:${entity.generation}`)

  function read(view: Reader<C, P>, entity: Id) {
    const local = view.get(entity, Local)
    if (local === undefined) throw missing(entity)
    return local
  }

  /** Walk the one ancestor path, composing in the same root-first order as a full hierarchy. */
  function world(view: Reader<C, P>, entity: Id): M {
    const path: M[] = []
    let node: Id | undefined = entity
    while (node) {
      path.push(ops.matrix(read(view, node)))
      node = view.targets(node, Parent)[0]
    }
    let result = path.pop()!
    while (path.length) result = ops.multiply(result, path.pop()!)
    return result
  }

  const reparent: Reparent<C, P> = (writer, child, parent, options = {}) => {
    read(writer, child)
    const previous = writer.targets(child, Parent)[0]
    if (parent === previous) return
    if (parent) read(writer, parent)
    if (options.keepWorld) {
      let next = world(writer, child)
      if (parent) {
        const inverse = Option.getOrThrowWith(ops.inverse(world(writer, parent)), () =>
          new RangeError("Cannot preserve a world transform under a singular parent"))
        next = ops.multiply(inverse, next)
      }
      writer.set(child, Local, ops.fromMatrix(next))
    }
    if (previous) writer.unrelate(child, Parent, previous)
    if (parent) writer.relate(child, Parent, parent)
  }

  /** Resolve each node once. Both the ECS parent relation and this traversal support deep trees. */
  function hierarchy(source: Source<C, P>): Hierarchy<M, B> {
    interface Node {
      readonly entity: Id
      readonly local: M
      readonly parent: Id | undefined
      matrix?: M
    }
    const nodes = new Map<number, Node>()
    const collect = (row: Query.Snapshot<Locals<C>>): undefined => {
      // The name of `C` ends in `Local` for both dimensions, which its type does not say here.
      const { entity, local } = row as { readonly entity: Id } as { readonly entity: Id; readonly local: Component.Data<C> }
      nodes.set(entity.index, { entity, local: ops.matrix(local), parent: source.targets(entity, Parent)[0] })
    }
    if (typeof source.rows === "function") source.rows(query).forEach(collect)
    else source.rows.forEach(collect)

    const lookup = (entity: Id) => {
      const node = nodes.get(entity.index)
      if (!node || !same(node.entity, entity)) throw missing(entity)
      return node
    }
    const path: Node[] = []
    const entries = Array.from(nodes.values(), node => {
      let next: Node | undefined = node
      while (next && !next.matrix) {
        path.push(next)
        next = next.parent && lookup(next.parent)
      }
      let result = next?.matrix
      while (path.length) {
        const item = path.pop()!
        result = item.matrix = result ? ops.multiply(result, item.local) : item.local
      }
      return Object.freeze({ entity: node.entity, matrix: node.matrix! })
    })
    return Object.freeze({
      entries: Object.freeze(entries),
      world: (entity: Id) => lookup(entity).matrix!,
      bounds(box: B | ((entity: Id) => B | undefined)) {
        const result: { entity: Id; bounds: B }[] = []
        for (const { entity, matrix } of entries) {
          const local = typeof box === "function" ? box(entity) : box
          if (local) result.push(Object.freeze({ entity, bounds: ops.transform(local, matrix) }))
        }
        return Object.freeze(result)
      }
    })
  }

  return { query, world, hierarchy, reparent }
}
