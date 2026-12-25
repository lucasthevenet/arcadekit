import type * as V from "vgpu"

/** The targets and buffers of vgpu have `destroy` as well, but their types do not say so. */
type Kept = { dispose(): void } | { destroy(): void } | V.Target | V.StorageBuffer

function giveBack(thing: Kept) {
  const it = thing as { readonly dispose?: () => void; readonly destroy: () => void }
  if (it.dispose) it.dispose()
  else it.destroy()
}

/** Remembers what one owner made on the graphics card, so that all of it can go at once. */
export function createShelf() {
  const kept: Kept[] = []
  return {
    keep<T extends Kept>(thing: T): T {
      kept.push(thing)
      return thing
    },
    /** The newest goes first, because it may read what was made before it. */
    clear() {
      for (const thing of kept.splice(0).reverse()) giveBack(thing)
    }
  }
}
