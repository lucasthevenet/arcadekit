import type { Batch } from "./Renderer.js"

export interface Keyed<N> {
  readonly key: string
  readonly _tag: string
  readonly children?: readonly N[]
}

export interface Item<N, T> {
  readonly object: T
  readonly compatible?: (node: N) => boolean
  readonly update: (node: N, previous: N | undefined) => void
  readonly destroy: () => void
}

interface Slot<N, T> {
  readonly item: Item<N, T>
  readonly children: Map<string, Slot<N, T>>
  node: N
}

/** Keys are local to one parent. A native object has exactly one owner until retirement. */
export function tree<N extends Keyed<N>, T>(
  root: T, create: (node: N) => Item<N, T>, place: (parent: T, child: T, index: number) => void
) {
  type Slots = Map<string, Slot<N, T>>
  const roots: Slots = new Map()

  function retire(slot: Slot<N, T>) {
    for (const child of slot.children.values()) retire(child)
    slot.item.destroy()
  }

  function sync(parent: T, slots: Slots, nodes: readonly N[]) {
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
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i]!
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
      const item = slot.item
      place(parent, item.object, i)
      item.update(node, previous)
      slot.node = node
      if (node.children || slot.children.size) sync(item.object, slot.children, node.children ?? [])
    }
  }

  return {
    update: (nodes: readonly N[]) => sync(root, roots, nodes),
    destroy() {
      for (const slot of roots.values()) retire(slot)
      roots.clear()
    }
  }
}

/** Scene replacement always gets a fresh root even when the view and keys are identical. */
export function layers<N, T extends { destroy(): void }>(make: (id: number) => T) {
  const live = new Map<number, T>()
  return {
    sync(batches: readonly Batch<N>[], draw: (layer: T, batch: Batch<N>, index: number) => void) {
      for (const [id, layer] of live) {
        if (batches.some(b => b.id === id)) continue
        live.delete(id)
        layer.destroy()
      }
      batches.forEach((batch, index) => {
        let layer = live.get(batch.id)
        if (!layer) {
          layer = make(batch.id)
          live.set(batch.id, layer)
        }
        draw(layer, batch, index)
      })
    },
    clear() {
      for (const layer of live.values()) layer.destroy()
      live.clear()
    }
  }
}
