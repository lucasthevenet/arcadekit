import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import { freeze } from "../internal/data.js"
import type { ValueCodec } from "../internal/protocol.js"

type Codec = Schema.ConstraintCodec<unknown, unknown>
type Context<C> = C extends Codec ? C["Type"] : undefined
type Args<C> = C extends Codec ? [context: C["Type"]] : []
type Id<G> = keyof G & string

export interface Choice<K extends string, C> {
  readonly id: string
  readonly text: string
  readonly to: K
  readonly once?: boolean
  /** Checked again when the reply arrives, against the context of that moment. */
  readonly when?: (context: C) => boolean
}

export type Line<K extends string, C> = {
  readonly speaker?: string
  readonly text: string
} & (
  | { readonly choices: readonly Choice<K, C>[]; readonly next?: never }
  | { readonly next?: K; readonly choices?: never }
)

type Graph = Readonly<Record<string, { readonly text: string }>>
export interface Spec<N extends string, G extends Graph, C extends Codec | undefined> {
  readonly name: N
  readonly initial: NoInfer<Id<G>>
  readonly context?: C
  readonly nodes: G & { readonly [K in keyof G]: Line<NoInfer<Id<G>>, Context<NoInfer<C>>> }
}

/** The turn distinguishes successive visits to the same node. A linear continuation uses null. */
export type Reply<G extends Graph> = {
  [K in Id<G>]: G[K] extends { readonly choices: readonly { readonly id: infer A extends string }[] }
    ? { readonly node: K; readonly turn: number; readonly choice: A }
    : G[K] extends { readonly next: string }
      ? { readonly node: K; readonly turn: number; readonly choice: null }
      : never
}[Id<G>]

export interface State<N extends string, K extends string> {
  readonly dialogue: N
  readonly node: K
  readonly turn: number
  readonly used: readonly { readonly node: K; readonly choice: string }[]
}

export type Failure =
  | { readonly _tag: "Stale"; readonly turn: number }
  | { readonly _tag: "Unavailable" }
  | { readonly _tag: "AlreadyUsed" }

export interface View<G extends Graph> {
  readonly node: Id<G>
  readonly speaker: string | null
  readonly text: string
  readonly choices: readonly {
    readonly text: string
    readonly enabled: boolean
    readonly reply: Extract<Reply<G>, { readonly choice: string }>
  }[]
  readonly next: Extract<Reply<G>, { readonly choice: null }> | null
  readonly ended: boolean
}

export interface Definition<N extends string, G extends Graph, C extends Codec | undefined> {
  readonly name: N
  readonly ids: readonly Id<G>[]
  readonly id: Schema.Literals<readonly Id<G>[]>
  readonly schema: ValueCodec<State<N, Id<G>>>
  readonly reply: ValueCodec<Reply<G>>
  readonly failure: ValueCodec<Failure>
  readonly initial: () => State<N, Id<G>>
  readonly view: (state: State<N, Id<G>>, ...args: Args<C>) => View<G>
  readonly respond: (state: State<N, Id<G>>, reply: Reply<G>, ...args: Args<C>) =>
    Result.Result<State<N, Id<G>>, Failure>
}

const turn = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const failure = Schema.Union([
  Schema.TaggedStruct("Stale", { turn }),
  Schema.TaggedStruct("Unavailable", {}),
  Schema.TaggedStruct("AlreadyUsed", {})
])
function nonempty(value: string) {
  if (typeof value !== "string" || !value.trim()) throw new TypeError("Expected a nonempty dialogue string")
  return value
}

/** Compile a conversation. Only the cursor and consumed one-time choices belong to the save. */
export function define<const N extends string, const G extends Graph, const C extends Codec | undefined = undefined>(
  spec: Spec<N, G, C>
): Definition<N, G, C> {
  type K = Id<G>
  type Current = State<N, K>
  type Option = Choice<K, Context<C>>
  const { name, initial, context, nodes } = spec
  nonempty(name)
  if (context !== undefined && !Schema.isSchema(context)) throw new TypeError("Expected a dialogue context schema")
  const ids = Object.freeze(Object.keys(nodes) as K[])
  const id = Schema.Literals(ids)
  const declared = new Set(ids)
  const destination = (key: K) => {
    if (!declared.has(key)) throw new TypeError(`Unknown dialogue node ${key} in ${name}`)
    return key
  }
  destination(initial)
  const lines = new Map<K, { text: string; speaker: string | null; next: K | null; choices: Map<string, Option> }>()
  for (const key of ids) {
    nonempty(key)
    const line = nodes[key]
    const choices = new Map<string, Option>()
    if (line.choices !== undefined) {
      if (line.next !== undefined || !Array.isArray(line.choices) || !line.choices.length) {
        throw new TypeError(`Expected choices or a continuation at ${key}`)
      }
      for (const choice of line.choices) {
        const { id, text, to, once, when } = choice
        if (choices.has(nonempty(id))) throw new TypeError(`Duplicate choice ${key}.${id}`)
        if ((once !== undefined && typeof once !== "boolean") || (when !== undefined && typeof when !== "function")) {
          throw new TypeError(`Invalid choice at ${key}.${id}`)
        }
        choices.set(id, Object.freeze({ ...choice, text: nonempty(text), to: destination(to) }))
      }
    }
    lines.set(key, {
      text: nonempty(line.text), speaker: line.speaker === undefined ? null : nonempty(line.speaker),
      next: line.next === undefined ? null : destination(line.next), choices
    })
  }

  // A line can have several answers, a single continuation or no outgoing edge.
  const replies = []
  const reachable = new Set<K>([initial])
  for (const node of reachable) {
    const line = lines.get(node)!
    if (line.next !== null) {
      reachable.add(line.next)
      replies.push(Schema.Struct({ node: Schema.Literal(node), turn, choice: Schema.Null }))
    } else if (line.choices.size) {
      for (const option of line.choices.values()) reachable.add(option.to)
      replies.push(Schema.Struct({ node: Schema.Literal(node), turn, choice: Schema.Literals([...line.choices.keys()]) }))
    }
  }
  for (const key of ids) if (!reachable.has(key)) throw new TypeError(`Unreachable dialogue node ${key}`)
  // The dynamic union enumerates exactly the valid node and choice pairs in Reply.
  const reply = Schema.Union(replies) as unknown as ValueCodec<Reply<G>>
  const schema = Schema.Struct({
    dialogue: Schema.Literal(name), node: id, turn,
    used: Schema.Array(Schema.Struct({ node: id, choice: Schema.String }))
  }).check(Schema.makeFilter(s => {
    if (s.turn < s.used.length || (s.turn === 0 && s.node !== initial)) return false
    const seen = new Set<Option>()
    for (const item of s.used) {
      const choice = lines.get(item.node)!.choices.get(item.choice)
      if (!choice?.once || seen.has(choice)) return false
      seen.add(choice)
    }
    return true
  }))
  const check = Schema.decodeUnknownSync(schema, { onExcessProperty: "error" })
  const checkReply = Schema.decodeUnknownSync(reply, { onExcessProperty: "error" })
  const valid = context && Schema.is(context)
  const known = new WeakSet<Current>()
  function remember(state: Current) {
    known.add(freeze(state))
    return state
  }
  function verify(state: Current, args: Args<C>) {
    if (!known.has(state)) {
      check(state)
      remember(state)
    }
    if (valid && !valid(args[0])) throw new TypeError(`Invalid context for ${name}`)
    return args[0] as Context<C>
  }
  const start = remember({ dialogue: name, node: initial, turn: 0, used: [] })
  const used = (s: Current, option: Option) =>
    option.once && s.used.some(item => item.node === s.node && item.choice === option.id)
  function enabled(option: Option, ctx: Context<C>) {
    if (!option.when) return true
    const result = option.when(ctx)
    if (typeof result !== "boolean") throw new TypeError("Expected a synchronous dialogue guard")
    return result
  }
  function view(s: Current, ...args: Args<C>): View<G> {
    const ctx = verify(s, args)
    const { node, turn } = s
    const line = lines.get(node)!
    const choices: Array<View<G>["choices"][number]> = []
    for (const option of line.choices.values()) {
      if (used(s, option)) continue
      const reply = { node, turn, choice: option.id } as View<G>["choices"][number]["reply"]
      choices.push({ text: option.text, enabled: enabled(option, ctx), reply })
    }
    const next = line.next === null ? null : { node, turn, choice: null } as View<G>["next"]
    return freeze({ node, speaker: line.speaker, text: line.text, choices, next, ended: !next && choices.length === 0 })
  }
  function respond(s: Current, input: Reply<G>, ...args: Args<C>): Result.Result<Current, Failure> {
    const ctx = verify(s, args)
    const { node, turn, choice } = checkReply(input)
    if (node !== s.node || turn !== s.turn) return Result.fail({ _tag: "Stale", turn: s.turn })
    if (!Number.isSafeInteger(turn + 1)) throw new RangeError("Dialogue turn overflow")
    const line = lines.get(node)!
    let next = line.next
    let history = s.used
    if (choice !== null) {
      const option = line.choices.get(choice)!
      if (used(s, option)) return Result.fail({ _tag: "AlreadyUsed" })
      if (!enabled(option, ctx)) return Result.fail({ _tag: "Unavailable" })
      if (option.once) history = [...history, { node, choice }]
      next = option.to
    }
    return Result.succeed(remember({ dialogue: name, node: next!, turn: turn + 1, used: history }))
  }
  return Object.freeze({ name, ids, id, schema, reply, failure, initial: () => start, view, respond })
}
