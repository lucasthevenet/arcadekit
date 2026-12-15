import * as Schema from "effect/Schema"
import { freeze } from "../internal/data.js"
import type { Id, Request, Rule, Spec, Targets, ValueCodec } from "./types.js"

const ticks = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const positive = Schema.Int.check(Schema.isGreaterThan(0))

export function integer(n: number, min = 1) {
  if (!Number.isSafeInteger(n) || n < min) throw new RangeError(`Expected a safe integer of at least ${min}`)
  return n
}

export const table = <K extends string, V>(keys: readonly K[], make: (key: K) => V) =>
  Object.fromEntries(keys.map(key => [key, make(key)])) as Record<K, V>

function names<K extends string>(values: object) {
  if (!values || typeof values !== "object" || Array.isArray(values)) throw new TypeError("Expected a named set of values")
  const keys = Object.keys(values).sort() as K[]
  if (keys.some(id => !id.trim() || id === "__proto__")) throw new TypeError("Invalid ability, group or resource name")
  return Object.freeze(keys)
}

function numbers<K extends string>(keys: readonly K[]) {
  return Schema.Record(Schema.Literals(keys), ticks).check(Schema.makeFilter(values => Object.keys(values).length === keys.length))
}

export function compile<N extends string, T extends Targets, R extends string, G extends string>(spec: Spec<N, T, R, G>) {
  type A = Id<T>
  const { name, abilities } = spec
  const ids = names<A>(abilities)
  if (!name.trim() || !ids.length) throw new TypeError("Expected a named set of abilities")
  const pools = names<R>(spec.resources === undefined ? {} : spec.resources)
  const shared = names<G>(spec.groups === undefined ? {} : spec.groups)
  const resources = Object.freeze(table(pools, key => integer(spec.resources![key])))
  const groups = Object.freeze(table(shared, key => integer(spec.groups![key])))
  let maxRecovery = 0
  const rules = table(ids, key => {
    if (!abilities[key] || typeof abilities[key] !== "object" || Array.isArray(abilities[key])) {
      throw new TypeError(`Expected rules for ${key}`)
    }
    const { target, cost, group, charges, channel, cooldown = 0, windup = 0, recovery = 0, interruptible = true } = abilities[key]
    if (target !== undefined && !Schema.isSchema(target)) throw new TypeError(`Expected a target schema for ${key}`)
    integer(cooldown, 0)
    integer(windup, 0)
    maxRecovery = Math.max(maxRecovery, integer(recovery, 0))
    if (typeof interruptible !== "boolean") throw new TypeError("Expected a boolean interruptible flag")
    if (group !== undefined && !Object.hasOwn(groups, group)) throw new TypeError(`Unknown cooldown group ${group}`)
    if (charges !== undefined) {
      integer(charges.max)
      if (charges.recharge !== undefined) integer(charges.recharge)
    }
    const costs = names<R>(cost === undefined ? {} : cost).map(resource => {
      if (!Object.hasOwn(resources, resource)) throw new TypeError(`Unknown resource ${resource}`)
      const amount = integer(cost![resource]!)
      if (amount > resources[resource]) throw new RangeError(`Cost exceeds ${resource} capacity`)
      return { resource, amount }
    })
    const pulses = channel === undefined ? 1 : integer(channel.pulses)
    const every = channel === undefined ? 1 : integer(channel.every)
    const last = windup + (pulses - 1) * every
    integer(last + 1)
    const config: Rule<R, G> = freeze({
      cooldown, windup, recovery, interruptible,
      ...(group !== undefined && { group }),
      ...(charges && { charges: { ...charges } }),
      ...(channel && { channel: { pulses, every } }),
      ...(cost && { cost: { ...cost } })
    })
    return { config, costs, group, cooldown, windup, recovery, interruptible, pulses, every, last,
      max: charges?.max ?? null, recharge: charges?.recharge ?? 0, target }
  })

  const id = Schema.Literals(ids)
  // Mapping over keys erases their correspondence to the target codecs.
  const request = Schema.Union(ids.map(key => {
    const { target } = rules[key]
    return target === undefined ? Schema.TaggedStruct(key, {}) : Schema.TaggedStruct(key, { target })
  })) as ValueCodec<Request<T>, Request<T, "Encoded">>
  const pulse = Schema.Struct({ request, index: ticks, total: positive }).check(Schema.makeFilter(p =>
    p.total === rules[p.request._tag].pulses && p.index < p.total))
  const failure = Schema.Union([
    Schema.TaggedStruct("Busy", { ability: id, remaining: positive }),
    Schema.TaggedStruct("Recovering", { remaining: positive }),
    Schema.TaggedStruct("Cooldown", { remaining: positive }),
    Schema.TaggedStruct("SharedCooldown", { group: shared.length ? Schema.Literals(shared) : Schema.Never, remaining: positive }),
    Schema.TaggedStruct("NoCharges", { remaining: Schema.NullOr(positive) }),
    Schema.TaggedStruct("InsufficientResource", {
      resource: pools.length ? Schema.Literals(pools) : Schema.Never, needed: positive, available: ticks
    }),
    Schema.TaggedStruct("Idle", {}),
    Schema.TaggedStruct("Uninterruptible", { ability: id })
  ])
  const timer = Schema.Struct({ cooldown: ticks, charges: Schema.NullOr(ticks), recharge: ticks })
  const schema = Schema.Struct({
    name: Schema.Literal(name), resources: numbers(pools), groups: numbers(shared),
    timers: Schema.Record(id, timer),
    active: Schema.NullOr(Schema.Struct({ request, elapsed: ticks })), recovery: ticks
  }).check(Schema.makeFilter(s => {
    for (const p of pools) if (s.resources[p] > resources[p]) return false
    for (const g of shared) if (s.groups[g] > groups[g]) return false
    for (const key of ids) {
      const { max, cooldown, recharge } = rules[key]
      const t = s.timers[key]
      if (t.cooldown > cooldown || t.recharge > recharge) return false
      if (max === null ? t.charges !== null : t.charges === null || t.charges > max) return false
      if ((t.recharge > 0) !== (recharge > 0 && t.charges !== max)) return false
    }
    if (!s.active) return s.recovery <= maxRecovery
    const { request, elapsed } = s.active
    const rule = rules[request._tag]
    return s.recovery === 0 && elapsed <= rule.last &&
      s.timers[request._tag].cooldown === Math.max(0, rule.cooldown - elapsed) &&
      (rule.group === undefined || s.groups[rule.group] === Math.max(0, groups[rule.group] - elapsed))
  }))
  return { name, ids, resources, groups, shared, rules, id, request, pulse, failure, schema }
}
