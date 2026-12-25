/** `$` of one rule, and what runs the rule with it. It is made once per world plan and aimed at each tick. */
import type { Frame } from "../../internal/world.js"
import { PhysicsServices } from "../../internal/world.js"
import { byText, dueIn } from "../../internal/kernel/records.js"
import { freeze } from "../../internal/data.js"
import type * as Component from "../Component.js"
import type { Id } from "../Id.js"
import type * as Relation from "../Relation.js"
import { Owner, type Running } from "./catalog.js"
import { type Aim, define, part, type Place, seal } from "./lens.js"
import { chunks, finds, lease, type Lease, present, ranges, rows, synchronous } from "./rows.js"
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

  // What it reads and writes, under the names the rule chose
  const aims: (readonly [Component.Any, Aim])[] = []
  function bind(alias: string, source: Source, writable: boolean) {
    if (isResource(source)) {
      return void define(prototype, alias, {
        get: () => draft().store.resources.get(source),
        set: writable ? value => { draft().setResource(source, value) }
          : () => { throw new TypeError(`Cannot set ${source.name}, which ${name} only reads. List it in write`) }
      })
    }
    if (isRelation(source)) {
      return void define(prototype, alias, {
        get: () => {
          const ids = related(draft().store, self(), source, "forward")
          return source.kind === "many" ? ids : ids[0]
        }
      })
    }
    aims.push([source, part(prototype, alias, source, place, writable)])
  }
  for (const [alias, source] of Object.entries(spec.read)) bind(alias, source, false)
  for (const group of [spec.write, spec.change]) {
    for (const [alias, source] of Object.entries(group)) bind(alias, source, true)
  }
  if (holder?.kind === "Struct") bind("state", holder, true)
  const written = new Set([
    ...[...Object.values(spec.write), ...Object.values(spec.change)].filter(isComponent),
    ...holder?.kind === "Struct" ? [holder] : []
  ])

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
    const playerOf = () => table(draft().store, Owner).values.get(self().index) as string
    const inputOf = (player: string) => {
      let values = held.get(player)
      if (!values) {
        const { input = none, seats = [] } = now().now
        values = valuesOf(player === "anyone" ? input : seats.find(seat => seat.player === player)?.input ?? none)
        held.set(player, values)
      }
      return values
    }
    if (holder) define(prototype, "player", { get: playerOf })
    define(prototype, "input", { get: () => inputOf(holder ? playerOf() : "anyone") })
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
    if (beginning) throw new TypeError(`${name} cannot ${what} in init, before anybody can hear it. Set a timer with after`)
  }
  const methods = {
    get, targets, sources, spawn: does.spawn, relate: does.relate, unrelate: does.unrelate,
    send(to: Id | Component.Any, message: { readonly _tag: string }): undefined {
      heard("send")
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
    }),
    ...(holder !== undefined && spec.accepts.length > 0 && {
      after(key: string, ticks: number, message: { readonly _tag: string }): undefined {
        if (!spec.accepts.some(({ tag }) => tag === message._tag)) throw new TypeError(`${name} does not list ${message._tag} in accepts`)
        const timer = { key, due: dueIn(now().now.tick, ticks), message: freeze(message) }
        draft().timers(holder, self().index, timers =>
          [...timers.filter(one => one.key !== key), timer].sort((a, b) => byText(a.key, b.key)))
      },
      cancel(key: string): undefined {
        draft().timers(holder, self().index, timers => timers.filter(timer => timer.key !== key))
      }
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

  const packed = query && {
    ...query,
    read: Object.fromEntries(Object.entries(spec.read).filter((entry): entry is [string, Component.Any] => isComponent(entry[1]))),
    write: {
      ...Object.fromEntries([...Object.entries(spec.write), ...Object.entries(spec.change)]
        .filter((entry): entry is [string, Component.Struct | Component.Value] => isComponent(entry[1]))),
      ...holder?.kind === "Struct" && { state: holder }
    }
  }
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
        if (chunk && packed) return chunks(at.draft, packed, present(at.draft, query), { tick, dt, random }, chunk)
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
