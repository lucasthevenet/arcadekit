import { build } from "./build.js"
import * as Query from "../Query.js"
import { Build, phases, reserved, Rule, type Sources, type Spec } from "./spec.js"

const options = {
  behavior: [
    "state", "read", "write", "change", "without", "queries", "input", "accepts", "emits", "spawns", "phase", "after",
    "before", "every", "init", "on", "step", "chunk"
  ],
  own: [
    "has", "can", "state", "read", "write", "queries", "input", "accepts", "emits", "spawns", "phase", "every", "init",
    "on", "step"
  ],
  system: ["read", "write", "queries", "input", "emits", "spawns", "phase", "after", "before", "every", "step"]
} as const satisfies Readonly<Record<Spec["role"], readonly string[]>>

const map = <A, B>(record: Readonly<Record<string, A>> | undefined, f: (value: A) => B) =>
  Object.freeze(Object.fromEntries(Object.entries(record ?? {}).map(([name, value]) => [name, f(value)])))
const list = <A>(items: readonly A[] | undefined) => Object.freeze([...items ?? []])

/** Put a rule on a value. What the types already refuse is said by name to a caller who has none. */
export function ruled<A extends { readonly name: string }>(value: A, role: Spec["role"], given: object) {
  const { name } = value
  const known: readonly string[] = options[role]
  for (const option of Object.keys(given)) {
    if (!known.includes(option)) throw new TypeError(`${name} has an unknown option ${option}`)
  }
  const from = given as Omit<Partial<Spec>, "queries"> & { readonly queries?: Readonly<Record<string, Query.Query>> }
  const { phase = "gameplay", every = 1, input = {}, on = {}, init, step, chunk } = from
  if (!phases.includes(phase)) throw new TypeError(`${name} runs in ${phase}, which is no phase`)
  if (!Number.isSafeInteger(every) || every < 1) throw new RangeError(`${name} cannot step every ${every} ticks`)
  if (step && chunk) throw new TypeError(`${name} has both a step and a chunk. Keep one`)

  const names = new Set<string>()
  for (const group of [from.read, from.write, from.change] as readonly (Sources | undefined)[]) {
    for (const [alias, source] of Object.entries(group ?? {})) {
      if (reserved.has(alias)) throw new TypeError(`${name} calls a part ${alias}, which is a name of $`)
      if (names.has(alias)) throw new TypeError(`${name} calls two parts ${alias}`)
      if (source === undefined) throw new TypeError(`${name} names ${alias} before it is declared`)
      if (group !== from.read && source.kind === "Tag") throw new TypeError(`${name} writes the mark ${source.name}. Use attach and detach`)
      names.add(alias)
    }
  }

  const heard = new Set<string>()
  for (const { tag, source } of from.accepts ?? []) {
    if (source === "authority") throw new TypeError(`${name} cannot accept ${tag}, which the authority sends to a scene`)
    if (heard.has(tag)) throw new TypeError(`${name} accepts ${tag} twice`)
    if (Object.hasOwn(input, tag)) throw new TypeError(`${name} has ${tag} in both accepts and input`)
    if (typeof on[tag] !== "function") throw new TypeError(`${name} accepts ${tag} and does not handle it in on`)
    heard.add(tag)
  }
  for (const event of Object.keys(on)) {
    const pressed = Object.hasOwn(input, event) && input[event]!.control._tag !== "Axis"
    if (!heard.has(event) && !pressed) {
      throw new TypeError(`${name} handles ${event}, which is no message in accepts and no button or choice in input`)
    }
  }

  const spec: Spec = Object.freeze({
    role, phase, every,
    read: Object.freeze({ ...from.read }), write: Object.freeze({ ...from.write }), change: Object.freeze({ ...from.change }),
    without: list(from.without), queries: map(from.queries, Query.compiled), input: Object.freeze({ ...input }),
    accepts: list(from.accepts), emits: list(from.emits), spawns: list(from.spawns),
    after: list(from.after), before: list(from.before), on: Object.freeze({ ...on }),
    ...(init && { init }), ...(step && { step }), ...(chunk && { chunk })
  })
  return Object.assign(value, { [Rule]: spec, [Build]: build })
}
