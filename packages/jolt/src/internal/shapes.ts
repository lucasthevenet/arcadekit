import type { Native } from "./native.js"
import type { Space, Types } from "./space.js"

export function build<T extends Types>(native: Native, space: Space<T>, shape: T["shape"]): number {
  space.write(native.words, shape)
  native.send()
  const id = native.shape()
  if (id === 0) throw new TypeError(`Jolt cannot make this ${shape.kind}`)
  return id
}

/** Native shapes that live as long as a body has them, so all worlds of a match share one mesh. */
export class Shapes<T extends Types> {
  private readonly made = new Map<T["shape"] | string, { readonly id: number; users: number }>()
  constructor(private readonly native: Native, private readonly space: Space<T>) {}

  private keyOf(shape: T["shape"]) { return this.space.nameOf?.(shape) ?? shape }

  take(shape: T["shape"]): number {
    const key = this.keyOf(shape)
    let entry = this.made.get(key)
    if (!entry) this.made.set(key, entry = { id: build(this.native, this.space, shape), users: 0 })
    entry.users++
    return entry.id
  }
  leave(shape: T["shape"]) {
    const key = this.keyOf(shape), entry = this.made.get(key)!
    if (--entry.users > 0) return
    this.made.delete(key)
    this.native.unshape(entry.id)
  }
}
