import type * as Context from "effect/Context"
import { type Frame, type Geometry, PhysicsDebug, type Plan, type Transaction } from "../../internal/world.js"
import type * as Component from "../Component.js"
import type { Id } from "../Id.js"
import { compiled, type Query } from "../Query.js"
import type * as Resource from "../Resource.js"
import { asking, doing } from "./actor.js"
import { catalog, type Kind, type Running } from "./catalog.js"
import { checkpoints } from "./checkpoint.js"
import { count, ranges, snapshots, synchronous } from "./rows.js"
import { runner } from "./run.js"
import { hasRule, isComponent, isKind, type Kinded, type Ruled } from "./spec.js"
import { codec, Draft, empty, read, related, type Store, table } from "./storage.js"
import { freeze } from "../../internal/data.js"

export interface Members {
  readonly entities?: readonly Kinded[]
  readonly systems?: readonly Ruled[]
  readonly version?: number
}
export type Reader = ReturnType<typeof reading>
export type Writer = ReturnType<typeof writing>

/** Look into a world. A finished one is a value that never changes. */
function reading(draft: () => Draft | { readonly store: Store; readonly here: Draft["here"]; readonly gone: Draft["gone"] }, kinds: ReadonlyMap<unknown, Kind>) {
  const now = () => draft().store
  const asks = asking(draft as () => Draft)
  const listed = (component: Component.Any) => {
    if (!now().tables.has(component)) throw new TypeError(`Nothing in this world has ${component.name}`)
  }
  const find = (query: Query | Kinded) => {
    if (hasRule(query) && isKind(query) && !kinds.has(query)) throw new TypeError(`This scene has no ${query.name}. Add it to entities`)
    return compiled(query)
  }
  return {
    get size() { return now().roster.size },
    has: asks.has,
    get(entity: Id, component: Component.Any) {
      listed(component)
      return asks.get(entity, component)
    },
    targets: asks.targets,
    sources: asks.sources,
    resource(resource: Resource.Any) {
      const { resources } = now()
      if (!resources.has(resource)) throw new TypeError(`No rule of this world reads ${resource.name}`)
      return resources.get(resource)
    },
    count: (query: Query | Kinded) => count(ranges(now(), find(query))),
    rows: (query: Query | Kinded): readonly object[] => snapshots(now(), find(query))
  }
}

function writing(draft: () => Draft, kinds: ReadonlyMap<unknown, Kind>, hears: (tag: string) => boolean) {
  const base = reading(draft, kinds), does = doing(draft)
  return Object.freeze({
    ...base,
    get size() { return base.size },
    ...does,
    send(to: Id | Component.Any, message: { readonly _tag: string }): undefined {
      if (!hears(message._tag)) {
        throw new TypeError(`No entity of this scene accepts ${message._tag}. Add it to accepts of one that should`)
      }
      does.send(to, message)
    },
    set: (entity: Id, component: Component.Any, value: unknown) => draft().set(entity, component, value),
    setResource: (resource: Resource.Any, value: unknown) => draft().setResource(resource, value)
  })
}

const none: ReadonlySet<number> = new Set()
/** The solver a part or a message comes from, or that a system is. */
const engineOf = (one: object) => (one as { readonly engine?: string }).engine

/** One step of the plan, with the names of what it touches on its own entity and on the ones it looks for. */
function stepOf({ name, spec }: Running) {
  const queries = Object.values(spec.queries)
  const names = (parts: readonly { readonly name: string }[]) => Object.freeze([...new Set(parts.map(part => part.name))])
  return Object.freeze({
    name, phase: spec.phase, every: spec.every,
    reads: names([...spec.read, ...queries.flatMap(({ read, may, links }) => [...read, ...may, ...links])]),
    writes: names([...spec.write, ...queries.flatMap(({ write }) => write)]),
    changes: names([...spec.change, ...queries.flatMap(({ change }) => change)])
  })
}

/** Work out the rules of a scene and their order once. Each world that opens has its own rows. */
export function build({ entities = [], systems = [], version = 1 }: Members) {
  const parts = catalog(entities, systems)
  const { components, resources, relations, rules } = parts
  const kinds = new Map<unknown, Kind>(parts.kinds.map(kind => [kind.definition, kind]))
  const run = runner(parts, systems)
  const checkpoint = checkpoints(version, parts, run.plan)
  const steps = Object.freeze(run.plan.map(stepOf))
  const stores = new WeakMap<object, Store>()

  function publish(store: Store): Reader {
    const finished = { store, gone: none as Set<number>, here: Draft.prototype.here }
    const base = reading(() => finished, kinds)
    const view = Object.freeze({ ...base, size: store.roster.size })
    stores.set(view, store)
    return view
  }

  function lookup(previous: unknown) {
    const store = stores.get(previous as object)
    if (!store) throw new TypeError("Expected a snapshot of this world")
    return store
  }

  function fresh() {
    const store = empty(components, relations)
    for (const r of resources) store.resources.set(r, freeze(codec(r).check(r.initial())))
    return store
  }

  function open(store: Store) {
    const draft = new Draft(store, kinds)
    const guarded = () => {
      draft.check()
      return draft
    }
    return { draft, reader: Object.freeze(reading(guarded, kinds)), writer: writing(guarded, kinds, run.hears) }
  }

  function begin(previous: unknown): Transaction<Reader, Writer> {
    const { draft, reader, writer } = open(lookup(previous))
    return {
      reader, writer,
      execute: (frame, handlers, step) => run.execute(draft, frame, handlers, step),
      settle: frame => run.settle(draft, frame),
      finish() {
        draft.check()
        draft.revoke()
        return publish(draft.store)
      },
      revoke: () => draft.revoke()
    }
  }

  function initial(now: Pick<Frame, "tick" | "dt" | "random" | "services">, fill: (writer: Writer) => undefined): Reader {
    const { draft, writer } = open(fresh())
    try {
      synchronous(fill(writer))
      run.populate(draft, now)
      return publish(draft.store)
    } finally {
      draft.revoke()
    }
  }

  const plan: Plan<Reader, Writer>["~arcadekit/World"] = {
    produces: run.produces, begin, initial,
    wants: {
      actions: [...new Set(rules.flatMap(({ spec }) => Object.values(spec.input)))],
      tells: rules.flatMap(({ name, spec }) => spec.emits.map(message => ({ rule: name, message }))),
      unheard: rules.flatMap(({ name, spec }) => spec.sends.filter(({ tag }) => !run.hears(tag)).map(message => ({ rule: name, message }))),
      solvers: [
        ...parts.kinds.flatMap(({ name, has, can }) => [...has, ...can].map(({ part }) => ({ holder: name, needs: part }))),
        ...rules.flatMap(({ name, spec }) => spec.accepts.map(message => ({ holder: name, needs: message })))
      ].flatMap(({ holder, needs }) => {
        const engine = engineOf(needs)
        return engine === undefined || systems.some(system => engineOf(system) === engine) ? [] : [{ holder, engine }]
      })
    },
    encode: view => checkpoint.encode(lookup(view)),
    decode: (raw, services: Context.Context<never>) => publish(checkpoint.decode(raw, services)),
    metrics(view) {
      const store = lookup(view)
      let columnBytes = 0
      for (const { present, columns } of store.tables.values()) {
        columnBytes += present.byteLength
        for (const column of Object.values(columns)) if (!Array.isArray(column)) columnBytes += column.byteLength
      }
      const physics: Geometry[] = []
      for (const [resource, value] of store.resources) {
        const debug = (resource as { [PhysicsDebug]?: (value: unknown) => Geometry })[PhysicsDebug]
        if (debug) physics.push(debug(value))
      }
      return { entities: store.roster.size, slots: store.roster.ids.length, columnBytes, physics }
    },
    inspect(view, index) {
      const store = lookup(view)
      const { ids, size, kinds: of } = store.roster
      function find(start: number, step: number) {
        for (let i = start; i >= 0 && i < ids.length; i += step) if (ids[i]) return ids[i]
      }
      const entity = index === undefined ? find(0, 1) : ids[index]
      const position = index ?? entity?.index ?? 0
      const has = entity ? components.filter(c => isComponent(c) && table(store, c).present[entity.index]) : []
      const links = entity ? relations.map(relation => [relation.name, {
        sources: related(store, entity, relation, "reverse"), targets: related(store, entity, relation, "forward")
      }] as const).filter(([, { sources, targets }]) => sources.length > 0 || targets.length > 0) : []
      return {
        size, entity, kind: entity && of[entity.index]?.name,
        components: Object.fromEntries(has.map(c => [c.name, read(table(store, c), c, entity!.index)])),
        relations: Object.fromEntries(links),
        previous: find(Math.min(position - 1, ids.length - 1), -1)?.index,
        next: find(position + 1, 1)?.index,
        resources: Object.fromEntries(resources.map(r => [r.name, store.resources.get(r)])),
        plan: steps
      }
    }
  }
  return { plan, steps, lookup, open, run, publish }
}
export type Built = ReturnType<typeof build>
