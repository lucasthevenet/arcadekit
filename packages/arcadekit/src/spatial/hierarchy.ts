import * as Option from "effect/Option"
import type * as Component from "../ecs/Component.js"
import type { Entity } from "../ecs/Entity.js"
import * as Query from "../ecs/Query.js"
import type * as Relation from "../ecs/Relation.js"
import type * as World from "../ecs/World.js"

type Parent = Relation.Any & { readonly kind: "parent" }
export type Reader<C extends Component.Struct, P extends Parent> = Pick<World.View<C, never, P>, "get" | "targets">
type Writer<C extends Component.Struct, P extends Parent> = Reader<C, P> &
  Pick<World.Writer<C, never, P>, "relate" | "unrelate"> & {
    readonly set: (entity: Entity, component: C, data: Component.Data<C>, options: { defer: true }) => undefined
  }

export type Reparent<C extends Component.Struct, P extends Parent> = (
  writer: Writer<C, P>, child: Entity, parent: Entity | undefined, options?: { readonly keepWorld?: boolean }
) => undefined

export type Locals<C extends Component.Struct> = Query.Query<{ readonly local: C }, {}, never>
export type Source<C extends Component.Struct, P extends Parent> = Pick<Relation.Reader<P>, "targets"> & {
  readonly rows: ((query: Locals<C>) => readonly Query.Snapshot<Locals<C>>[]) | Pick<Query.Rows<Locals<C>>, "forEach">
}

export interface Hierarchy<M, B> {
  readonly entries: readonly { readonly entity: Entity; readonly matrix: M }[]
  readonly world: (entity: Entity) => M
  /** Transform local boxes into entries, which an index takes with `entry => entry.bounds`. Return undefined to omit an entity. */
  readonly bounds: (box: B | ((entity: Entity) => B | undefined)) => readonly { readonly entity: Entity; readonly bounds: B }[]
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
  const query = Query.make({ read: { local: Local } })
  const missing = (entity: Entity) => new TypeError(`Missing ${Local.name} for entity ${entity.index}:${entity.generation}`)

  function read(view: Reader<C, P>, entity: Entity) {
    return Option.getOrThrowWith(view.get(entity, Local), () => missing(entity))
  }

  /** Walk the one ancestor path, composing in the same root-first order as a full hierarchy. */
  function world(view: Reader<C, P>, entity: Entity): M {
    const path: M[] = []
    let node: Entity | undefined = entity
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
      writer.set(child, Local, ops.fromMatrix(next), { defer: true })
    }
    if (previous) writer.unrelate(child, Parent, previous)
    if (parent) writer.relate(child, Parent, parent)
  }

  /** Resolve each node once. Both the ECS parent relation and this traversal support deep trees. */
  function hierarchy(source: Source<C, P>): Hierarchy<M, B> {
    interface Node {
      readonly entity: Entity
      readonly local: M
      readonly parent: Entity | undefined
      matrix?: M
    }
    const nodes = new Map<Entity, Node>()
    const collect = ({ entity, local }: Query.Snapshot<Locals<C>>): undefined => {
      nodes.set(entity, { entity, local: ops.matrix(local), parent: source.targets(entity, Parent)[0] })
    }
    if (typeof source.rows === "function") source.rows(query).forEach(collect)
    else source.rows.forEach(collect)

    const lookup = (entity: Entity) => {
      const node = nodes.get(entity)
      if (!node) throw missing(entity)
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
      world: (entity: Entity) => lookup(entity).matrix!,
      bounds(box: B | ((entity: Entity) => B | undefined)) {
        const result: { entity: Entity; bounds: B }[] = []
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
