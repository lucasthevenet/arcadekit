import type * as Component from "./Component.js"
import type * as Entity from "./Entity.js"
import type * as Relation from "./Relation.js"
import type * as Prefab from "./Prefab.js"

/** Structural edits are queued in call order and become visible at a phase boundary. */
export interface Commands<C extends Component.Any = Component.Any, L extends Relation.Any = Relation.Any> {
  readonly spawn: <const L extends Prefab.Layout<C>>(prefab: Prefab.Prefab<L>, props: Prefab.Props<NoInfer<L>>) => Entity.Entity
  readonly attach: <T extends C>(id: Entity.Entity, component: T,
    ...args: T extends Component.Tag ? [] : [value: Component.Data<T>]) => undefined
  readonly detach: (id: Entity.Entity, component: C) => undefined
  readonly relate: (source: Entity.Entity, relation: L, target: Entity.Entity) => undefined
  readonly unrelate: (source: Entity.Entity, relation: L, target: Entity.Entity) => undefined
  readonly despawn: (id: Entity.Entity) => undefined
}
