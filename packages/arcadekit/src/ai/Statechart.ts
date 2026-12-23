import * as Schema from "effect/Schema"
import type * as Message from "../Message.js"

interface Timer<S extends string> {
  readonly value: S
  readonly elapsed: number
}

/** Active leaf and its timers, with the outermost parent first. */
export interface State<N extends string = string, S extends string = string> extends Timer<S> {
  readonly chart: N
  readonly parents: readonly Timer<S>[]
}

export interface Frame<N extends string, S extends string> {
  readonly state: State<N, S>
  /** Leaf first. Empty when no transition fired. */
  readonly exited: readonly S[]
  /** Outermost newly active state first. */
  readonly entered: readonly S[]
}

type Target<S extends string, M> = S | {
  readonly target: S
  readonly when: (message: M, state: State<string, S>) => boolean
}

type Transitions<S extends string, M extends Message.Any> = {
  readonly [A in M as A["tag"]]?: Target<S, A["Type"]> | readonly Target<S, A["Type"]>[]
}

export interface Mode<S extends string, M extends Message.Any> {
  readonly parent?: S
  readonly initial?: S
  readonly on?: [M] extends [never] ? never : Transitions<S, M>
  readonly after?: { readonly ticks: number; readonly target: S }
}

export interface Chart<N extends string, S extends string, M extends Message.Any> {
  readonly name: N
  readonly schema: Schema.Codec<State<N, S>>
  readonly initial: () => State<N, S>
  /** Deliver one message without advancing time. */
  readonly send: (state: State<N, S>, message: M["Type"]) => Frame<N, S>
  /** Advance the active timers by one tick. At most one transition fires. */
  readonly step: (state: State<N, S>) => Frame<N, S>
  readonly matches: (state: State<N, S>, value: S) => boolean
}

const ticks = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const empty = Object.freeze([])

/** Compile a hierarchy with one active leaf. No clocks or mutable agent state live in the definition. */
export function make<const N extends string, const S extends string, const Accepts extends readonly Message.Any[] = readonly []>(
  spec: {
    readonly name: N
    readonly initial: NoInfer<S>
    /** What the chart can be told. `on` in a state says where each one leads. */
    readonly accepts?: Accepts
    readonly states: { readonly [K in S]: Mode<NoInfer<S>, NoInfer<Accepts>[number]> }
  }
): Chart<N, S, Accepts[number]> {
  type Current = State<N, S>
  type Accepted = Accepts[number]["Type"]
  const { name, initial, states } = spec
  const names = Object.keys(states) as S[]
  if (!name.trim() || !names.length || names.some(k => !k.trim())) throw new TypeError("Expected a named chart and states")
  const declared = new Set(names)
  const check = (key: S) => {
    if (!declared.has(key)) throw new TypeError(`Unknown state ${key} in ${name}`)
    return key
  }
  check(initial)
  const accepts = new Map<string, (value: unknown) => boolean>()
  for (const message of spec.accepts ?? []) {
    if (accepts.has(message.tag)) throw new TypeError(`${name} declares ${message.tag} twice`)
    accepts.set(message.tag, Schema.is(message))
  }

  const paths = new Map<S, readonly S[]>()
  const defaults = new Map<S, S>()
  const timers = new Map<S, { ticks: number; target: S }>()
  const handlers = new Map<S, Map<string, readonly Target<S, Accepted>[]>>()
  for (const key of names) {
    const mode = states[key]
    const path: S[] = []
    for (let id: S | undefined = key; id !== undefined; id = states[id].parent) {
      if (path.includes(id)) throw new TypeError(`Parent cycle at ${id}`)
      path.push(check(id))
    }
    paths.set(key, path.reverse())
    if (mode.parent !== undefined && states[mode.parent].initial === undefined) {
      throw new TypeError(`Missing initial child for ${mode.parent}`)
    }
    if (mode.initial !== undefined) {
      if (states[check(mode.initial)].parent !== key) throw new TypeError(`Expected a direct initial child of ${key}`)
      defaults.set(key, mode.initial)
    }
    if (mode.after !== undefined) {
      const { ticks, target } = mode.after
      if (!Number.isSafeInteger(ticks) || ticks < 1) throw new RangeError("Expected a positive timer in ticks")
      timers.set(key, { ticks, target: check(target) })
    }
    const table = new Map<string, readonly Target<S, Accepted>[]>()
    // `send` checks the tag and the fields of a message before it looks in this table.
    for (const [tag, raw] of Object.entries(mode.on ?? {})) {
      if (!accepts.has(tag)) throw new TypeError(`${name} does not list ${tag} in accepts`)
      const choices: readonly Target<S, Accepted>[] = Array.isArray(raw) ? raw : [raw]
      if (!choices.length) throw new TypeError(`Missing transition for ${key}.${tag}`)
      table.set(tag, choices.map((choice, i) => {
        if (typeof choice === "string") {
          if (i !== choices.length - 1) throw new TypeError("Unconditional transition must come last")
          return check(choice)
        }
        if (typeof choice.when !== "function") throw new TypeError("Expected a transition guard")
        return { target: check(choice.target), when: choice.when }
      }))
    }
    handlers.set(key, table)
  }

  const destinations = new Map<S, readonly S[]>()
  for (const key of names) {
    let leaf = key
    while (defaults.has(leaf)) leaf = defaults.get(leaf)!
    destinations.set(key, paths.get(leaf)!)
  }
  const value = Schema.Literals(names)
  const schema = Schema.Struct({
    chart: Schema.Literal(name), value, elapsed: ticks,
    parents: Schema.Array(Schema.Struct({ value, elapsed: ticks }))
  }).check(Schema.makeFilter(s => {
    const path = paths.get(s.value)!
    return !defaults.has(s.value) && s.parents.length + 1 === path.length &&
      s.elapsed < (timers.get(s.value)?.ticks ?? Infinity) &&
      s.parents.every((p, i) => p.value === path[i] && p.elapsed >= (s.parents[i + 1]?.elapsed ?? s.elapsed))
  }))
  const valid = Schema.is(schema)
  const known = new WeakSet<Current>()
  function remember(s: Current) {
    for (const timer of s.parents) Object.freeze(timer)
    Object.freeze(s.parents)
    known.add(Object.freeze(s))
    return s
  }
  function verify(s: Current) {
    if (known.has(s)) return
    if (!valid(s)) throw new TypeError(`Invalid state for ${name}`)
    remember(s)
  }
  function enter(path: readonly S[], retained: readonly Timer<S>[]): Current {
    const parents = path.slice(0, -1).map((value, i) => retained[i] ?? { value, elapsed: 0 })
    return remember({ chart: name, value: path[path.length - 1]!, elapsed: 0, parents })
  }
  const start = enter(destinations.get(initial)!, empty)
  function transition(s: Current, target: S): Frame<N, S> {
    const before = paths.get(s.value)!, after = destinations.get(target)!
    // Targeting an already active state explicitly re-enters that state.
    let keep = 0
    while (keep < before.length && before[keep] === after[keep] && before[keep] !== target) keep++
    const state = enter(after, s.parents.slice(0, keep))
    return Object.freeze({
      state, exited: Object.freeze(before.slice(keep).reverse()), entered: Object.freeze(after.slice(keep))
    })
  }
  const stay = (state: Current) => Object.freeze({ state, exited: empty, entered: empty })
  const advance = (elapsed: number) => {
    if (elapsed === Number.MAX_SAFE_INTEGER) throw new RangeError("State timer overflow")
    return elapsed + 1
  }
  return Object.freeze({
    name, schema,
    initial: () => start,
    matches(s: Current, value: S) {
      verify(s)
      return paths.get(s.value)!.includes(check(value))
    },
    send(s: Current, message: Accepted) {
      verify(s)
      if (!accepts.get(message._tag)?.(message)) throw new TypeError(`Invalid message for ${name}`)
      const path = paths.get(s.value)!
      for (let i = path.length - 1; i >= 0; i--) {
        const choices = handlers.get(path[i]!)!.get(message._tag)
        if (!choices) continue
        for (const choice of choices) {
          if (typeof choice === "string") return transition(s, choice)
          const allowed = choice.when(message, s)
          if (typeof allowed !== "boolean") throw new TypeError("A transition guard must return a boolean")
          if (allowed) return transition(s, choice.target)
        }
      }
      return stay(s)
    },
    step(s: Current) {
      verify(s)
      const parents = s.parents.length ? s.parents.map(p => ({ value: p.value, elapsed: advance(p.elapsed) })) : empty
      const next = { chart: name, value: s.value, elapsed: advance(s.elapsed), parents }
      for (let i = parents.length; i >= 0; i--) {
        const mode = parents[i] ?? next
        const timer = timers.get(mode.value)
        if (timer && mode.elapsed >= timer.ticks) return transition(next, timer.target)
      }
      return stay(remember(next))
    }
  })
}
