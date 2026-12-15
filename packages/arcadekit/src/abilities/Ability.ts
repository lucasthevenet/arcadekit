import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import { freeze } from "../internal/data.js"
import { compile, integer, table } from "./internal.js"
import type { CancelFailure, CastFailure, Definition, Id, Pulse, Request, Spec, State, Targets, Timers } from "./types.js"

export type * from "./types.js"

/** One shared definition, one immutable state per actor. Decide casts, then step once per tick. */
export function define<
  const N extends string, const T extends Targets, const R extends string = never, const G extends string = never
>(spec: Spec<N, T, R, G>): Definition<N, T, R, G> {
  type A = Id<T>
  type Current = State<N, T, R, G>
  type Problem = CastFailure<A, R, G>
  const { name, ids, resources, groups, shared, rules, id, request, pulse, failure, schema } = compile(spec)
  const check = Schema.decodeUnknownSync(Schema.toType(schema), { onExcessProperty: "error" })
  const read = Schema.decodeUnknownSync(Schema.toType(request), { onExcessProperty: "error" })
  const known = new WeakSet<Current>()
  function remember(s: Current) {
    known.add(freeze(s))
    return s
  }
  function verify(s: Current) {
    if (known.has(s)) return
    check(s)
    remember(s)
  }
  function lookup(key: A) {
    if (!Object.hasOwn(rules, key)) throw new TypeError(`Unknown ability ${key}`)
    return rules[key]
  }
  const full = remember({
    name, resources, groups: table(shared, () => 0), recovery: 0, active: null,
    timers: table(ids, key => ({ cooldown: 0, charges: rules[key].max, recharge: 0 }))
  })
  function initial(values?: Partial<Record<R, number>>) {
    if (values === undefined) return full
    if (typeof values !== "object" || values === null || Array.isArray(values)) throw new TypeError("Expected resource values")
    for (const key of Object.keys(values) as R[]) {
      if (!Object.hasOwn(resources, key) || integer(values[key]!, 0) > resources[key]) {
        throw new RangeError(`Invalid initial resource ${key}`)
      }
    }
    return remember({ ...full, resources: { ...resources, ...values } })
  }
  function reason(s: Current, key: A): Problem | null {
    const { group, costs } = lookup(key)
    if (s.active) {
      const ability = s.active.request._tag
      return { _tag: "Busy", ability, remaining: rules[ability].last - s.active.elapsed + 1 }
    }
    if (s.recovery) return { _tag: "Recovering", remaining: s.recovery }
    const t = s.timers[key]
    if (t.cooldown) return { _tag: "Cooldown", remaining: t.cooldown }
    if (group !== undefined && s.groups[group]) return { _tag: "SharedCooldown", group, remaining: s.groups[group] }
    if (t.charges === 0) return { _tag: "NoCharges", remaining: t.recharge || null }
    for (const { resource, amount } of costs) {
      const available = s.resources[resource]
      if (amount > available) return { _tag: "InsufficientResource", resource, needed: amount, available }
    }
    return null
  }

  function cast(s: Current, intent: Request<T>): Result.Result<Current, Problem> {
    verify(s)
    const request = read(intent)
    const key = request._tag
    const problem = reason(s, key)
    if (problem) return Result.fail(problem)
    const { costs, cooldown, group, recharge } = rules[key]
    const previous = s.timers[key]
    const next: Timers = {
      cooldown, charges: previous.charges === null ? null : previous.charges - 1,
      // Consecutive uses share a serial recharge clock. Spending again preserves its progress.
      recharge: previous.recharge || recharge
    }
    const paid: Record<R, number> = costs.length ? { ...s.resources } : s.resources
    for (const { resource, amount } of costs) paid[resource] -= amount
    return Result.succeed(remember({
      ...s, resources: paid, active: { request, elapsed: 0 },
      timers: { ...s.timers, [key]: next },
      groups: group === undefined ? s.groups : { ...s.groups, [group]: groups[group] }
    }))
  }

  function cancel(s: Current): Result.Result<Current, CancelFailure<A>> {
    verify(s)
    if (!s.active) return Result.fail({ _tag: "Idle" })
    const ability = s.active.request._tag
    if (!rules[ability].interruptible) return Result.fail({ _tag: "Uninterruptible", ability })
    return Result.succeed(remember({ ...s, active: null }))
  }

  function step(s: Current) {
    verify(s)
    let { active, recovery } = s
    let pulse: Pulse<T> | null = null
    if (recovery) recovery--
    if (active) {
      const { request, elapsed } = active
      const rule = rules[request._tag]
      const since = elapsed - rule.windup
      if (since >= 0 && since % rule.every === 0) {
        pulse = freeze({ request, index: since / rule.every, total: rule.pulses })
      }
      if (elapsed === rule.last) {
        active = null
        recovery = rule.recovery
      } else {
        active = { request, elapsed: elapsed + 1 }
      }
    }

    // Share the original tables on idle ticks. Each changed table is copied at most once.
    let timers: Record<A, Timers> | undefined
    for (const key of ids) {
      const t = s.timers[key]
      if (!t.cooldown && !t.recharge) continue
      let { charges, recharge } = t
      if (recharge) recharge--
      if (charges !== null && t.recharge === 1) {
        charges++
        if (charges !== rules[key].max) recharge = rules[key].recharge
      }
      timers ??= { ...s.timers }
      timers[key] = { charges, recharge, cooldown: Math.max(0, t.cooldown - 1) }
    }
    let groups: Record<G, number> | undefined
    for (const g of shared) {
      if (s.groups[g]) {
        groups ??= { ...s.groups }
        groups[g]--
      }
    }
    const state = !s.active && !s.recovery && !timers && !groups ? s : remember({
      ...s, active, recovery, timers: timers ?? s.timers, groups: groups ?? s.groups
    })
    return Object.freeze({ state, pulse })
  }

  return Object.freeze({
    name, ids, resources, groups, id, request, pulse, failure, schema, initial, cast, cancel, step,
    get: (key: A) => lookup(key).config,
    status(s: Current, key: A) {
      verify(s)
      const failure = reason(s, key)
      const group = rules[key].group
      return freeze({ ...s.timers[key], shared: group === undefined ? 0 : s.groups[group], ready: !failure, failure })
    },
    gain(s: Current, key: R, amount: number) {
      verify(s)
      if (!Object.hasOwn(resources, key)) throw new TypeError(`Unknown resource ${key}`)
      const n = Math.min(resources[key] - s.resources[key], integer(amount))
      return n === 0 ? s : remember({ ...s, resources: { ...s.resources, [key]: s.resources[key] + n } })
    },
    grant(s: Current, key: A, amount = 1) {
      verify(s)
      const { max } = lookup(key)
      const t = s.timers[key]
      if (max === null || t.charges === null) throw new TypeError(`No charge limit on ${key}`)
      const n = Math.min(max - t.charges, integer(amount))
      if (!n) return s
      const charges = t.charges + n
      const next = { ...t, charges, recharge: charges === max ? 0 : t.recharge }
      return remember({ ...s, timers: { ...s.timers, [key]: next } })
    }
  })
}
