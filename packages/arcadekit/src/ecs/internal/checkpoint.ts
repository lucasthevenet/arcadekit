import type * as Context from "effect/Context"
import { freeze } from "../../internal/data.js"
import { type Load, PhysicsLoad } from "../../internal/world.js"
import type * as Component from "../Component.js"
import type * as Relation from "../Relation.js"
import type * as Resource from "../Resource.js"
import type * as System from "../System.js"
import { graph, link, neighbors } from "./links.js"
import { allocate, checkKeys, codec, empty, handle, put, read, table, validate, type Store } from "./storage.js"

/** Serialize live rows, not spare capacity, borrowed buffers or cached query ranges. */
export function checkpoints(
  version: number, components: readonly Component.Any[], resources: readonly Resource.Any[],
  relations: readonly Relation.Any[], plan: readonly System.System[]
) {
  if (!Number.isSafeInteger(version) || version < 1) throw new RangeError("Invalid world version")
  const layout = freeze([
    version,
    components.map(c => [c.name, c.kind, c.kind === "Struct"
      ? Object.entries(c.fields).map(([name, field]) => [name, field.kind]) : []]),
    resources.map(r => r.name),
    relations.map(r => [r.name, r.kind, r.onDelete]),
    plan.map(s => [s.name, s.spec.phase, s.spec.every ?? 1])
  ])
  const signature = JSON.stringify(layout)

  function encode(store: Store) {
    const { generations, free } = store.roster
    const rows = components.map(c => {
      const data = table(store, c)
      const entries: unknown[] = []
      for (let i = 0; i < generations.length; i++) {
        if (!data.present[i]) continue
        const value = read(data, c, i)
        entries.push([i, c.kind === "Value" ? codec(c).encode(value) : value])
      }
      return entries
    })
    const links = relations.map(relation => {
      const { forward } = graph(store.graphs, relation)
      return [...forward.keys()].sort((a, b) => a - b)
        .flatMap(from => neighbors(forward, from).map(to => [from, to]))
    })
    return {
      layout, generations: generations.slice(), free: free.slice(), rows, links,
      resources: resources.map(r => codec(r).encode(store.resources.get(r)))
    }
  }

  function decode(raw: unknown, services: Context.Context<never>): Store {
    checkKeys(raw, ["layout", "generations", "free", "rows", "resources", "links"])
    const { generations, free, rows, resources: values, links } = raw
    if (JSON.stringify(raw.layout) !== signature) throw new TypeError("World layout or version mismatch")
    if (!Array.isArray(generations) || !Array.isArray(free) ||
        !Array.isArray(links) || links.length !== relations.length ||
        !Array.isArray(rows) || rows.length !== components.length ||
        !Array.isArray(values) || values.length !== resources.length) {
      throw new TypeError("Invalid world checkpoint")
    }
    const store = empty(components, relations)
    const vacant = new Set<number>()
    for (const index of free) {
      if (!Number.isSafeInteger(index) || index < 0 || index >= generations.length || vacant.has(index)) {
        throw new TypeError("Invalid free entity index")
      }
      vacant.add(index)
    }
    const ids = generations.map((generation, i) => {
      if (!Number.isSafeInteger(generation) || generation < 1 || (vacant.has(i) && generation < 2)) {
        throw new TypeError("Invalid generation")
      }
      return vacant.has(i) ? undefined : handle(i, generation)
    })
    store.roster = { ids, size: ids.length - free.length, generations: generations.slice(), free: free.slice() }
    components.forEach((c, index) => {
      const entries: unknown = rows[index]
      if (!Array.isArray(entries)) throw new TypeError(`Invalid table ${c.name}`)
      const data = allocate(c, entries.length ? ids.length : 0)
      let previous = -1
      for (const entry of entries) {
        if (!Array.isArray(entry) || entry.length !== 2) throw new TypeError(`Invalid row in ${c.name}`)
        const [i, value] = entry
        if (!Number.isSafeInteger(i) || i <= previous || !ids[i]) throw new TypeError(`Invalid entity in ${c.name}`)
        previous = i
        put(data, c, i, c.kind === "Value" ? freeze(codec(c).decode(value)) : validate(c, value))
      }
      store.tables.set(c, data)
    })
    resources.forEach((r, i) => {
      const load = (r as { readonly [PhysicsLoad]?: Load })[PhysicsLoad]
      store.resources.set(r, freeze(load ? load(values[i], services) : codec(r).decode(values[i])))
    })
    relations.forEach((relation, i) => {
      const edges: unknown = links[i]
      if (!Array.isArray(edges)) throw new TypeError("Invalid links")
      for (const pair of edges) {
        if (!Array.isArray(pair) || pair.length !== 2 || !pair.every(n => Number.isSafeInteger(n) && ids[n])) {
          throw new TypeError("Invalid relation endpoint")
        }
        link(graph(store.graphs, relation), relation, pair[0], pair[1])
      }
    })
    return store
  }
  return { encode, decode }
}
