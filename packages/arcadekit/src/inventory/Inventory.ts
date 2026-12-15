import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import { freeze } from "../internal/data.js"
import { entries, positive, type Amounts } from "./quantities.js"

export type { Amounts }

export interface Stack<K extends string> {
  readonly item: K
  readonly quantity: number
}

export interface State<N extends string, K extends string> {
  readonly inventory: N
  readonly slots: readonly (Stack<K> | null)[]
}

export interface Exchange<K extends string> {
  readonly take: Amounts<K>
  readonly give: Amounts<K>
  /** Must still be present after consumption, before outputs are added. */
  readonly keep?: Amounts<K>
}

export type Failure<K extends string> =
  | { readonly _tag: "MissingItem"; readonly item: K; readonly needed: number; readonly available: number }
  | { readonly _tag: "NoSpace"; readonly item: K; readonly needed: number; readonly available: number }
  | { readonly _tag: "EmptySlot"; readonly slot: number }
  | { readonly _tag: "OccupiedSlot"; readonly slot: number }

type Change<N extends string, K extends string> = Result.Result<State<N, K>, Failure<K>>

export interface Definition<N extends string, K extends string> {
  readonly name: N
  readonly items: readonly K[]
  readonly item: Schema.Codec<K>
  readonly slot: Schema.Codec<number>
  readonly failure: Schema.Codec<Failure<K>>
  readonly schema: Schema.Codec<State<N, K>>
  readonly limit: (item: K) => number
  readonly initial: (contents?: Amounts<K>) => State<N, K>
  readonly count: (state: State<N, K>, item: K) => number
  /** Units that would fit if only this item were added. */
  readonly space: (state: State<N, K>, item: K) => number
  readonly add: (state: State<N, K>, amounts: Amounts<K>) => Change<N, K>
  readonly remove: (state: State<N, K>, amounts: Amounts<K>) => Change<N, K>
  readonly exchange: (state: State<N, K>, change: Exchange<K>, times?: number) => Change<N, K>
  readonly move: (state: State<N, K>, from: number, to: number, quantity?: number) => Change<N, K>
  readonly discard: (state: State<N, K>, slot: number, quantity?: number) => Change<N, K>
  readonly transfer: (source: State<N, K>, target: State<N, K>, amounts: Amounts<K>) =>
    Result.Result<{ readonly source: State<N, K>; readonly target: State<N, K> }, Failure<K>>
}

const quantity = Schema.Int.check(Schema.isGreaterThan(0))
const available = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

/** A catalogue and a fixed slot layout. Each owner keeps its own immutable state. */
export function define<const N extends string, const K extends string>(spec: {
  readonly name: N
  readonly slots: number
  readonly items: { readonly [P in K]: { readonly stack: number } }
}): Definition<N, K> {
  type Bag = State<N, K>
  type Slots = Array<Stack<K> | null>
  type Pair = { readonly source: Bag; readonly target: Bag }
  const { name, slots: size } = spec
  const items = Object.freeze((Object.keys(spec.items) as K[]).sort())
  if (!name.trim() || !items.length || items.some(key => !key.trim())) throw new TypeError("Expected named inventory and items")
  if (positive(size) > 0xffff_ffff) throw new RangeError("Invalid slot count")
  const limits = new Map<K, number>()
  for (const key of items) {
    const stack = positive(spec.items[key].stack)
    positive(stack * size)
    limits.set(key, stack)
  }
  function limit(item: K) {
    const n = limits.get(item)
    if (n === undefined) throw new TypeError(`Unknown item ${item} in ${name}`)
    return n
  }

  const item = Schema.Literals(items)
  const slot = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: size - 1 }))
  const stack = Schema.Struct({ item, quantity }).check(Schema.makeFilter(s => s.quantity <= limit(s.item)))
  const schema = Schema.Struct({
    inventory: Schema.Literal(name),
    slots: Schema.Array(Schema.NullOr(stack)).check(Schema.isBetweenLength(size, size))
  })
  const detail = { item, needed: quantity, available }
  const failure = Schema.Union([
    Schema.TaggedStruct("MissingItem", detail), Schema.TaggedStruct("NoSpace", detail),
    Schema.TaggedStruct("EmptySlot", { slot }), Schema.TaggedStruct("OccupiedSlot", { slot })
  ])
  const valid = Schema.is(schema)
  const known = new WeakSet<Bag>()
  function verify(state: Bag) {
    if (known.has(state)) return
    if (!valid(state)) throw new TypeError(`Invalid inventory state for ${name}`)
    known.add(freeze(state))
  }
  function commit(slots: Slots): Bag {
    const state = freeze({ inventory: name, slots })
    known.add(state)
    return state
  }
  function count(slots: Bag["slots"], key: K) {
    let total = 0
    for (const s of slots) if (s?.item === key) total += s.quantity
    return total
  }

  // Consume from the last matching slot to keep early stacks full where possible.
  function take(slots: Slots, item: K, needed: number): Failure<K> | undefined {
    let rest = needed
    for (let i = size - 1; i >= 0 && rest; i--) {
      const s = slots[i]
      if (s?.item !== item) continue
      const n = Math.min(rest, s.quantity)
      slots[i] = n === s.quantity ? null : { item, quantity: s.quantity - n }
      rest -= n
    }
    if (rest) return { _tag: "MissingItem", item, needed, available: needed - rest }
  }

  // Fill existing stacks before opening empty slots. Work is bounded by slots, even for large requests.
  function give(slots: Slots, item: K, needed: number): Failure<K> | undefined {
    const max = limit(item)
    let rest = needed
    for (let i = 0; i < size && rest; i++) {
      const s = slots[i]
      if (s?.item !== item || s.quantity === max) continue
      const n = Math.min(rest, max - s.quantity)
      slots[i] = { item, quantity: s.quantity + n }
      rest -= n
    }
    for (let i = 0; i < size && rest; i++) {
      if (slots[i] !== null) continue
      const quantity = Math.min(rest, max)
      slots[i] = { item, quantity }
      rest -= quantity
    }
    if (rest) return { _tag: "NoSpace", item, needed, available: needed - rest }
  }

  function exchange(state: Bag, change: Exchange<K>, times = 1): Change<N, K> {
    verify(state)
    positive(times)
    const inputs = entries(change.take, limit, times)
    const outputs = entries(change.give, limit, times)
    const tools = change.keep === undefined ? [] : entries(change.keep, limit)
    const slots = state.slots.slice()
    for (const [key, n] of inputs) {
      const problem = take(slots, key, n)
      if (problem) return Result.fail(problem)
    }
    for (const [item, needed] of tools) {
      const available = count(slots, item)
      if (available < needed) return Result.fail({ _tag: "MissingItem", item, needed, available })
    }
    for (const [key, n] of outputs) {
      const problem = give(slots, key, n)
      if (problem) return Result.fail(problem)
    }
    return Result.succeed(inputs.length || outputs.length ? commit(slots) : state)
  }
  const add = (state: Bag, give: Amounts<K>) => exchange(state, { take: {}, give })
  const remove = (state: Bag, take: Amounts<K>) => exchange(state, { take, give: {} })

  function index(i: number) {
    if (!Number.isSafeInteger(i) || i < 0 || i >= size) throw new RangeError("Invalid slot index")
  }

  // An omitted destination discards exactly the selected units, even across duplicate stacks.
  function relocate(state: Bag, from: number, to: number | undefined, quantity?: number): Change<N, K> {
    verify(state)
    index(from)
    if (quantity !== undefined) positive(quantity)
    const source = state.slots[from]!
    if (!source) return Result.fail({ _tag: "EmptySlot", slot: from })
    const { item, quantity: available } = source
    const needed = quantity ?? available
    if (needed > available) return Result.fail({ _tag: "MissingItem", item, needed, available })
    if (from === to) return Result.succeed(state)
    const slots = state.slots.slice()
    slots[from] = available === needed ? null : { item, quantity: available - needed }
    if (to === undefined) return Result.succeed(commit(slots))
    const target = slots[to]!
    if (target && target.item !== item) {
      if (needed < available) return Result.fail({ _tag: "OccupiedSlot", slot: to })
      slots[from] = target
      slots[to] = source
    } else {
      const current = target?.quantity ?? 0
      const room = limit(item) - current
      if (room < needed) return Result.fail({ _tag: "NoSpace", item, needed, available: room })
      slots[to] = { item, quantity: current + needed }
    }
    return Result.succeed(commit(slots))
  }

  return Object.freeze({
    name, items, item, slot, failure, schema, limit, add, remove, exchange,
    move(state: Bag, from: number, to: number, quantity?: number) {
      index(to)
      return relocate(state, from, to, quantity)
    },
    discard: (state: Bag, slot: number, quantity?: number) => relocate(state, slot, undefined, quantity),
    initial(contents?: Amounts<K>) {
      const empty = commit(Array<null>(size).fill(null))
      if (contents === undefined) return empty
      return Result.getOrThrowWith(add(empty, contents), () => new RangeError("Initial items exceed inventory capacity"))
    },
    count(state: Bag, key: K) {
      verify(state)
      limit(key)
      return count(state.slots, key)
    },
    space(state: Bag, key: K) {
      verify(state)
      const max = limit(key)
      let room = 0
      for (const s of state.slots) {
        if (!s) room += max
        else if (s.item === key) room += max - s.quantity
      }
      return room
    },
    transfer(source: Bag, target: Bag, amounts: Amounts<K>): Result.Result<Pair, Failure<K>> {
      verify(source)
      verify(target)
      const batch = entries(amounts, limit)
      const from = source.slots.slice(), to = target.slots.slice()
      for (const [key, n] of batch) {
        const problem = take(from, key, n)
        if (problem) return Result.fail(problem)
      }
      for (const [key, n] of batch) {
        const problem = give(to, key, n)
        if (problem) return Result.fail(problem)
      }
      return Result.succeed(Object.freeze({ source: commit(from), target: commit(to) }))
    }
  })
}
