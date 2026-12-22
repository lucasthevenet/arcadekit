import type { Entity } from "../Entity.js"
import type * as Relation from "../Relation.js"
import type * as Message from "../../Message.js"
import type * as Event from "../../Event.js"
import * as Input from "../../Input.js"
import { inputReader } from "../../internal/roster.js"
import { PhysicsContacts, type ContactSource, type Frame } from "../../internal/world.js"
import type * as Component from "../Component.js"
import * as Phase from "../Phase.js"
import type * as Resource from "../Resource.js"
import * as System from "../System.js"
import { rows, synchronous } from "./rows.js"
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
    const q = spec.query
    if (q) {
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
    validate(input: Input.Layout, events: readonly Event.Any[], messages: readonly Message.Any[]) {
      for (const { name, spec } of plan) {
        for (const [key, control] of Object.entries(spec.input?.controls ?? {})) {
          if (input.controls[key]?._tag !== control._tag) throw new TypeError(`Missing or incompatible input ${key} in ${name}`)
        }
        for (const message of spec.messages ?? []) {
          if (message.source !== undefined || !messages.includes(message)) {
            throw new TypeError(`Undeclared game message ${message.tag} in ${name}`)
          }
        }
        for (const event of spec.events ?? []) {
          if (!events.includes(event)) throw new TypeError(`Undeclared event ${event.tag} in ${name}`)
        }
      }
    },
    scene(declared: {
      readonly actions: readonly string[]
      readonly events: readonly string[]
      readonly messages: readonly string[]
    }): readonly string[] {
      const needed = new Set<string>()
      for (const { name, spec } of plan) {
        for (const action of Object.values(spec.actions ?? {})) {
          if (!declared.actions.includes(action.id)) {
            throw new TypeError(`The scene does not list ${action.id}, which ${name} reads`)
          }
          needed.add(action.id)
        }
        if (spec.input !== undefined && spec.actions !== undefined) {
          throw new TypeError(`${name} declares both input and actions`)
        }
        for (const message of spec.messages ?? []) {
          if (message.source !== undefined || !declared.messages.includes(message.tag)) {
            throw new TypeError(`Undeclared game message ${message.tag} in ${name}`)
          }
        }
        for (const event of spec.events ?? []) {
          if (!declared.events.includes(event.tag)) throw new TypeError(`Undeclared event ${event.tag} in ${name}`)
        }
      }
      return Object.freeze([...needed])
    },
    execute(draft: Draft, frame: Frame, update: () => void, gameplay: () => void) {
      for (const group of phases) {
        if (group.phase === Phase.decisions) update()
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
        if (group.phase === Phase.gameplay) gameplay()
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
    if (!spec.messages?.some(type => type.tag === message._tag)) throw new TypeError(`Undeclared message in ${system.name}`)
    outputs.push({ deliver: frame.send, value: message })
  }
  function emit(event: { readonly _tag: string }) {
    guard()
    if (!spec.events?.some(type => type.tag === event._tag)) throw new TypeError(`Undeclared event in ${system.name}`)
    outputs.push({ deliver: frame.record, value: event })
  }
  const keys = Object.keys(spec.input?.controls ?? {})
  const players = Object.freeze(frame.players.map(p => Object.freeze({
    ...p, input: Object.freeze(Object.fromEntries(keys.map(k => [k, p.input[k]])))
  })))
  // A system of a kernel scene reads actions by id and sees one entry per roster slot in place of `inputOf`.
  const read = (values: Readonly<Record<string, number | boolean | object>>) =>
    Object.freeze(Object.fromEntries(Object.entries(spec.actions ?? {}).map(([name, action]) =>
      [name, action.control._tag === "Axis" ? Number(values[action.id] ?? 0) : Number(values[action.id] ?? 0) !== 0])))
  const seats = spec.actions === undefined ? undefined : Object.freeze((frame.seats ?? []).map(seat =>
    Object.freeze({ slot: seat.slot, player: seat.player, input: read(seat.input) })))
  const links = (direction: "forward" | "reverse") => (id: Entity, relation: Relation.Any) => {
    guard()
    if (!spec.relations?.includes(relation)) throw new Error("Undeclared system relation")
    return related(draft.store, id, relation, direction)
  }
  const context = Object.freeze({
    targets: links("forward"), sources: links("reverse"),
    tick: frame.tick, dt: frame.dt, players,
    input: spec.actions === undefined ? players[0]?.input ?? (spec.input ?? Input.empty).neutral : read(frame.input),
    ...(seats !== undefined && { seats }),
    ...(spec.actions === undefined && {
      inputOf: inputReader(frame.roster, players, (spec.input ?? Input.empty).neutral)
    }),
    random: Object.assign(() => { guard(); return frame.random() }, {
      for(key: string) {
        guard()
        const draw = frame.random.for(key)
        return () => { guard(); return draw() }
      }
    }),
    resources: Object.freeze(resources),
    ...(spec.query && { rows: rows(draft, spec.query, guard) }),
    ...(spec.commands && draft.commands(guard, spec.relations ?? [])),
    ...(spec.messages && { send }),
    ...(spec.events && { emit })
  })
  try {
    synchronous(system.run(context as never))
  } finally {
    open = false
  }
  for (const { deliver, value } of outputs) deliver(value)
  const source = producer(system)
  if (source) frame.engine(source.type, () => source.read(draft.store.resources.get(source.resource)))
}
