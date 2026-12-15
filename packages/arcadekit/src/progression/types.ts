import type * as Result from "effect/Result"
import type * as Schema from "effect/Schema"
import type { ValueCodec } from "../internal/protocol.js"

export interface Level<U extends string> {
  /** Total XP required. Level one always starts at zero. */
  readonly xp: number
  /** Additional skill points earned on reaching this level. */
  readonly points?: number
  readonly unlocks?: readonly U[]
}

export interface Skill<K extends string> {
  /** One price per rank, starting with rank one. */
  readonly costs: readonly number[]
  readonly level?: number
  /** Minimum ranks in other skills. */
  readonly requires?: Partial<Readonly<Record<K, number>>>
}

export interface Spec<N extends string, K extends string, U extends string> {
  readonly name: N
  readonly levels: readonly Level<U>[]
  readonly skills?: { readonly [P in K]: Skill<NoInfer<K>> }
}

/** Only XP and rank choices are persisted. All balances follow from the definition. */
export interface State<N extends string, K extends string> {
  readonly track: N
  readonly xp: number
  readonly ranks: Readonly<Record<K, number>>
}

export interface View {
  readonly level: number
  /** Total XP thresholds for the current and next levels. */
  readonly floor: number
  readonly next: number | null
  readonly remaining: number
  readonly earned: number
  readonly spent: number
  readonly points: number
}

export interface Gain<N extends string, K extends string, U extends string> {
  readonly state: State<N, K>
  readonly gained: number
  readonly overflow: number
  /** Newly crossed levels and rewards in ascending level order. */
  readonly levels: readonly number[]
  readonly points: number
  readonly unlocks: readonly U[]
}

export type TrainFailure<K extends string> =
  | { readonly _tag: "MaxRank"; readonly skill: K }
  | { readonly _tag: "LevelRequired"; readonly skill: K; readonly level: number }
  | { readonly _tag: "Prerequisite"; readonly skill: K; readonly requires: K; readonly rank: number }
  | { readonly _tag: "InsufficientPoints"; readonly skill: K; readonly needed: number; readonly available: number }

export type RefundFailure<K extends string> =
  | { readonly _tag: "NotLearned"; readonly skill: K }
  | { readonly _tag: "RequiredBy"; readonly skill: K; readonly dependent: K; readonly rank: number }

export type Failure<K extends string> = TrainFailure<K> | RefundFailure<K>

export interface Status<K extends string> {
  readonly rank: number
  readonly maxRank: number
  readonly cost: number | null
  readonly ready: boolean
  readonly failure: TrainFailure<K> | null
}

export interface Definition<N extends string, K extends string, U extends string> {
  readonly name: N
  readonly levels: readonly Level<U>[]
  readonly maxXp: number
  readonly skills: readonly K[]
  readonly get: (skill: K) => Skill<K>
  readonly level: ValueCodec<number>
  readonly skill: Schema.Literals<readonly K[]>
  readonly unlock: Schema.Literals<readonly U[]>
  readonly failure: ValueCodec<Failure<K>>
  readonly schema: ValueCodec<State<N, K>>
  readonly initial: (xp?: number) => State<N, K>
  readonly view: (state: State<N, K>) => View
  readonly unlocked: (state: State<N, K>, unlock: U) => boolean
  readonly gain: (state: State<N, K>, amount: number) => Gain<N, K, U>
  readonly status: (state: State<N, K>, skill: K) => Status<K>
  /** Purchase the next rank. */
  readonly train: (state: State<N, K>, skill: K) => Result.Result<State<N, K>, TrainFailure<K>>
  /** Refund one rank if no learned skill depends on it. */
  readonly refund: (state: State<N, K>, skill: K) => Result.Result<State<N, K>, RefundFailure<K>>
  /** Refund all ranks together, preserving XP and level unlocks. */
  readonly respec: (state: State<N, K>) => State<N, K>
}
