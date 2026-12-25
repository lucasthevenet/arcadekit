import type { Entity } from "../Entity.js"
import type * as Relation from "../Relation.js"
import type * as Message from "../../Message.js"
import { PhysicsContacts, PhysicsServices, type ContactSource, type Frame } from "../../internal/world.js"
import type * as Component from "../Component.js"
import * as Phase from "../Phase.js"
import type * as Query from "../Query.js"
import type * as Resource from "../Resource.js"
import * as System from "../System.js"
import { queriesOf } from "./access.js"
import { lease, rows, synchronous } from "./rows.js"
import { type Draft, related } from "./storage.js"

function producer(system: System.System) {
  return (system.spec as { readonly [PhysicsContacts]?: ContactSource })[PhysicsContacts]
}

function unique(list: readonly { readonly name: string }[], kind: string) {
  if (new Set(list.map(item => item.name)).size !== list.length) throw new TypeError(`Duplicate ${kind} name`)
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
    produces: (type: Message.Any) => plan.some(system => producer(system)?.type === type),
    scene(declared: {
      readonly actions: readonly string[]
      readonly accepts: readonly string[]
      readonly emits: readonly string[]
    }): readonly string[] {
      const needed = new Set<string>()
      for (const { name, spec } of plan) {
        for (const action of Object.values(spec.actions ?? {})) {
          if (!declared.actions.includes(action.id)) {
            throw new TypeError(`The scene does not list ${action.id}, which ${name} reads`)
          }
          needed.add(action.id)
        }
        for (const { source, tag } of spec.sends ?? []) {
          if (source !== undefined) throw new TypeError(`${name} cannot send ${tag}, which only the ${source} sends`)
          if (!declared.accepts.includes(tag)) {
            throw new TypeError(`The scene does not list ${tag} in accepts, which ${name} sends`)
          }
        }
        for (const { tag } of spec.emits ?? []) {
          if (!declared.emits.includes(tag)) {
            throw new TypeError(`The scene does not list ${tag} in emits, which ${name} emits`)
          }
        }
      }
      return Object.freeze([...needed])
    },
    execute(draft: Draft, frame: Frame, handlers: () => void, step: () => void) {
      for (const group of phases) {
        if (group.phase === Phase.decisions) handlers()
        for (const system of group.systems) {
          if (frame.tick % (system.spec.every ?? 1)) continue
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
        if (group.phase === Phase.gameplay) step()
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
  // Preserve send/emit order while keeping handlers out of active row callbacks.
  type Value = { readonly _tag: string }
  const outputs: { deliver: (value: Value) => unknown; value: Value }[] = []
  function send(message: Value) {
    guard()
    if (!spec.sends?.some(({ tag }) => tag === message._tag)) {
      throw new TypeError(`${system.name} does not list ${message._tag} in sends`)
    }
    outputs.push({ deliver: frame.send, value: message })
  }
  function emit(message: Value) {
    guard()
    if (!spec.emits?.some(({ tag }) => tag === message._tag)) {
      throw new TypeError(`${system.name} does not list ${message._tag} in emits`)
    }
    outputs.push({ deliver: frame.record, value: message })
  }
  const read = (values: Readonly<Record<string, number>>) =>
    Object.freeze(Object.fromEntries(Object.entries(spec.actions ?? {}).map(([name, action]) =>
      [name, action.control._tag === "Axis" ? values[action.id] ?? 0 : (values[action.id] ?? 0) !== 0])))
  const seats = Object.freeze(frame.seats.map(seat =>
    Object.freeze({ slot: seat.slot, player: seat.player, input: read(seat.input) })))
  const links = (direction: "forward" | "reverse") => (id: Entity, relation: Relation.Any) => {
    guard()
    if (!spec.relations?.includes(relation)) throw new Error("Undeclared system relation")
    return related(draft.store, id, relation, direction)
  }
  const shared = lease(draft, queriesOf(spec))
  const borrow = (query: Query.Query) => rows(shared, query, guard)
  const context = Object.freeze({
    targets: links("forward"), sources: links("reverse"),
    tick: frame.tick, dt: frame.dt, input: read(frame.input), seats,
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
    ...(spec.emits && { emit }),
    [PhysicsServices]: frame.services
  })
  try {
    synchronous(system.run(context as never))
  } finally {
    open = false
  }
  for (const { deliver, value } of outputs) deliver(value)
  const source = producer(system)
  if (source) frame.engine(source.type, () => source.read(draft.store.resources.get(source.resource)), source.sides)
}
