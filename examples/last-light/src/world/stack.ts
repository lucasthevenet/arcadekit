import type { Layer } from "./layer.ts"

/** Several layers that act as one. */
export function stack(layers: readonly Layer[]): Layer {
  return {
    prepare: picture => {
      for (const layer of layers) layer.prepare?.(picture)
    },
    compute: pass => {
      for (const layer of layers) layer.compute?.(pass)
    },
    cast: (pass, map) => {
      for (const layer of layers) layer.cast?.(pass, map)
    },
    solid: pass => {
      for (const layer of layers) layer.solid?.(pass)
    },
    clear: pass => {
      for (const layer of layers) layer.clear?.(pass)
    }
  }
}
