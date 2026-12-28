/**
 * Give a node abilities, such as the spells of a mage or the boost of a car. The node casts one at a time.
 *
 * An ability has a price and a cast. The price is what it costs, how long it cools down and how many charges it has. The
 * cast is a `Timeline` that plays while the node is casting: windup, hits and recovery are waits and calls in it.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Input, Message, Node } from "arcadekit"
 * import { Ability } from "arcadekit/abilities"
 * import { Timeline } from "arcadekit/timeline"
 *
 * export const Pad = Input.actions("Pad", { Dash: Input.button(), Storm: Input.button(), Stop: Input.button() })
 * export class Refused extends Message.make("Refused", { reason: Ability.Refusal }) {}
 *
 * export class Mage extends Node.Service<Mage>()("Mage", {
 *   make: Effect.gen(function*() {
 *     const x = yield* Node.state(0)
 *     const hits = yield* Node.state(0)
 *     const spells = yield* Ability.make<{ Dash: { readonly by: number }; Storm: void }>()("Spells", {
 *       pools: { mana: { max: 10 } }
 *     }, spells => ({
 *       Dash: {
 *         charges: { max: 2, every: "3 seconds" },
 *         cast: ({ by }) => Timeline.call(x.update(x => x + by))
 *       },
 *       Storm: {
 *         cost: { mana: 6 }, cooldown: "10 seconds",
 *         cast: Timeline.sequence(
 *           Timeline.wait("500 millis"),
 *           Timeline.repeat(3, Timeline.sequence(Timeline.call(hits.update(n => n + 1)), Timeline.wait("200 millis"))),
 *           Timeline.call(spells.pools.mana.add(1))
 *         )
 *       }
 *     }))
 *     const refused = Effect.catch((reason: Ability.Refusal) => Node.announce(new Refused({ reason })))
 *     yield* Node.connect(Input.pressed(Pad.Dash), () => refused(spells.cast("Dash", { by: 40 })))
 *     yield* Node.connect(Input.pressed(Pad.Storm), () => refused(spells.cast("Storm")))
 *     yield* Node.connect(Input.pressed(Pad.Stop), () => spells.cancel)
 *     return { mana: spells.pools.mana.get, casting: spells.casting }
 *   })
 * }) {}
 * ```
 */
import type * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import { jsonOf } from "../internal/json.js"
import { cellOf, type Heard, signalOf } from "../internal/node/cell.js"
import { partsIn, secondsOf, timeOf, whole } from "../internal/node/clock.js"
import { type Holder, hold } from "../internal/node/mode.js"
import { type Playback, playbackOf, type Step } from "../internal/node/playback.js"
import { Channel, type Current, type Live, Making, pathOf, recallClock, type Run } from "../internal/node/tree.js"
import type { Given } from "../Mode.js"
import type { Deferred, Open, Wiring } from "../Node.js"
import type { Part } from "../timeline/Timeline.js"

/** Seconds, or null when no time makes a difference. */
const left = Schema.NullOr(Schema.Finite)

/**
 * Why an ability cannot be cast now. It is a schema, so a message can carry one.
 *
 * - `Busy`: another ability is being cast, or this one still is. `left` is when that ends by itself.
 * - `Cooldown`: the ability cools down, or its group does.
 * - `NoCharges`: `left` is when the next charge comes. Without `every` it comes with `grant` alone.
 * - `TooExpensive`: a pool does not hold what the ability costs.
 */
export type Refusal = typeof Refusal.Type
export const Refusal = Schema.Union([
  Schema.TaggedStruct("Busy", { ability: Schema.String, left }),
  Schema.TaggedStruct("Cooldown", { left: Schema.Finite }),
  Schema.TaggedStruct("NoCharges", { left }),
  Schema.TaggedStruct("TooExpensive", { pool: Schema.String, needs: Schema.Finite, has: Schema.Finite })
])

type Name<A> = keyof A & string
type Film = Part<never, any>

export interface Rules<Data, P extends string = string, G extends string = string> {
  /** What it takes from each pool when it is cast. Cancelling gives nothing back. */
  readonly cost?: { readonly [K in P]?: number }
  /** How long after it was cast it can be cast again. */
  readonly cooldown?: Duration.Input
  /** Casting it makes every ability of this group cool down. */
  readonly group?: G
  /** How many times it can be cast before it needs a new charge. One comes back each `every`, or with `grant` alone. */
  readonly charges?: { readonly max: number; readonly every?: Duration.Input }
  /** Whether `cancel` stops it. It does unless this is false. */
  readonly interruptible?: boolean
  /**
   * What casting it does. It can be a timeline, or a function that gives one for the data it was cast with. An Effect may
   * first declare what is there during the cast alone, such as a shield. It is the body of a mode, so it cannot read the
   * game. Do that in a `Timeline.call`.
   */
  readonly cast: Film | Effect.Effect<Film, never, any> | ((data: Data) => Film | Effect.Effect<Film, never, any>)
}
export type Abilities<A, P extends string = string, G extends string = string> = { readonly [K in Name<A>]: Rules<A[K], P, G> }

/** What an ability says beyond its rules, such as a cost of a pool that is not there. */
type Unknown<B, P extends string> = {
  readonly [K in keyof B]: { readonly [Rule in Exclude<keyof B[K], keyof Rules<any>>]: never } & (
    B[K] extends { readonly cost: infer Cost } ? { readonly cost: { readonly [Pool in Exclude<keyof Cost, P>]: never } } : unknown
  )
}

type NeedsOf<C> = C extends (...args: any) => infer Made ? NeedsOf<Made>
  : C extends Effect.Effect<infer Made, any, infer R> ? R | NeedsOf<Made>
  : C extends Part<any, infer R> ? Deferred<R> : never
type Needs<B> = { readonly [K in keyof B]: B[K] extends { readonly cast: infer C } ? NeedsOf<C> : never }[keyof B]

/** The ability that is being cast. Times are in seconds. */
export type Casting<A> = {
  readonly [K in Name<A>]: {
    readonly ability: K
    /** What it was cast with. */
    readonly data: A[K]
    /** How long it has been cast. */
    readonly at: number
    /** How long until it ends by itself, which is `Infinity` when it does not. */
    readonly left: number
  }
}[Name<A>]

/** The charges of an ability. Without a limit there are infinitely many. */
export interface Charges {
  readonly count: number
  readonly max: number
  /** Seconds until one comes back. Nothing, when they are full or come with `grant` alone. */
  readonly next: number | undefined
}

/** What an ability can cost, such as mana. */
export interface Pool {
  readonly get: Effect.Effect<number>
  /** Add some, or take some with a negative amount. It stays between 0 and its `max`. */
  readonly add: (amount: number) => Effect.Effect<void>
}

/** The abilities of a node. */
export interface Kit<in out A, P extends string = never> {
  /** Pay for an ability and start to cast it, or fail with why that is not possible now. */
  readonly cast: <K extends Name<A>>(ability: K, ...data: Given<A[K]>) => Effect.Effect<void, Refusal>
  /** Stop the cast, unless it is not interruptible. It gives back nothing. Says whether there was a cast to stop. */
  readonly cancel: Effect.Effect<boolean>
  /** What is being cast, if anything is. */
  readonly casting: Effect.Effect<Casting<A> | undefined>
  /** Why an ability cannot be cast now. Nothing, when it can. */
  readonly refusal: (ability: Name<A>) => Effect.Effect<Refusal | undefined>
  readonly charges: (ability: Name<A>) => Effect.Effect<Charges>
  /** Give an ability a charge back, or several. It never has more than its `max`. */
  readonly grant: (ability: Name<A>, count?: number) => Effect.Effect<void>
  readonly pools: { readonly [K in P]: Pool }
  /** A cast ended: by itself, or because it was cancelled. */
  readonly ended: Heard<{ readonly ability: Name<A>; readonly completed: boolean }>
}

export interface Options<P extends string, G extends string> {
  /** What abilities cost. A pool starts full unless `start` says otherwise. */
  readonly pools?: Readonly<Record<P, { readonly max: number; readonly start?: number }>>
  /** Cooldowns that several abilities share. */
  readonly groups?: Readonly<Record<G, Duration.Input>>
}

const natural = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
/** Cooldowns are the moment they end at, and charges are counted from the moment at which one began to come back, by the clock of the node. So nothing changes while time passes. */
type Ledger = typeof Ledger.Type
const Ledger = Schema.Struct({
  pools: Schema.Record(Schema.String, Schema.Finite),
  ready: Schema.Record(Schema.String, natural),
  groups: Schema.Record(Schema.String, natural),
  /** Only of an ability that does not have all of them. */
  charges: Schema.Record(Schema.String, Schema.Struct({ count: natural, since: natural }))
})

const ticks = (parts: number) => parts / whole
const each = <A, B>(all: Readonly<Record<string, A>>, change: (value: A) => B) =>
  Object.fromEntries(Object.entries(all).map(([name, value]) => [name, change(value)]))

/** The mode in which nothing is cast. A name with a slash cannot be mistaken for that of an ability. */
const idle = "/idle"
const playing = "Playback"

type Rule = Rules<unknown>

function check(node: Live, options: Options<string, string>, rules: Readonly<Record<string, Rule>>) {
  const fail = (what: string): never => { throw new TypeError(`${pathOf(node)}: ${what}`) }
  for (const [name, { max, start = max }] of Object.entries(options.pools ?? {})) {
    if (!(max > 0 && max < Infinity && start >= 0 && start <= max)) fail(`the pool ${name} starts with ${start} of ${max}`)
  }
  for (const duration of Object.values(options.groups ?? {})) partsIn(node.tree, duration)
  for (const [name, { cost = {}, cooldown = 0, group, charges }] of Object.entries(rules)) {
    if (!name.trim() || name.includes("/")) fail(`${JSON.stringify(name)} cannot name an ability`)
    for (const [pool, amount = 0] of Object.entries(cost)) {
      const max = options.pools && Object.hasOwn(options.pools, pool) ? options.pools[pool]!.max : fail(`${name} costs ${pool}, which is not a pool`)
      if (!(amount >= 0 && amount <= max)) fail(`${name} costs ${amount} ${pool} of ${max}`)
    }
    if (group !== undefined && !(options.groups && Object.hasOwn(options.groups, group))) fail(`${name} is in ${group}, which is not a group`)
    if (charges && !(Number.isSafeInteger(charges.max) && charges.max > 0)) fail(`${name} has ${charges.max} charges`)
    for (const duration of [cooldown, charges?.every ?? 0]) partsIn(node.tree, duration)
  }
}

function offer(holder: Holder, options: Options<string, string>, abilities: (kit: Kit<any, any>) => Readonly<Record<string, Rule>>) {
  const { node } = holder, { tree } = node, pools = options.pools ?? {}, groups = options.groups ?? {}
  const ledger = cellOf<Ledger>(node, {
    pools: Object.fromEntries(Object.entries(pools).map(([name, { max, start = max }]) => [name, start])), ready: {}, groups: {}, charges: {}
  }, jsonOf(Ledger), {
    of: ({ pools, ready, groups, charges }) => ({
      pools, ready: each(ready, ticks), groups: each(groups, ticks), charges: each(charges, ({ count, since }) => ({ count, since: ticks(since) }))
    })
  })
  const ended = signalOf<{ readonly ability: string; readonly completed: boolean }>(new Channel({ node, at: node.signals++ }))
  const parts = (duration: Duration.Input) => partsIn(tree, duration)
  const seconds = (parts: number) => secondsOf(tree, parts)
  const time = () => {
    recallClock(node)
    return timeOf(node)
  }
  const ruleOf = (ability: string): Rule => {
    if (!Object.hasOwn(rules, ability)) throw new TypeError(`${pathOf(node)} has no ability ${JSON.stringify(ability)}`)
    return rules[ability]!
  }

  /** The charges there are now, and since when the next one comes back. */
  const chargesAt = (now: Ledger, ability: string, { max, every }: NonNullable<Rule["charges"]>) => {
    const { count, since } = now.charges[ability] ?? { count: max, since: time() }
    if (every === undefined || count >= max) return { count, since }
    const each = parts(every), back = Math.floor((time() - since) / each)
    return { count: Math.min(max, count + back), since: since + back * each }
  }
  const keep = (now: Ledger, ability: string, max: number, count: number, since: number): Ledger["charges"] => {
    const { [ability]: _, ...others } = now.charges
    return count >= max ? others : { ...others, [ability]: { count, since } }
  }
  const nextOf = ({ max, every }: NonNullable<Rule["charges"]>, { count, since }: { readonly count: number; readonly since: number }) =>
    count >= max || every === undefined ? undefined : seconds(since + parts(every) - time())

  const casting = Effect.flatMap(holder.now, (ability): Effect.Effect<{
    readonly ability: string; readonly data: unknown; readonly at: number; readonly left: number
  } | undefined> => {
    const film = holder.on()?.parts.get(playing) as Playback | undefined
    if (ability === idle || !film) return Effect.undefined
    return Effect.map(Effect.all([film.at, film.left]), ([at, left]) => ({ ability, data: holder.data(), at, left }))
  })
  const refusal = (ability: string): Effect.Effect<Refusal | undefined> => Effect.gen(function*() {
    const { cost = {}, group, charges } = ruleOf(ability)
    const now = yield* ledger.get, busy = yield* casting
    if (busy) return { _tag: "Busy", ability: busy.ability, left: busy.left === Infinity ? null : busy.left }
    const until = Math.max(now.ready[ability] ?? 0, group === undefined ? 0 : now.groups[group] ?? 0)
    if (until > time()) return { _tag: "Cooldown", left: seconds(until - time()) }
    if (charges) {
      const there = chargesAt(now, ability, charges)
      if (there.count === 0) return { _tag: "NoCharges", left: nextOf(charges, there) ?? null }
    }
    for (const [pool, needs = 0] of Object.entries(cost)) {
      const has = now.pools[pool]!
      if (needs > has) return { _tag: "TooExpensive", pool, needs, has }
    }
    return undefined
  })
  const pay = (ability: string) => ledger.update(now => {
    const { cost = {}, cooldown, group, charges } = ruleOf(ability), there = charges && chargesAt(now, ability, charges)
    return {
      pools: Object.fromEntries(Object.entries(now.pools).map(([pool, has]) => [pool, has - (cost[pool] ?? 0)])),
      ready: cooldown === undefined ? now.ready : { ...now.ready, [ability]: time() + parts(cooldown) },
      groups: group === undefined ? now.groups : { ...now.groups, [group]: time() + parts(groups[group]!) },
      // A charge that is on its way comes when it was going to.
      charges: there ? keep(now, ability, charges.max, there.count - 1, there.count === charges.max ? time() : there.since) : now.charges
    }
  })
  const stop = (ability: string, completed: boolean) => Effect.andThen(holder.go(idle), ended.emit({ ability, completed }))

  const kit = {
    refusal, casting, ended,
    cast: (ability: string, data?: unknown) => Effect.gen(function*() {
      const no = yield* refusal(ability)
      if (no) return yield* Effect.fail(no)
      yield* pay(ability)
      yield* holder.go(ability, data)
    }),
    cancel: Effect.gen(function*() {
      const ability = yield* holder.now
      if (ability === idle || node.freed || ruleOf(ability).interruptible === false) return false
      yield* stop(ability, false)
      return true
    }),
    charges: (ability: string) => Effect.map(ledger.get, (now): Charges => {
      const { charges } = ruleOf(ability)
      if (!charges) return { count: Infinity, max: Infinity, next: undefined }
      const there = chargesAt(now, ability, charges)
      return { count: there.count, max: charges.max, next: nextOf(charges, there) }
    }),
    grant: (ability: string, count = 1) => ledger.update(now => {
      const { charges } = ruleOf(ability)
      if (!charges) throw new TypeError(`${ability} has no charges to give back`)
      if (!Number.isSafeInteger(count) || count < 1) throw new RangeError("Charges come back in whole numbers")
      const there = chargesAt(now, ability, charges)
      return { ...now, charges: keep(now, ability, charges.max, there.count + count, there.since) }
    }),
    pools: Object.fromEntries(Object.entries(pools).map(([pool, { max }]): [string, Pool] => [pool, {
      get: Effect.map(ledger.get, now => now.pools[pool]!),
      add: amount => ledger.update(now => {
        if (!Number.isFinite(amount)) throw new RangeError(`Cannot add ${amount} to ${pool}`)
        const has = now.pools[pool]!, next = Math.max(0, Math.min(max, has + amount))
        return next === has ? now : { ...now, pools: { ...now.pools, [pool]: next } }
      })
    }]))
  }
  const rules = abilities(kit as unknown as Kit<any, any>)
  check(node, options, rules)
  const modes = Object.entries(rules).map(([ability, { cast }]) => [ability, (data: never): Run => Effect.gen(function*() {
    const mode = yield* Making
    const made = typeof cast === "function" ? cast(data) : cast
    const film = Effect.isEffect(made) ? yield* made as Run<Film> : made
    const { playback, started } = playbackOf(mode, { play: film as unknown as Step, autoplay: true }, stop(ability, true))
    mode.parts.set(playing, playback)
    yield* started
  })] as const)
  return { offered: kit, modes: [[idle, Effect.void] as const, ...modes] }
}

/**
 * Give this node abilities. Name them with the data each is cast with, or `void`. Then say what they cost and share, and
 * how each one works. The function gets the abilities themselves, so that a cast can fill a pool.
 *
 * Casting starts at once: what stands at the start of the timeline has run when `cast` is done. Everything else goes with
 * the ticks from the next one on. The node can cast again when the timeline ends, so a recovery is a wait at the end.
 *
 * The data of a cast is saved, so it is plain data, as that of a mode. To remember a target, pass its `Node.self`.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const make = <A>() => <
  const P extends string = never, const G extends string = never,
  const B extends Abilities<A, NoInfer<P>, NoInfer<G>> = Abilities<A, NoInfer<P>, NoInfer<G>>
>(
  name: string, options: Options<P, G>, abilities: (kit: Kit<A, NoInfer<P>>) => B & Unknown<B, NoInfer<P>>
): Effect.Effect<Kit<A, P>, never, Current | Making | Wiring | Open<never, Needs<B>>> =>
  hold("Abilities", name, idle, holder => offer(holder, options, abilities as never)) as never
