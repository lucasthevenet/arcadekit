import { build } from "./build.js"
import type * as Component from "../Component.js"
import * as Query from "../Query.js"
import { keyOf } from "./names.js"
import { Owner } from "./owner.js"
import { Build, type Kinded, phases, Rule, type Source, type Spec, timersOf } from "./spec.js"

const options = {
  behavior: [
    "state", "read", "write", "change", "suspends", "queries", "input", "accepts", "emits", "sends", "spawns", "phase",
    "after", "before", "every", "init", "on", "step", "chunk"
  ],
  own: [
    "has", "can", "state", "read", "write", "queries", "input", "accepts", "emits", "sends", "spawns", "phase", "after",
    "before", "every", "init", "on", "step"
  ],
  system: [
    "read", "write", "queries", "input", "emits", "sends", "spawns", "phase", "after", "before", "every", "step"
  ]
} as const satisfies Readonly<Record<Spec["role"], readonly string[]>>

const list = <A>(items: readonly A[] | undefined) => Object.freeze([...items ?? []])

/** Two parts of one definition cannot answer to one name. */
export function distinct(owner: string, parts: readonly { readonly name: string }[]) {
  const names = new Map<string, string>()
  for (const part of parts) {
    if (part === undefined) throw new TypeError(`${owner} lists a part before it is declared`)
    const key = keyOf(part.name), other = names.get(key)
    if (other === part.name) throw new TypeError(`${owner}: ${other} is listed twice`)
    if (other !== undefined) throw new TypeError(`${owner}: ${part.name} and ${other} are both ${key} here. Rename one of them`)
    names.set(key, part.name)
  }
}

/** Put a rule on a value. What the types already refuse is said by name to a caller who has none. */
export function ruled<A extends { readonly name: string }>(value: A, role: Spec["role"], given: object) {
  const { name } = value
  const known: readonly string[] = options[role]
  for (const option of Object.keys(given)) {
    if (!known.includes(option)) throw new TypeError(`${name} has an unknown option ${option}`)
  }
  const from = given as Omit<Partial<Spec>, "queries"> & { readonly queries?: Readonly<Record<string, Query.Query | Kinded>> }
  const { phase = role === "system" ? "resolve" : "act", every = 1, input = {}, on = {}, init, step, chunk } = from
  if (!phases.includes(phase)) throw new TypeError(`${name} runs in ${phase}, which is no phase`)
  if (!Number.isSafeInteger(every) || every < 1) throw new RangeError(`${name} cannot step every ${every} ticks`)
  if (step && chunk) throw new TypeError(`${name} has both a step and a chunk. Keep one`)

  const write: readonly Source[] = list(from.write), change: readonly Source[] = list(from.change)
  // A behavior that hears a player looks at whose entity it is on, so it runs after whatever changes that.
  const implied = role === "behavior" && Object.keys(input).length > 0 && ![...from.read ?? [], ...write, ...change].includes(Owner)
  const read: readonly Source[] = list(implied ? [...from.read ?? [], Owner] : from.read)
  distinct(name, [...read, ...write, ...change])
  for (const { kind, name: mark } of [...write, ...change]) {
    if (kind === "Tag") throw new TypeError(`${name} writes the mark ${mark}. Use attach and detach`)
  }
  for (const other of from.suspends ?? []) {
    if (other?.[Rule]?.role !== "behavior" && other?.[Rule]?.role !== "own") {
      throw new TypeError(`${name} can suspend a behavior or the rule of an entity, and nothing else`)
    }
  }

  const heard = new Set<string>(timersOf(value as unknown as Component.Any))
  for (const { tag, source } of from.accepts ?? []) {
    if (source === "authority") throw new TypeError(`${name} cannot accept ${tag}, which the authority sends to a scene`)
    if (heard.has(tag)) throw new TypeError(`${name} hears ${tag} twice`)
    if (typeof on[tag] !== "function") throw new TypeError(`${name} accepts ${tag} and does not handle it in on`)
    heard.add(tag)
  }
  for (const action of Object.keys(input)) {
    if (heard.has(action)) throw new TypeError(`${name} hears ${action} twice. Give the action another name in input`)
    if (input[action]!.control._tag !== "Axis") heard.add(action)
  }
  for (const event of Object.keys(on)) {
    if (!heard.has(event)) {
      throw new TypeError(`${name} handles ${event}, which is no message in accepts, no button or choice in input and no timer in state`)
    }
  }

  const spec: Spec = Object.freeze({
    role, phase, every, read, write, change, suspends: list(from.suspends),
    queries: Object.freeze(Object.fromEntries(Object.entries(from.queries ?? {}).map(([as, query]) => [as, Query.compiled(query)]))),
    input: Object.freeze({ ...input }), accepts: list(from.accepts), emits: list(from.emits), sends: list(from.sends),
    spawns: list(from.spawns), after: list(from.after), before: list(from.before), on: Object.freeze({ ...on }),
    ...(init && { init }), ...(step && { step }), ...(chunk && { chunk })
  })
  return Object.assign(value, { [Rule]: spec, [Build]: build })
}
