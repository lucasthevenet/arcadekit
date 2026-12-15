import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import { freeze } from "../internal/data.js"
import { compile, integer } from "./internal.js"
import type { Definition, Gain, RefundFailure, Spec, State, Status, TrainFailure, View } from "./types.js"

export type * from "./types.js"

/** One immutable progression table shared by any number of actors or profiles. */
export function define<const N extends string, const K extends string = never, const U extends string = never>(
  spec: Spec<N, K, U>
): Definition<N, K, U> {
  type Current = State<N, K>
  const { name } = spec
  const { levels, maxXp, earned, levelAt, unlocks, skills, get, level, skill, unlock, failure, schema } = compile(spec)
  const read = Schema.decodeUnknownSync(schema, { onExcessProperty: "error" })
  const views = new WeakMap<Current, View>()
  const empty = Object.freeze(Object.fromEntries(skills.map(k => [k, 0]))) as Current["ranks"]

  function remember(state: Current, level: number, spent: number) {
    const total = earned[level - 1]!
    const next = levels[level]?.xp ?? null
    const view = Object.freeze({
      level, floor: levels[level - 1]!.xp, next, remaining: next === null ? 0 : next - state.xp,
      earned: total, spent, points: total - spent
    })
    views.set(freeze(state), view)
    return view
  }
  function commit(xp: number, ranks: Current["ranks"], level: number, spent: number): Current {
    const state = { track: name, xp, ranks }
    remember(state, level, spent)
    return state
  }
  function view(state: Current): View {
    const cached = views.get(state)
    if (cached) return cached
    // Restored states have no cached totals. Validate the complete build before using it.
    read(state)
    let spent = 0
    for (const id of skills) spent += get(id).totals[state.ranks[id]]!
    return remember(state, levelAt(state.xp), spent)
  }

  const start = commit(0, empty, 1, 0)
  function initial(xp = 0): Current {
    if (integer(xp) > maxXp) throw new RangeError("Initial XP exceeds the level cap")
    return xp === 0 ? start : commit(xp, empty, levelAt(xp), 0)
  }
  function unlocked(state: Current, id: U) {
    const required = unlocks.get(id)
    if (required === undefined) throw new TypeError(`Unknown unlock ${id}`)
    return view(state).level >= required
  }
  function gain(state: Current, amount: number): Gain<N, K, U> {
    const before = view(state)
    const gained = Math.min(integer(amount), maxXp - state.xp)
    const xp = state.xp + gained
    const level = before.next !== null && xp >= before.next ? levelAt(xp) : before.level
    const crossed: number[] = [], rewards: U[] = []
    for (let n = before.level + 1; n <= level; n++) {
      crossed.push(n)
      for (const reward of levels[n - 1]!.unlocks ?? []) rewards.push(reward)
    }
    return Object.freeze({
      state: gained ? commit(xp, state.ranks, level, before.spent) : state,
      gained, overflow: amount - gained, levels: Object.freeze(crossed),
      points: earned[level - 1]! - before.earned, unlocks: Object.freeze(rewards)
    })
  }

  function reason(state: Current, skill: K): TrainFailure<K> | null {
    const { level, points } = view(state)
    const rule = get(skill)
    const cost = rule.costs[state.ranks[skill]]
    if (cost === undefined) return { _tag: "MaxRank", skill }
    if (level < rule.level) return { _tag: "LevelRequired", skill, level: rule.level }
    for (const [requires, rank] of rule.requires) {
      if (state.ranks[requires] < rank) return { _tag: "Prerequisite", skill, requires, rank }
    }
    if (cost > points) return { _tag: "InsufficientPoints", skill, needed: cost, available: points }
    return null
  }
  function status(state: Current, id: K): Status<K> {
    const failure = reason(state, id)
    const { costs } = get(id)
    const rank = state.ranks[id]
    return freeze({ rank, maxRank: costs.length, cost: costs[rank] ?? null, ready: !failure, failure })
  }
  function train(state: Current, skill: K): Result.Result<Current, TrainFailure<K>> {
    const failure = reason(state, skill)
    if (failure) return Result.fail(failure)
    const { level, spent } = view(state)
    const rank = state.ranks[skill]
    const ranks = { ...state.ranks, [skill]: rank + 1 }
    return Result.succeed(commit(state.xp, ranks, level, spent + get(skill).costs[rank]!))
  }
  function refund(state: Current, skill: K): Result.Result<Current, RefundFailure<K>> {
    const { level, spent } = view(state)
    const rule = get(skill)
    const current = state.ranks[skill]
    if (!current) return Result.fail({ _tag: "NotLearned", skill })
    for (const [dependent, rank] of rule.dependents) {
      if (state.ranks[dependent] > 0 && current <= rank) {
        return Result.fail({ _tag: "RequiredBy", skill, dependent, rank })
      }
    }
    const ranks = { ...state.ranks, [skill]: current - 1 }
    return Result.succeed(commit(state.xp, ranks, level, spent - rule.costs[current - 1]!))
  }
  function respec(state: Current) {
    const { level, spent } = view(state)
    return spent ? commit(state.xp, empty, level, 0) : state
  }
  return Object.freeze({
    name, levels, maxXp, skills, level, skill, unlock, failure, schema,
    get: (key: K) => get(key).spec, initial, view, unlocked, gain, status, train, refund, respec
  })
}
