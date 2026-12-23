import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import { freeze } from "../internal/data.js"
import type { ValueCodec } from "../internal/protocol.js"

export interface Phase<F extends string> {
  readonly id: F
  readonly mode?: "sequential" | "simultaneous"
  /** Positive simulation ticks per decision window. Omit for unlimited time. */
  readonly timeout?: number
}
export interface Spec<N extends string, P extends string, F extends string, A, I> {
  readonly name: N
  readonly players: readonly P[]
  readonly phases: readonly Phase<F>[]
  readonly decision: Schema.Codec<A, I>
  readonly rounds?: number
}
export type Initiative<P extends string> = Readonly<Partial<Record<P, number>>>
export interface Answer<P extends string, A> {
  readonly player: P
  readonly decision: A
}
export interface Submission<P extends string, A> extends Answer<P, A> {
  readonly turn: number
}
export interface State<N extends string, P extends string, A> {
  readonly game: N
  readonly turn: number
  readonly order: readonly P[]
  readonly next: readonly P[]
  readonly remaining: number | null
  readonly answers: readonly Answer<P, A>[]
}
export interface Window<P extends string, F extends string> {
  readonly turn: number
  readonly round: number
  readonly phase: F
  readonly mode: "sequential" | "simultaneous"
  readonly active: readonly P[]
}
export interface View<P extends string, F extends string> extends Window<P, F> {
  readonly pending: readonly P[]
  readonly remaining: number | null
  readonly finished: boolean
}
export interface Resolution<P extends string, F extends string, A> extends Window<P, F> {
  readonly answers: readonly Answer<P, A>[]
  /** Participants whose time ran out. The game chooses how to handle missed decisions. */
  readonly missed: readonly P[]
}
export interface Change<N extends string, P extends string, F extends string, A> {
  readonly state: State<N, P, A>
  readonly resolved: Resolution<P, F, A> | null
}
export type Failure =
  | { readonly _tag: "Finished" }
  | { readonly _tag: "Stale"; readonly turn: number }
  | { readonly _tag: "OutOfTurn" }
  | { readonly _tag: "AlreadySubmitted" }

export interface Definition<N extends string, P extends string, F extends string, A, I> {
  readonly name: N
  readonly players: readonly P[]
  readonly phases: readonly Phase<F>[]
  readonly player: Schema.Literals<readonly P[]>
  readonly phase: Schema.Literals<readonly F[]>
  readonly schema: ValueCodec<State<N, P, A>, State<N, P, I>>
  readonly submission: ValueCodec<Submission<P, A>, Submission<P, I>>
  readonly failure: ValueCodec<Failure>
  readonly initial: (initiative?: Initiative<P>) => State<N, P, A>
  readonly view: (state: State<N, P, A>) => View<P, F>
  /** Replace initiative for the next and subsequent rounds, without changing the current one. */
  readonly initiative: (state: State<N, P, A>, scores: Initiative<P>) => State<N, P, A>
  readonly submit: (state: State<N, P, A>, choice: Submission<P, A>) => Result.Result<Change<N, P, F, A>, Failure>
  readonly step: (state: State<N, P, A>) => Change<N, P, F, A>
}

const positive = Schema.Int.check(Schema.isGreaterThan(0))
const failure = Schema.Union([
  Schema.TaggedStruct("Finished", {}), Schema.TaggedStruct("Stale", { turn: positive }),
  Schema.TaggedStruct("OutOfTurn", {}), Schema.TaggedStruct("AlreadySubmitted", {})
])
function count(n: number) {
  if (!Number.isSafeInteger(n) || n < 1) throw new RangeError("Expected a positive safe integer")
  return n
}
function ids<K extends string>(list: readonly K[]) {
  if (!list.length || list.some(k => typeof k !== "string" || !k.trim()) || new Set(list).size !== list.length) {
    throw new TypeError("Expected distinct nonempty names")
  }
  return Object.freeze([...list])
}

/** A sequential phase opens one window per player. A simultaneous phase opens one for everyone. */
export function define<const N extends string, const P extends string, const F extends string, A, I>(
  spec: Spec<N, P, F, A, I>
): Definition<N, P, F, A, I> {
  type Current = State<N, P, A>
  const { name, rounds } = spec
  // Keep the decoded decision type in the constructors of what a scene declares with it.
  const decision = spec.decision as ValueCodec<A, I>
  ids([name])
  const players = ids(spec.players)
  const player = Schema.Literals(players)
  const phase = Schema.Literals(ids(spec.phases.map(p => p.id)))
  let size = 0
  const phases = Object.freeze(spec.phases.map(p => {
    const { id, mode = "sequential", timeout } = p
    if (mode !== "sequential" && mode !== "simultaneous") throw new TypeError("Invalid turn mode")
    const start = size
    size = count(size + (mode === "sequential" ? players.length : 1))
    return Object.freeze({ id, mode, start, ...(timeout === undefined ? {} : { timeout: count(timeout) }) })
  }))
  const end = rounds === undefined ? Infinity : count(count(rounds) * size + 1)
  function slot(turn: number) {
    const index = Math.min(turn, end - 1) - 1
    const offset = index % size
    const rule = phases.findLast(p => p.start <= offset)!
    return { rule, round: Math.floor(index / size) + 1, seat: offset - rule.start }
  }
  function order(scores: Initiative<P>) {
    for (const [key, score] of Object.entries(scores)) {
      if (!players.includes(key as P) || !Number.isFinite(score)) throw new TypeError("Invalid initiative")
    }
    const score = (id: P) => Object.hasOwn(scores, id) ? scores[id]! : 0
    return Object.freeze([...players].sort((a, b) => score(b) - score(a)))
  }

  const submission = Schema.Struct({ turn: positive, player, decision })
  const lineup = Schema.Array(player).check(Schema.makeFilter(list =>
    list.length === players.length && new Set(list).size === players.length))
  const schema = Schema.Struct({
    game: Schema.Literal(name), turn: positive, order: lineup, next: lineup,
    remaining: Schema.NullOr(positive), answers: Schema.Array(Schema.Struct({ player, decision }))
  }).check(Schema.makeFilter(s => {
    if (s.turn > end) return false
    if (s.turn === end) return s.remaining === null && !s.answers.length
    const { rule } = slot(s.turn)
    if (rule.timeout === undefined ? s.remaining !== null : s.remaining === null || s.remaining > rule.timeout) return false
    if (rule.mode === "sequential") return !s.answers.length
    if (s.answers.length >= players.length) return false
    let last = -1
    for (const answer of s.answers) {
      const index = s.order.indexOf(answer.player)
      if (index <= last) return false
      last = index
    }
    return true
  }))
  const strict = { onExcessProperty: "error" } as const
  const check = Schema.decodeUnknownSync(Schema.toType(schema), strict)
  const checkChoice = Schema.decodeUnknownSync(Schema.toType(submission), strict)
  const known = new WeakSet<Current>()
  function commit(s: Current) {
    known.add(freeze(s))
    return s
  }
  function validate(s: Current) {
    if (!known.has(s)) {
      check(s)
      commit(s)
    }
  }
  function open(turn: number, current: readonly P[], next: readonly P[]) {
    const remaining = turn === end ? null : slot(turn).rule.timeout ?? null
    return commit({ game: name, turn, order: current, next, remaining, answers: [] })
  }
  function window(s: Current): Window<P, F> {
    const { turn } = s
    const { rule, round, seat } = slot(turn)
    const active = turn === end ? [] : rule.mode === "simultaneous" ? s.order : [s.order[seat]!]
    return { turn, round, phase: rule.id, mode: rule.mode, active }
  }
  function pending(active: readonly P[], answers: readonly Answer<P, A>[]) {
    return active.filter(player => !answers.some(a => a.player === player))
  }
  function resolve(s: Current, w: Window<P, F>, answers: readonly Answer<P, A>[]): Change<N, P, F, A> {
    const turn = count(s.turn + 1)
    const current = turn !== end && s.turn % size === 0 ? s.next : s.order
    return freeze({
      state: open(turn, current, s.next),
      resolved: { ...w, answers, missed: pending(w.active, answers) }
    })
  }
  return Object.freeze<Definition<N, P, F, A, I>>({
    name, players, phases, player, phase, failure, submission, schema,
    initial(scores) {
      const current = scores === undefined ? players : order(scores)
      return open(1, current, current)
    },
    view(s) {
      validate(s)
      const w = window(s)
      return freeze({ ...w, pending: pending(w.active, s.answers), remaining: s.remaining, finished: s.turn === end })
    },
    initiative(s, scores) {
      validate(s)
      if (s.turn === end) return s
      return commit({ ...s, next: order(scores) })
    },
    submit(s, choice) {
      validate(s)
      checkChoice(choice)
      if (s.turn === end) return Result.fail({ _tag: "Finished" })
      if (choice.turn !== s.turn) return Result.fail({ _tag: "Stale", turn: s.turn })
      const w = window(s)
      if (!w.active.includes(choice.player)) return Result.fail({ _tag: "OutOfTurn" })
      if (s.answers.some(a => a.player === choice.player)) return Result.fail({ _tag: "AlreadySubmitted" })
      const answers = [...s.answers, { player: choice.player, decision: choice.decision }]
      answers.sort((a, b) => s.order.indexOf(a.player) - s.order.indexOf(b.player))
      return Result.succeed(answers.length === w.active.length ? resolve(s, w, answers) :
        Object.freeze({ state: commit({ ...s, answers }), resolved: null }))
    },
    step(s) {
      validate(s)
      if (s.remaining === 1) return resolve(s, window(s), s.answers)
      const state = s.remaining === null ? s : commit({ ...s, remaining: s.remaining - 1 })
      return Object.freeze({ state, resolved: null })
    }
  })
}
