import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import { freeze } from "../internal/data.js"
import type { ValueCodec } from "../internal/protocol.js"

type Goals = Readonly<Record<string, number>>
type Quests = Readonly<Record<string, Goals>>
type Id<T> = keyof T & string
type Counts<T> = { readonly [K in Id<T>]: number }

export interface Spec<N extends string, Q extends Quests> {
  readonly name: N
  readonly quests: {
    readonly [K in keyof Q]: {
      readonly requires?: readonly NoInfer<Id<Q>>[]
      readonly objectives: Q[K]
    }
  }
}

export type Objective<Q extends Quests> = {
  [K in Id<Q>]: { readonly quest: K; readonly objective: Id<Q[K]> }
}[Id<Q>]

/** Each entry is null until accepted, then holds counts until permanently claimed. */
export interface State<N extends string, Q extends Quests> {
  readonly journal: N
  readonly entries: { readonly [K in Id<Q>]: null | Counts<Q[K]> | "Completed" }
}

export type Status = "Locked" | "Available" | "Active" | "Ready" | "Completed"

export type Failure<Q extends Quests> =
  | { readonly _tag: "Locked"; readonly quest: Id<Q>; readonly requires: Id<Q> }
  | { readonly _tag: "AlreadyActive"; readonly quest: Id<Q> }
  | { readonly _tag: "NotActive"; readonly quest: Id<Q> }
  | { readonly _tag: "NotReady"; readonly quest: Id<Q> }
  | { readonly _tag: "AlreadyCompleted"; readonly quest: Id<Q> }
  | ({ readonly _tag: "ObjectiveComplete" } & Objective<Q>)

type Change<N extends string, Q extends Quests> = Result.Result<State<N, Q>, Failure<Q>>

export interface View<Q extends Quests, K extends Id<Q>> {
  readonly status: Status
  readonly missing: readonly Id<Q>[]
  readonly objectives: readonly { readonly id: Id<Q[K]>; readonly current: number; readonly goal: number }[]
}

export interface Definition<N extends string, Q extends Quests> {
  readonly name: N
  readonly ids: readonly Id<Q>[]
  readonly id: Schema.Literals<readonly Id<Q>[]>
  readonly objective: ValueCodec<Objective<Q>>
  readonly failure: ValueCodec<Failure<Q>>
  readonly schema: ValueCodec<State<N, Q>>
  readonly initial: () => State<N, Q>
  readonly status: (state: State<N, Q>, quest: Id<Q>) => Status
  readonly view: <K extends Id<Q>>(state: State<N, Q>, quest: K) => View<Q, K>
  readonly accept: (state: State<N, Q>, quest: Id<Q>) => Change<N, Q>
  /** Add a positive integer, capped at the goal. Defaults to one. */
  readonly advance: (state: State<N, Q>, objective: Objective<Q>, amount?: number) => Change<N, Q>
  /** Clear an unclaimed quest and its progress. */
  readonly abandon: (state: State<N, Q>, quest: Id<Q>) => Change<N, Q>
  /** Complete a ready quest exactly once. The scene applies the reward. */
  readonly claim: (state: State<N, Q>, quest: Id<Q>) => Change<N, Q>
}

function keys<K extends string>(value: object): readonly K[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("Expected named quests and objectives")
  const ids = Object.keys(value) as K[]
  if (!ids.length || ids.some(id => !id.trim() || id === "__proto__")) throw new TypeError("Expected named quests and objectives")
  return Object.freeze(ids)
}

function positive(n: number) {
  if (!Number.isSafeInteger(n) || n < 1) throw new RangeError("Expected a positive quest amount")
  return n
}

/** Compile a prerequisite graph. Each player or party owns a separate journal. */
export function define<const N extends string, const Q extends Quests>(spec: Spec<N, Q>): Definition<N, Q> {
  type K = Id<Q>
  type Log = State<N, Q>
  const { name, quests } = spec
  if (!name.trim()) throw new TypeError("Expected a journal name")
  const ids = keys<K>(quests)
  const id = Schema.Literals(ids)
  const table = new Map<K, { requires: readonly K[]; goals: Goals; keys: readonly string[]; empty: Goals }>()
  for (const key of ids) {
    const { objectives, requires = [] } = quests[key]
    const names = keys<string>(objectives)
    if (!Array.isArray(requires) || new Set(requires).size !== requires.length) {
      throw new TypeError(`Invalid prerequisites for ${key}`)
    }
    const goals = Object.fromEntries(names.map(k => [k, positive(objectives[k]!)]))
    const empty = Object.freeze(Object.fromEntries(names.map(k => [k, 0])))
    table.set(key, { requires: [...requires], goals, keys: names, empty })
  }
  function get(key: K) {
    const rule = table.get(key)
    if (!rule) throw new TypeError(`Unknown quest ${key} in ${name}`)
    return rule
  }
  const visiting = new Set<K>(), visited = new Set<K>()
  function visit(key: K) {
    if (visited.has(key)) return
    if (visiting.has(key)) throw new TypeError(`Quest prerequisite cycle at ${key}`)
    visiting.add(key)
    for (const required of get(key).requires) visit(required)
    visiting.delete(key)
    visited.add(key)
  }
  for (const key of ids) visit(key)

  // Build one branch per quest to keep its objective names paired with its ID on the wire.
  const objective = Schema.Union(ids.map(key => Schema.Struct({
    quest: Schema.Literal(key), objective: Schema.Literals(get(key).keys)
  }))) as ValueCodec<Objective<Q>>
  const failure = Schema.Union([
    Schema.TaggedStruct("Locked", { quest: id, requires: id }),
    Schema.TaggedStruct("AlreadyActive", { quest: id }),
    Schema.TaggedStruct("NotActive", { quest: id }),
    Schema.TaggedStruct("NotReady", { quest: id }),
    Schema.TaggedStruct("AlreadyCompleted", { quest: id }),
    ...ids.map(key => Schema.TaggedStruct("ObjectiveComplete", {
      quest: Schema.Literal(key), objective: Schema.Literals(get(key).keys)
    }))
  ]) as ValueCodec<Failure<Q>>
  const fields = Object.fromEntries(ids.map(key => {
    const { goals, keys } = get(key)
    const progress = Schema.Struct(Object.fromEntries(keys.map(k =>
      [k, Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: goals[k]! }))])))
    return [key, Schema.NullOr(Schema.Union([Schema.Literal("Completed"), progress]))]
  }))
  // The dynamic fields above cover every quest, with exactly its own objective keys.
  const schema = Schema.Struct({ journal: Schema.Literal(name), entries: Schema.Struct(fields) })
    .check(Schema.makeFilter(s => ids.every(k =>
      s.entries[k] === null || get(k).requires.every(p => s.entries[p] === "Completed")))) as unknown as ValueCodec<Log>
  const check = Schema.decodeUnknownSync(schema, { onExcessProperty: "error" })
  const known = new WeakSet<Log>()
  function remember(state: Log) {
    known.add(freeze(state))
    return state
  }
  function verify(state: Log) {
    if (known.has(state)) return
    check(state)
    remember(state)
  }
  const start = remember({ journal: name, entries: Object.fromEntries(ids.map(k => [k, null])) as Log["entries"] })
  function update(state: Log, key: K, entry: Goals | null | "Completed"): Change<N, Q> {
    return Result.succeed(remember({ ...state, entries: { ...state.entries, [key]: entry } }))
  }
  function status(state: Log, key: K): Status {
    verify(state)
    const rule = get(key)
    const entry = state.entries[key]
    if (entry === null) return rule.requires.some(k => state.entries[k] !== "Completed") ? "Locked" : "Available"
    if (entry === "Completed") return "Completed"
    return rule.keys.every(k => (entry as Goals)[k] === rule.goals[k]) ? "Ready" : "Active"
  }
  function view<P extends K>(state: Log, quest: P): View<Q, P> {
    const current = status(state, quest)
    const rule = get(quest)
    const counts = state.entries[quest]
    return freeze({
      status: current, missing: rule.requires.filter(k => state.entries[k] !== "Completed"),
      objectives: rule.keys.map(k => ({
        id: k as Id<Q[P]>, goal: rule.goals[k]!,
        current: counts === null ? 0 : counts === "Completed" ? rule.goals[k]! : (counts as Goals)[k]!
      }))
    })
  }
  function accept(state: Log, quest: K): Change<N, Q> {
    verify(state)
    const rule = get(quest)
    const requires = rule.requires.find(k => state.entries[k] !== "Completed")
    if (requires !== undefined) return Result.fail({ _tag: "Locked", quest, requires })
    if (state.entries[quest] === "Completed") return Result.fail({ _tag: "AlreadyCompleted", quest })
    if (state.entries[quest] !== null) return Result.fail({ _tag: "AlreadyActive", quest })
    return update(state, quest, rule.empty)
  }
  function advance(state: Log, target: Objective<Q>, amount = 1): Change<N, Q> {
    verify(state)
    positive(amount)
    const { quest, objective } = target
    const { goals } = get(quest)
    if (!Object.hasOwn(goals, objective)) throw new TypeError(`Unknown objective ${quest}.${objective}`)
    const entry = state.entries[quest]
    if (entry === null) return Result.fail({ _tag: "NotActive", quest })
    if (entry === "Completed") return Result.fail({ _tag: "AlreadyCompleted", quest })
    const count = (entry as Goals)[objective]!, goal = goals[objective]!
    if (count === goal) return Result.fail({ _tag: "ObjectiveComplete", quest, objective })
    return update(state, quest, { ...entry, [objective]: count + Math.min(amount, goal - count) })
  }
  function close(state: Log, quest: K, claim: boolean): Change<N, Q> {
    const current = status(state, quest)
    if (current === "Completed") return Result.fail({ _tag: "AlreadyCompleted", quest })
    if (current === "Available" || current === "Locked") return Result.fail({ _tag: "NotActive", quest })
    if (claim && current !== "Ready") return Result.fail({ _tag: "NotReady", quest })
    return update(state, quest, claim ? "Completed" : null)
  }
  return Object.freeze({
    name, ids, id, objective, schema, failure, initial: () => start, view, status, accept, advance,
    abandon: (state: Log, quest: K) => close(state, quest, false),
    claim: (state: Log, quest: K) => close(state, quest, true)
  })
}
