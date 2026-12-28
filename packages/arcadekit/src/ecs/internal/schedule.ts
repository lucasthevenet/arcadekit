import type { Entity } from "../Entity.js"
import type * as Relation from "../Relation.js"
import type * as Message from "../../Message.js"
import { PhysicsContacts, PhysicsServices, type ContactSource, type Frame } from "../../internal/world.js"
import type * as Component from "../Component.js"
import * as Phase from "../Phase.js"
import type * as Query from "../Query.js"
import type * as Resource from "../Resource.js"
import * as System from "../System.js"
import { partsOf, readOf, strongest } from "../../internal/parts.js"
import { queriesOf } from "./access.js"
import { lease, rows, synchronous } from "./rows.js"
import { type Draft, related } from "./storage.js"

function producer(system: System.System) {
  return (system.spec as { readonly [PhysicsContacts]?: ContactSource })[PhysicsContacts]
}

function unique(list: readonly { readonly name: string }[], kind: string) {
  if (new Set(list.map(item => item.name)).size !== list.length) throw new TypeError(`Duplicate ${kind} name`)
}

interface Names {
  readonly has: (name: string) => boolean
}

export function schedule(
  components: readonly Component.Any[], resources: readonly Resource.Any[],
  relations: readonly Relation.Any[], systems: readonly System.System[]
) {
  unique(components, "component")
  unique(resources, "resource")
  unique(relations, "relation")
  const plan = System.plan(systems)
  const phases = Phase.order.map(phase => ({
    phase, systems: plan.filter(system => system.spec.phase === phase)
  }))
  for (const { name, spec } of plan) {
    for (const relation of spec.relations ?? []) {
      if (!relations.includes(relation)) throw new TypeError(`Unregistered relation ${relation.name} in ${name}`)
    }
    for (const q of queriesOf(spec)) {
      for (const c of [...Object.values(q.read), ...Object.values(q.write), ...q.with, ...q.without]) {
        if (!components.includes(c)) throw new TypeError(`Unregistered component ${c.name} in ${name}`)
      }
    }
    const aliases = new Set<string>()
    const seen = new Set<Resource.Any>()
    for (const [key, resource] of [...Object.entries(spec.read ?? {}), ...Object.entries(spec.write ?? {})]) {
      if (aliases.has(key) || seen.has(resource)) throw new TypeError(`Duplicate resource access in ${name}`)
      if (!resources.includes(resource)) throw new TypeError(`Unregistered resource ${resource.name} in ${name}`)
      aliases.add(key)
      seen.add(resource)
    }
  }

  return {
    plan,
    sends: (type: Message.Any) => plan.some(system =>
      producer(system)?.type === type || system.spec.sends?.some(it => it === type) === true),
    actions(listed: Names | undefined): readonly string[] {
      const needed = new Set<string>()
      for (const { name, spec } of plan) {
        for (const action of Object.values(spec.actions ?? {}).flatMap(partsOf)) {
          if (listed && !listed.has(action.id)) {
            throw new TypeError(`The game does not list ${action.id} in input, which ${name} reads`)
          }
          needed.add(action.id)
        }
      }
      return Object.freeze([...needed])
    },
    execute(draft: Draft, frame: Frame) {
      for (const group of phases) {
        for (const system of group.systems) {
          const { every = 1 } = system.spec
          // One that runs in every tick has to, however little of one passes, or it would lose that.
          if (every > 1 && !frame.passes(every)) continue
          if (system.spec.when) {
            const enabled = system.spec.when({ tick: frame.tick, dt: frame.dt })
            if (typeof enabled !== "boolean") throw new TypeError("System condition must return a boolean")
            if (!enabled) continue
          }
          if (frame.timer) {
            const start = frame.timer.now()
            run(system, draft, frame)
            frame.timer.system(system.name, group.phase, start, frame.timer.now())
          } else run(system, draft, frame)
        }
        draft.flush()
      }
    }
  }
}

function run(system: System.System, draft: Draft, frame: Frame) {
  const { spec } = system
  let open = true
  const guard = () => {
    if (!open) throw new Error(`System ${system.name} has expired`)
  }
  const resources = Object.create(null)
  for (const access of ["read", "write"] as const) {
    for (const [key, resource] of Object.entries(spec[access] ?? {})) {
      Object.defineProperty(resources, key, {
        enumerable: true,
        get() { guard(); return draft.store.resources.get(resource) },
        set(value: unknown) {
          guard()
          if (access !== "write") throw new TypeError(`Read-only resource ${key}`)
          draft.setResource(resource, value)
        }
      })
    }
  }
  // Handlers run once the system has returned, so none of them works inside a row callback.
  const sent: { readonly _tag: string }[] = []
  function send(message: { readonly _tag: string }) {
    guard()
    if (!spec.sends?.some(({ tag }) => tag === message._tag)) {
      throw new TypeError(`${system.name} does not list ${message._tag} in sends`)
    }
    sent.push(message)
  }
  const own = Object.entries(spec.actions ?? {}), all = frame.seats.map(({ input }) => (id: string) => input[id] ?? 0)
  const seats = Object.freeze(frame.seats.map(({ slot, player }, i) =>
    Object.freeze({ slot, player, input: Object.freeze(Object.fromEntries(own.map(([name, action]) => [name, readOf(action, all[i]!)]))) })))
  const links = (direction: "forward" | "reverse") => (id: Entity, relation: Relation.Any) => {
    guard()
    if (!spec.relations?.includes(relation)) throw new Error("Undeclared system relation")
    return related(draft.store, id, relation, direction)
  }
  const shared = lease(draft, queriesOf(spec))
  const borrow = (query: Query.Query) => rows(shared, query, guard)
  const context = Object.freeze({
    targets: links("forward"), sources: links("reverse"),
    tick: frame.tick, dt: frame.dt, input: Object.freeze(Object.fromEntries(own.map(([name, action]) => [name, strongest(action, all)]))), seats,
    random: Object.assign(() => { guard(); return frame.random() }, {
      for(key: string) {
        guard()
        const draw = frame.random.for(key)
        return () => { guard(); return draw() }
      }
    }),
    resources: Object.freeze(resources),
    ...(spec.query && { rows: borrow(spec.query) }),
    ...(spec.queries && {
      queries: Object.freeze(Object.fromEntries(Object.entries(spec.queries).map(([name, q]) => [name, borrow(q)])))
    }),
    ...(spec.commands && draft.commands(guard, spec.relations ?? [])),
    ...(spec.sends && { send }),
    [PhysicsServices]: frame.services
  })
  try {
    synchronous(system.run(context as never))
  } finally {
    open = false
  }
  sent.forEach(frame.send)
  const source = producer(system)
  if (source) frame.engine(source.type, () => source.read(draft.store.resources.get(source.resource)))
}
