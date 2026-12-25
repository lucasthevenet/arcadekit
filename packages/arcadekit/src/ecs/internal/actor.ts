/** `$` of one rule, and what runs the rule with it. It is made once per world plan and aimed at each tick. */
import type { Frame } from "../../internal/world.js"
import { PhysicsServices } from "../../internal/world.js"
import { freeze } from "../../internal/data.js"
import type * as Component from "../Component.js"
import type { Id } from "../Id.js"
import type * as Relation from "../Relation.js"
import { Owner, type Running } from "./catalog.js"
import { type Aim, define, part, type Place, pointer, seal } from "./lens.js"
import { keyOf } from "./names.js"
import { chunks, finds, lease, type Lease, present, ranges, rows, strips, synchronous } from "./rows.js"
import { isComponent, isRelation, isResource, type Kinded, type Source } from "./spec.js"
import { type Draft, read, related, table } from "./storage.js"

/** What a tick gives its rules. A world that is being made has a clock and random numbers, and nobody to hear it. */
export type Now = Pick<Frame, "tick" | "dt" | "random" | "services"> & Partial<Pick<Frame, "input" | "seats">>
export interface Turn {
  readonly draft: Draft
  readonly now: Now
}

const isId = (value: Id | Component.Any): value is Id => "generation" in value
const none: Readonly<Record<string, number>> = Object.freeze({})

/** Look at any entity. One that a rule of this phase removed is gone already, and a part nobody here has is absent. */
export function asking(draft: () => Draft) {
  return {
    has(entity: Id, component?: Component.Any) {
      const now = draft()
      return now.here(entity) && (component === undefined || now.store.tables.get(component)?.present[entity.index] === 1)
    },
    get(entity: Id, component: Component.Any) {
      const now = draft(), data = now.store.tables.get(component)
      return now.here(entity) && data?.present[entity.index] ? read(data, component, entity.index) : undefined
    },
    targets: (entity: Id, relation: Relation.Any) => related(draft().store, entity, relation, "forward"),
    sources: (entity: Id, relation: Relation.Any) => related(draft().store, entity, relation, "reverse")
  }
}

/** Change what entities there are and what they have. */
export function doing(draft: () => Draft) {
  return {
    spawn: (kind: Kinded, props?: unknown) => draft().spawn(kind, props),
    despawn: (entity: Id) => draft().despawn(entity),
    attach: (entity: Id, component: Component.Any, value?: unknown) => draft().attach(entity, component, value),
    detach: (entity: Id, component: Component.Any) => draft().detach(entity, component),
    relate: (source: Id, relation: Relation.Any, target: Id) => draft().relate("Relate", source, relation, target),
    unrelate: (source: Id, relation: Relation.Any, target: Id) => draft().relate("Unrelate", source, relation, target),
    send(to: Id | Component.Any, message: { readonly _tag: string }): undefined {
      draft().mail.push({ kind: "Entity", to, message: freeze(message) })
    }
  }
}

export function actor({ name, spec, holder, query }: Running) {
  const place: Place = { index: -1 }
  const prototype = {}
  let turn: Turn | undefined
  /** A rule that only begins has nobody to talk to yet. */
  let beginning = false

  const now = () => {
    if (!turn) throw new Error(`${name} is over. $ is only valid while its rule runs`)
    return turn
  }
  const draft = () => now().draft
  const self = () => {
    if (place.index < 0) throw new Error(`${name} is over. $ is only valid while its rule runs`)
    return draft().store.roster.ids[place.index]!
  }

  // What it reads and writes, each under its name
  const aims: (readonly [Component.Any, Aim])[] = []
  function bind(source: Source, writable: boolean) {
    if (isResource(source)) {
      return void define(prototype, keyOf(source.name), {
        get: () => draft().store.resources.get(source),
        set: writable ? value => { draft().setResource(source, value) }
          : () => { throw new TypeError(`Cannot set ${source.name}, which ${name} only reads. List it in write`) }
      })
    }
    if (isRelation(source)) return pointer(prototype, source, place, () => draft().store)
    aims.push([source, part(prototype, source, place, writable)])
  }
  const set = [...spec.write, ...spec.change]
  for (const source of spec.read) bind(source, false)
  for (const source of set) bind(source, true)
  if (holder?.kind === "Struct") aims.push([holder, part(prototype, holder, place, true, { name: "state" })])
  const written = new Set([...set.filter(isComponent), ...holder?.kind === "Struct" ? [holder] : []])

  const queries = Object.entries(spec.queries).map(([alias, q]) => [alias, q, rows(q)] as const)
  if (queries.length > 0) {
    define(prototype, "queries", { value: Object.freeze(Object.fromEntries(queries.map(([alias, , { view }]) => [alias, view]))) })
  }

  // The clock and the dice
  const random = Object.freeze(Object.assign(() => now().now.random(), {
    for: (key: string) => {
      const from = turn, next = now().now.random.for(key)
      return () => {
        if (turn !== from) throw new Error(`${name} is over. $ is only valid while its rule runs`)
        return next()
      }
    }
  }))
  let tick = 0, dt = 0
  define(prototype, "tick", { get: () => tick })
  define(prototype, "dt", { get: () => dt })
  define(prototype, "random", { value: random })

  // The controls
  const actions = Object.entries(spec.input).filter(([, { control }]) => control._tag !== "Choice")
  const valuesOf = (values: Readonly<Record<string, number>>) => Object.freeze(Object.fromEntries(actions.map(([alias, { id, control }]) =>
    [alias, control._tag === "Axis" ? values[id] ?? 0 : (values[id] ?? 0) !== 0])))
  let held = new Map<string, object>()
  if (Object.keys(spec.input).length > 0) {
    const ownerOf = () => table(draft().store, Owner).values.get(self().index) as string
    const inputOf = (player: string) => {
      let values = held.get(player)
      if (!values) {
        const { input = none, seats = [] } = now().now
        values = valuesOf(player === "anyone" ? input : seats.find(seat => seat.player === player)?.input ?? none)
        held.set(player, values)
      }
      return values
    }
    if (holder) define(prototype, "owner", { get: ownerOf })
    define(prototype, "input", { get: () => inputOf(holder ? ownerOf() : "anyone") })
    if (!holder) {
      define(prototype, "seats", {
        get: () => (now().now.seats ?? []).map(({ slot, player }) => ({ slot, player, input: inputOf(player) }))
      })
    }
  }

  // What it asks and does
  const { has, get, targets, sources } = asking(draft)
  const does = doing(draft)
  const heard = (what: string) => {
    if (beginning) throw new TypeError(`${name} cannot ${what} in init, before anybody can hear it. Set a timer in its state`)
  }
  const methods = {
    get, targets, sources, spawn: does.spawn, relate: does.relate, unrelate: does.unrelate,
    send(to: Id | Component.Any, message: { readonly _tag: string }): undefined {
      heard("send")
      if (!spec.sends.some(({ tag }) => tag === message._tag)) throw new TypeError(`${name} does not list ${message._tag} in sends`)
      does.send(to, message)
    },
    emit(message: { readonly _tag: string }): undefined {
      heard("emit")
      if (!spec.emits.some(({ tag }) => tag === message._tag)) throw new TypeError(`${name} does not list ${message._tag} in emits`)
      draft().mail.push({ kind: "Scene", message: freeze(message) })
    },
    ...(holder === undefined ? { has, despawn: does.despawn, attach: does.attach, detach: does.detach } : {
      has: (a: Id | Component.Any, b?: Component.Any) => isId(a) ? has(a, b) : has(self(), a),
      despawn: (entity: Id = self()) => does.despawn(entity),
      attach: (a: Id | Component.Any, b?: unknown, c?: unknown) =>
        isId(a) ? does.attach(a, b as Component.Any, c) : does.attach(self(), a, b),
      detach: (a: Id | Component.Any = holder, b?: Component.Any) => isId(a) ? does.detach(a, b!) : does.detach(self(), a)
    })
  }
  for (const [method, value] of Object.entries(methods)) define(prototype, method, { value })
  if (holder) define(prototype, "entity", { get: self })
  define(prototype, PhysicsServices as never, { enumerable: false, get: () => now().now.services })
  const $ = seal(prototype) as never

  function open(at: Turn) {
    if (turn?.now !== at.now) held = new Map()
    turn = at
    tick = at.now.tick
    dt = at.now.dt
    const shared: Lease = lease(at.draft, written, queries.map(([, q]) => q))
    for (const [component, aim] of aims) aim(table(at.draft.store, component))
    for (const [, , found] of queries) found.use(shared)
  }
  function close() {
    place.index = -1
    turn = undefined
    for (const [, , found] of queries) found.use(undefined)
  }

  const packed = [
    ...strips({ read: spec.read.filter(isComponent), write: spec.write.filter(isComponent), change: spec.change.filter(isComponent) }),
    ...holder?.kind === "Struct" ? [{ as: "state", component: holder, write: true }] : []
  ]
  const { step, chunk, on, init } = spec

  return {
    name,
    /** The step of this tick, for every entity the rule is on. */
    run(at: Turn) {
      const { store, gone } = at.draft
      if (query === undefined) {
        open(at)
        try { synchronous(step?.($)) } finally { close() }
        return
      }
      const runs = ranges(store, query)
      if (runs.length === 0) return
      open(at)
      try {
        if (chunk) return chunks(at.draft, packed, present(at.draft, query), { tick, dt, random }, chunk)
        if (!step) return
        for (const { start, end } of runs) {
          for (let index = start; index < end; index++) {
            if (gone.size !== 0 && gone.has(index)) continue
            place.index = index
            synchronous(step($))
          }
        }
      } finally {
        close()
      }
    },
    /** One thing that happened to one entity. A rule that sleeps, or that its entity lost, does not hear it. */
    handle(at: Turn, index: number, event: string, data?: unknown) {
      if (!query || at.draft.gone.has(index) || !finds(at.draft.store, query, index)) return
      open(at)
      place.index = index
      try { synchronous(on[event]!($, data as never)) } finally { close() }
    },
    begin(at: Turn, index: number) {
      if (!init) return
      open(at)
      beginning = true
      place.index = index
      try { synchronous(init($)) } finally {
        beginning = false
        close()
      }
    },
    awake: ({ draft }: Turn, index: number) =>
      query !== undefined && !draft.gone.has(index) && finds(draft.store, query, index)
  }
}
export type Actor = ReturnType<typeof actor>
