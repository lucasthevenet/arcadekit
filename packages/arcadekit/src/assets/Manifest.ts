import type { Any } from "./reference.js"

export type Entries = Readonly<Record<string, Any>>
const title: unique symbol = Symbol("arcadekit/AssetBundle")
export type Bundle<T extends Entries = Entries> = T & { readonly [title]: string }

export function bundle<const T extends Entries>(name: string, entries: T): Bundle<T> {
  if (!name.trim()) throw new TypeError("Expected a bundle name")
  const refs = { ...entries }
  Object.defineProperty(refs, title, { value: name })
  return Object.freeze(refs) as Bundle<T>
}

/** Serializable descriptions exclude loader functions and live resources. */
export function version(id: string, refs: Bundle) {
  if (!id.trim()) throw new TypeError("Expected an asset manifest version")
  const entries = Object.fromEntries(Object.entries(refs).map(([key, ref]) => [key, Object.freeze({
    kind: ref.loader.kind, source: ref.source, variants: ref.variants, fallback: ref.fallback,
    priority: ref.priority, dependencies: Object.freeze(ref.dependencies.map(dep => dep.source))
  })]))
  return Object.freeze({ version: id, name: refs[title], entries: Object.freeze(entries) })
}
