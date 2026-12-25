import type * as Context from "effect/Context"
import type * as Schema from "effect/Schema"
import { freeze } from "../../internal/data.js"
import { jsonOf } from "../../internal/json.js"
import { byText } from "../../internal/kernel/records.js"
import { type Load, PhysicsLoad } from "../../internal/world.js"
import type * as Component from "../Component.js"
import type { Catalog, Kind, Running } from "./catalog.js"
import { graph, link, neighbors } from "./links.js"
import { allocate, cell, checkKeys, codec, empty, handle, put, type Store, type Table, table, type Timer, uncell } from "./storage.js"

type Codec = { readonly encode: (value: unknown) => unknown; readonly decode: (data: unknown) => unknown }

/** How one row of a component is written. A field that is not a number goes through its own schema. */
function rowCodec(component: Component.Any) {
  switch (component.kind) {
    case "Tag": return {
      write: () => true as unknown,
      read(data: unknown): unknown {
        if (data !== true) throw new TypeError(`Expected a mark for ${component.name}`)
        return true
      }
    }
    case "Value": return {
      write: (data: Table, index: number) => codec(component).encode(data.values.get(index)),
      read: (data: unknown): unknown => freeze(codec(component).decode(data))
    }
    case "Struct": {
      const fields = Object.entries(component.fields)
      const names = fields.map(([name]) => name)
      return {
        write: (data: Table, index: number): unknown => Object.fromEntries(fields.map(([name, field]) => {
          const held = uncell(field, data.columns[name]![index])
          return [name, field.kind === "value" ? codec(field as never).encode(held) : held]
        })),
        read(data: unknown): unknown {
          checkKeys(data, names)
          return Object.fromEntries(fields.map(([name, field]) =>
            [name, field.kind === "value" ? freeze(codec(field as never).decode(data[name])) : cell(field, data[name])]))
        }
      }
    }
  }
}

/** Serialize live rows, not spare capacity, borrowed buffers or cached query ranges. */
export function checkpoints(version: number, { components, resources, relations, kinds, rules }: Catalog, plan: readonly Running[]) {
  if (!Number.isSafeInteger(version) || version < 1) throw new RangeError("Invalid world version")
  const layout = freeze([
    version,
    components.map(c => [c.name, c.kind, c.kind === "Struct"
      ? Object.entries(c.fields).map(([name, field]) => [name, field.kind]) : []]),
    resources.map(r => r.name),
    relations.map(r => [r.name, r.kind, r.onDelete]),
    kinds.map(kind => [kind.name, kind.has.map(({ part }) => part.name), kind.can.map(({ part }) => part.name)]),
    plan.map(({ name, spec }) => [name, spec.phase, spec.every])
  ])
  const signature = JSON.stringify(layout)
  const rows_ = components.map(rowCodec)
  /** The rules with timers, and the messages that these carry. */
  const timed = rules.flatMap(({ name, holder, spec }) => holder && spec.accepts.length > 0 ? [{
    name, holder,
    messages: new Map(spec.accepts.map(type => [type.tag, jsonOf(type as unknown as Schema.ConstraintCodec<unknown, unknown>) as Codec]))
  }] : [])

  function encode(store: Store) {
    const { generations, free } = store.roster
    const rows = components.map((component, at) => {
      const data = table(store, component)
      const entries: unknown[] = []
      for (let i = 0; i < generations.length; i++) if (data.present[i]) entries.push([i, rows_[at]!.write(data, i)])
      return entries
    })
    const links = relations.map(relation => {
      const { forward } = graph(store.graphs, relation)
      return [...forward.keys()].sort((a, b) => a - b)
        .flatMap(from => neighbors(forward, from).map(to => [from, to]))
    })
    const timers = timed.map(({ holder, messages }) => [...table(store, holder).timers].sort(([a], [b]) => a - b)
      .map(([index, list]) => [index, list.map(({ key, due, message }) =>
        [key, due, message._tag, messages.get(message._tag)!.encode(message)])]))
    return {
      layout, generations: generations.slice(), free: free.slice(), rows, links, timers,
      resources: resources.map(r => codec(r).encode(store.resources.get(r)))
    }
  }

  function decode(raw: unknown, services: Context.Context<never>): Store {
    checkKeys(raw, ["layout", "generations", "free", "rows", "resources", "links", "timers"])
    const { generations, free, rows, resources: values, links, timers } = raw
    if (JSON.stringify(raw.layout) !== signature) throw new TypeError("World layout or version mismatch")
    if (!Array.isArray(generations) || !Array.isArray(free) ||
        !Array.isArray(links) || links.length !== relations.length ||
        !Array.isArray(rows) || rows.length !== components.length ||
        !Array.isArray(timers) || timers.length !== timed.length ||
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
    components.forEach((c, at) => {
      const entries: unknown = rows[at]
      if (!Array.isArray(entries)) throw new TypeError(`Invalid table ${c.name}`)
      const data = allocate(c, entries.length ? ids.length : 0)
      let previous = -1
      for (const entry of entries) {
        if (!Array.isArray(entry) || entry.length !== 2) throw new TypeError(`Invalid row in ${c.name}`)
        const [i, value] = entry
        if (!Number.isSafeInteger(i) || i <= previous || !ids[i]) throw new TypeError(`Invalid entity in ${c.name}`)
        previous = i
        put(data, c, i, rows_[at]!.read(value))
      }
      store.tables.set(c, data)
    })
    const found = ids.map((id, i) => id && kindOf(store, i))
    store.roster = { ids, kinds: found, size: ids.length - free.length, generations: generations.slice(), free: free.slice() }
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
    timed.forEach(({ name, holder, messages }, i) => {
      const data = table(store, holder)
      let previous = -1
      for (const [index, list] of timers[i] as readonly [number, readonly unknown[]][]) {
        if (!(index > previous) || !data.present[index] || !Array.isArray(list) || list.length === 0) {
          throw new TypeError(`Invalid timers of ${name}`)
        }
        previous = index
        const set = list.map((timer: unknown): Timer => {
          const [key, due, tag, body] = timer as readonly unknown[]
          const message = messages.get(tag as string)
          if (typeof key !== "string" || !Number.isSafeInteger(due) || !message) throw new TypeError(`Invalid timer of ${name}`)
          return { key, due: due as number, message: freeze(message.decode(body)) as Timer["message"] }
        })
        if (set.some((timer, n) => n > 0 && byText(set[n - 1]!.key, timer.key) >= 0)) throw new TypeError(`Invalid timers of ${name}`)
        data.timers.set(index, set)
      }
    })
    return store
  }

  /** What kind an entity is, which its parts have to agree with. */
  function kindOf(store: Store, index: number): Kind {
    const has = (component: Component.Any) => table(store, component).present[index] === 1
    const [kind, other] = kinds.filter(({ definition }) => has(definition))
    if (!kind || other || ![...kind.always].every(has) || components.some(c => has(c) && !kind.possible.has(c))) {
      throw new TypeError(`Entity ${index} has other parts than its kind`)
    }
    return kind
  }
  return { encode, decode }
}
