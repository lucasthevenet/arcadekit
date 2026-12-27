import type * as V from "vgpu"

/** Not exported, so a game cannot reach past `use`. */
const recipe = Symbol("Vgpu.resource")

interface Recipe<A> {
  make(gpu: V.Gpu, use: Use): A
  release(value: A): void
}

/** Something on the GPU that a paint can use. Create it with `Vgpu.resource`. */
export interface Resource<A> {
  readonly [recipe]: Recipe<A>
}

/** Get the value of a resource on the device in use now. The first call makes it. */
export type Use = <A>(resource: Resource<A>) => A

/** What can be released without being told how. vgpu's own targets and buffers can, but their types do not say so. */
type Releasable = { dispose(): void } | { destroy(): void } | V.Target | V.StorageBuffer

function free(value: unknown) {
  const it = value as { readonly dispose?: () => void; readonly destroy: () => void }
  if (it.dispose) it.dispose()
  else it.destroy()
}

/**
 * Describe something that lives on the GPU, such as a buffer, a target or a pipeline. Create it once, outside the paint.
 *
 * `make` runs when a paint first uses the resource, and again when one uses it after it was released or the device was
 * lost. It can use other resources, and open a `vgpu.frame` of its own, for example to draw a picture once. All canvases
 * of one `Vgpu.configure` share what it returns.
 *
 * The renderer calls the `dispose` or `destroy` of that value once no paint uses it, nor another resource made from it.
 * Pass `release` for a value that has neither.
 *
 * @example
 * ```ts
 * import { Vgpu } from "@arcadekit/vgpu"
 * import * as V from "vgpu"
 *
 * export const image = Vgpu.resource(gpu => V.target(gpu, { size: [320, 180], depth: true }))
 * export const maps = Vgpu.resource(
 *   gpu => ({
 *     height: V.texture(gpu, { kind: "2d", size: [64, 64], format: "r32float", usage: ["texture_binding"] }),
 *     color: V.texture(gpu, { kind: "2d", size: [64, 64], format: "rgba8unorm", usage: ["texture_binding"] })
 *   }),
 *   ({ height, color }) => {
 *     height.destroy()
 *     color.destroy()
 *   }
 * )
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function resource<A>(make: (gpu: V.Gpu, use: Use) => A, release: (value: A) => void): Resource<A>
export function resource<A extends Releasable>(make: (gpu: V.Gpu, use: Use) => A): Resource<A>
export function resource<A>(make: (gpu: V.Gpu, use: Use) => A, release: (value: A) => void = free): Resource<A> {
  return Object.freeze({ [recipe]: Object.freeze({ make, release }) })
}

export const isResource = (value: unknown): value is Resource<unknown> =>
  typeof value === "object" && value !== null && recipe in value

/** What one node uses, or what one resource was made with. All of it stays until `drop`. */
export interface Holder {
  readonly use: Use
  /** `use` for what the renderer makes itself. `key` stands for the resource. */
  readonly take: <A>(key: unknown, how: Recipe<A>) => A
  readonly drop: () => void
}

interface Entry {
  readonly key: unknown
  readonly value: unknown
  readonly release: () => void
  readonly parts: Holder
  holders: number
}

/**
 * Everything made on one device, once per key. What nothing holds stays until the next `sweep`, so another node can take
 * it over first.
 */
export type Store = ReturnType<typeof store>
export function store(gpu: V.Gpu) {
  const made = new Map<unknown, Entry>()
  const idle = new Set<Entry>()

  function create<A>(key: unknown, { make, release }: Recipe<A>): Entry {
    const parts = holder()
    try {
      const value = make(gpu, parts.use)
      const entry = { key, value, release: () => release(value), parts, holders: 0 }
      made.set(key, entry)
      return entry
    } catch (cause) {
      parts.drop()
      throw cause
    }
  }

  function holder(): Holder {
    const held = new Map<unknown, Entry>()
    function take<A>(key: unknown, how: Recipe<A>) {
      let entry = held.get(key)
      if (!entry) {
        entry = made.get(key) ?? create(key, how)
        entry.holders++
        idle.delete(entry)
        held.set(key, entry)
      }
      return entry.value as A
    }
    return {
      take,
      use: resource => take(resource, resource[recipe]),
      drop() {
        for (const entry of held.values()) if (--entry.holders === 0) idle.add(entry)
        held.clear()
      }
    }
  }

  return {
    holder,
    /** Release what nothing holds. */
    sweep() {
      let failure: { readonly cause: unknown } | undefined
      // What only an entry of this loop held becomes idle during it, so it is released after that entry.
      for (const entry of idle) {
        idle.delete(entry)
        made.delete(entry.key)
        try { entry.release() } catch (cause) { failure ??= { cause } }
        entry.parts.drop()
      }
      if (failure) throw failure.cause
    }
  }
}
