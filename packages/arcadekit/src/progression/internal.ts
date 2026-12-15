import * as Schema from "effect/Schema"
import { freeze } from "../internal/data.js"
import type { ValueCodec } from "../internal/protocol.js"
import type { Level, Skill, Spec, State } from "./types.js"

export function integer(value: number, min = 0) {
  if (!Number.isSafeInteger(value) || value < min) throw new RangeError(`Expected a safe integer of at least ${min}`)
  return value
}

function identifier(name: string) {
  if (typeof name !== "string" || !name.trim() || name === "__proto__") throw new TypeError("Invalid progression identifier")
}

function keys<K extends string>(record: object): readonly K[] {
  if (!record || typeof record !== "object" || Array.isArray(record)) throw new TypeError("Expected a record")
  const result = Object.keys(record).sort() as K[]
  for (const key of result) identifier(key)
  return Object.freeze(result)
}

interface Rule<K extends string> {
  readonly spec: Skill<K>
  readonly costs: readonly number[]
  /** Total price paid at each rank, including rank zero. */
  readonly totals: readonly number[]
  readonly level: number
  readonly requires: ReadonlyMap<K, number>
  readonly dependents: Map<K, number>
}

export function compile<N extends string, K extends string, U extends string>(spec: Spec<N, K, U>) {
  identifier(spec.name)
  if (!Array.isArray(spec.levels) || !spec.levels.length) throw new TypeError("Expected at least one level")
  const earned: number[] = []
  const unlocks = new Map<U, number>()
  const levels: Level<U>[] = []
  let maxXp = 0, points = 0
  for (const item of spec.levels) {
    const xp = integer(item.xp)
    if (levels.length ? xp <= maxXp : xp !== 0) throw new RangeError("Level thresholds must increase from zero")
    if (item.unlocks !== undefined && !Array.isArray(item.unlocks)) throw new TypeError("Expected level unlocks")
    const rewards = [...item.unlocks ?? []]
    for (const id of rewards) {
      identifier(id)
      if (unlocks.has(id)) throw new TypeError(`Duplicate unlock ${id}`)
      unlocks.set(id, levels.length + 1)
    }
    const bonus = item.points === undefined ? 0 : integer(item.points)
    points = integer(points + bonus)
    earned.push(points)
    levels.push({ xp, points: bonus, unlocks: rewards })
    maxXp = xp
  }
  freeze(levels)
  function levelAt(xp: number) {
    let low = 0, high = levels.length
    while (low + 1 < high) {
      const mid = low + Math.floor((high - low) / 2)
      if (levels[mid]!.xp <= xp) low = mid
      else high = mid
    }
    return low + 1
  }

  const skills = keys<K>(spec.skills === undefined ? {} : spec.skills)
  const rules = new Map<K, Rule<K>>()
  function get(key: K) {
    const rule = rules.get(key)
    if (!rule) throw new TypeError(`Unknown skill ${key}`)
    return rule
  }
  for (const key of skills) {
    const input = spec.skills![key]
    const level = input.level === undefined ? 1 : integer(input.level, 1)
    if (level > levels.length) throw new RangeError(`Unknown level for ${key}`)
    if (!Array.isArray(input.costs) || !input.costs.length) throw new TypeError(`Missing rank costs for ${key}`)
    const costs = [...input.costs]
    const totals = [0]
    for (const cost of costs) totals.push(integer(totals[totals.length - 1]! + integer(cost, 1)))
    const requires = new Map<K, number>()
    if (input.requires !== undefined) {
      for (const id of keys<K>(input.requires)) requires.set(id, integer(input.requires[id]!, 1))
    }
    const rule = freeze({ level, costs, ...(input.requires && { requires: { ...input.requires } }) })
    rules.set(key, { spec: rule, costs, totals, level, requires, dependents: new Map() })
  }
  for (const key of skills) {
    for (const [id, rank] of get(key).requires) {
      const prerequisite = get(id)
      if (rank > prerequisite.costs.length) throw new RangeError(`Unknown rank ${rank} of ${id}`)
      prerequisite.dependents.set(key, rank)
    }
  }

  // Check each branch independently. A shared ancestor costs only its highest required rank.
  for (const key of skills) {
    const needed = new Map<K, number>()
    const queue = [key]
    for (const id of queue) {
      for (const [parent, rank] of get(id).requires) {
        if (parent === key) throw new TypeError(`Skill prerequisite cycle at ${key}`)
        if (!needed.has(parent)) queue.push(parent)
        needed.set(parent, Math.max(rank, needed.get(parent) ?? 0))
      }
    }
    let budget = points - get(key).totals.at(-1)!
    for (const [id, rank] of needed) budget -= get(id).totals[rank]!
    if (budget < 0) throw new RangeError(`Maximum rank of ${key} exceeds available points`)
  }

  const skill = Schema.Literals(skills)
  const unlock = Schema.Literals(Object.freeze([...unlocks.keys()]))
  const level = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: levels.length }))
  const natural = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
  const positive = Schema.Int.check(Schema.isGreaterThan(0))
  const failure = Schema.Union([
    Schema.TaggedStruct("MaxRank", { skill }),
    Schema.TaggedStruct("LevelRequired", { skill, level }),
    Schema.TaggedStruct("Prerequisite", { skill, requires: skill, rank: positive }),
    Schema.TaggedStruct("InsufficientPoints", { skill, needed: positive, available: natural }),
    Schema.TaggedStruct("NotLearned", { skill }),
    Schema.TaggedStruct("RequiredBy", { skill, dependent: skill, rank: positive })
  ])
  // Read every saved key so even a non-strict decoder rejects a retired skill.
  const schema = Schema.Struct({
    track: Schema.Literal(spec.name),
    xp: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: maxXp })),
    ranks: Schema.Record(Schema.String, natural)
  }).check(Schema.makeFilter(({ xp, ranks }) => {
    if (Object.keys(ranks).length !== skills.length) return false
    const level = levelAt(xp)
    let budget = earned[level - 1]!
    for (const key of skills) {
      if (!Object.hasOwn(ranks, key)) return false
      const rank = ranks[key]!
      if (rank === 0) continue
      const rule = get(key)
      if (rank > rule.costs.length || level < rule.level) return false
      for (const [id, min] of rule.requires) if (ranks[id]! < min) return false
      budget -= rule.totals[rank]!
      if (budget < 0) return false
    }
    return true
  })) as unknown as ValueCodec<State<N, K>>
  return { levels, maxXp, earned, levelAt, unlocks, skills, get, level, skill, unlock, failure, schema }
}
