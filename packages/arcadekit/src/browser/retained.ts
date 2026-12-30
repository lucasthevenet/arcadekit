export interface Keyed<N> {
  readonly key: string
  readonly _tag: string
  readonly children?: readonly N[]
  /** It is kept with all below it as it was, and not shown. */
  readonly hidden?: boolean
}

export interface Item<N, T> {
  readonly object: T
  readonly compatible?: (node: N) => boolean
  /** `shown` is false for a node that is kept hidden, and for all below it. */
  readonly update: (node: N, previous: N | undefined, shown: boolean) => void
  readonly destroy: () => void
}

interface Slot<N, T> {
  readonly item: Item<N, T>
  readonly children: Map<string, Slot<N, T>>
  node: N
}

/**
 * Keys are local to one parent. A native object has exactly one owner until retirement. `take` removes the object of a
 * hidden node from its parent, and `place` puts it back.
 */
export function tree<N extends Keyed<N>, T>(
  root: T, create: (node: N) => Item<N, T>, place: (parent: T, child: T, index: number) => void, take?: (child: T) => void
) {
  type Slots = Map<string, Slot<N, T>>
  const roots: Slots = new Map()

  function retire(slot: Slot<N, T>) {
    for (const child of slot.children.values()) retire(child)
    slot.item.destroy()
  }

  function sync(parent: T, slots: Slots, nodes: readonly N[], shown: boolean) {
    const names = new Set<string>()
    for (const node of nodes) {
      if (names.has(node.key)) throw new TypeError(`Duplicate render key ${node.key}`)
      names.add(node.key)
    }
    for (const [key, slot] of slots) {
      if (names.has(key)) continue
      slots.delete(key)
      retire(slot)
    }
    let index = 0
    for (const node of nodes) {
      let slot = slots.get(node.key)
      if (slot && (slot.node._tag !== node._tag || slot.item.compatible?.(node) === false)) {
        slots.delete(node.key)
        retire(slot)
        slot = undefined
      }
      const previous = slot?.node
      if (!slot) {
        slot = { item: create(node), node, children: new Map() }
        slots.set(node.key, slot)
      }
      const item = slot.item, seen = shown && !node.hidden
      if (!node.hidden) place(parent, item.object, index++)
      // One that stays hidden is the very same node.
      else if (previous === node) continue
      else take?.(item.object)
      item.update(node, previous, seen)
      slot.node = node
      if (node.children || slot.children.size) sync(item.object, slot.children, node.children ?? [], seen)
    }
  }

  return {
    update: (nodes: readonly N[]) => sync(root, roots, nodes, true),
    destroy() {
      for (const slot of roots.values()) retire(slot)
      roots.clear()
    }
  }
}
