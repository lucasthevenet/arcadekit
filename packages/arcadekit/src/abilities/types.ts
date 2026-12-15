import type * as Result from "effect/Result"
import type * as Schema from "effect/Schema"

type Codec = Schema.ConstraintCodec<unknown, unknown>
export type Targets = Readonly<Record<string, unknown>>
export type Id<T> = keyof T & string
type Side = "Type" | "Encoded"
type Values<K extends string> = Readonly<Record<K, number>>

/** Preserve the constructor input when this codec is used in a tagged action or event. */
export type ValueCodec<A, E = A> = Schema.Codec<A, E> & {
  readonly "~type.make.in": A
  readonly "~type.make": A
}

/** All durations are integer simulation ticks. */
export interface Rule<R extends string, G extends string> {
  /** All costs are paid together when casting starts. */
  readonly cost?: [R] extends [never] ? never : Partial<Values<R>>
  readonly cooldown?: number
  readonly group?: G
  /** Missing charges means unlimited uses. Omit recharge for manually replenished charges. */
  readonly charges?: { readonly max: number; readonly recharge?: number }
  /** Ticks until the first pulse. Zero emits on this tick's step. */
  readonly windup?: number
  /** Includes the first pulse, then one more every interval until the total is reached. */
  readonly channel?: { readonly pulses: number; readonly every: number }
  /** Number of subsequent ticks when casting is blocked after the final pulse. */
  readonly recovery?: number
  readonly interruptible?: boolean
}

export interface Spec<N extends string, T extends Targets, R extends string, G extends string> {
  readonly name: N
  readonly resources?: Values<R>
  readonly groups?: Values<G>
  readonly abilities: {
    readonly [K in keyof T]: Rule<NoInfer<R>, NoInfer<G>> & { readonly target?: T[K] & Codec }
  }
}

/** The ability id determines whether the request carries a target and its exact type. */
export type Request<T extends Targets, S extends Side = "Type"> = {
  [K in Id<T>]: T[K] extends Codec
    ? { readonly _tag: K; readonly target: T[K][S] }
    : { readonly _tag: K }
}[Id<T>]

export interface Timers {
  readonly cooldown: number
  /** null means the ability has no charge limit. */
  readonly charges: number | null
  readonly recharge: number
}

export interface State<N extends string, T extends Targets, R extends string, G extends string, S extends Side = "Type"> {
  readonly name: N
  readonly resources: Values<R>
  readonly groups: Values<G>
  readonly timers: Readonly<Record<Id<T>, Timers>>
  readonly active: { readonly request: Request<T, S>; readonly elapsed: number } | null
  readonly recovery: number
}

export type CastFailure<A extends string, R extends string, G extends string> =
  | { readonly _tag: "Busy"; readonly ability: A; readonly remaining: number }
  | { readonly _tag: "Recovering"; readonly remaining: number }
  | { readonly _tag: "Cooldown"; readonly remaining: number }
  | { readonly _tag: "SharedCooldown"; readonly group: G; readonly remaining: number }
  | { readonly _tag: "NoCharges"; readonly remaining: number | null }
  | { readonly _tag: "InsufficientResource"; readonly resource: R; readonly needed: number; readonly available: number }

export type CancelFailure<A extends string> =
  | { readonly _tag: "Idle" }
  | { readonly _tag: "Uninterruptible"; readonly ability: A }

export type Failure<A extends string, R extends string, G extends string> = CastFailure<A, R, G> | CancelFailure<A>

export interface Status<A extends string, R extends string, G extends string> extends Timers {
  readonly shared: number
  readonly ready: boolean
  readonly failure: CastFailure<A, R, G> | null
}

export interface Pulse<T extends Targets, S extends Side = "Type"> {
  readonly request: Request<T, S>
  /** Zero-based index within this cast. */
  readonly index: number
  readonly total: number
}

export interface Definition<N extends string, T extends Targets, R extends string, G extends string> {
  readonly name: N
  readonly ids: readonly Id<T>[]
  readonly resources: Values<R>
  readonly groups: Values<G>
  readonly get: (id: Id<T>) => Rule<R, G>
  readonly id: Schema.Literals<readonly Id<T>[]>
  readonly request: ValueCodec<Request<T>, Request<T, "Encoded">>
  readonly pulse: ValueCodec<Pulse<T>, Pulse<T, "Encoded">>
  readonly failure: ValueCodec<Failure<Id<T>, R, G>>
  readonly schema: ValueCodec<State<N, T, R, G>, State<N, T, R, G, "Encoded">>
  /** Resource pools and charges start full unless the caller overrides a pool. */
  readonly initial: (resources?: [R] extends [never] ? never : Partial<Values<R>>) => State<N, T, R, G>
  /** Checks casting rules. The scene checks the target against the world. */
  readonly status: (state: State<N, T, R, G>, id: Id<T>) => Status<Id<T>, R, G>
  readonly cast: (state: State<N, T, R, G>, request: Request<T>) =>
    Result.Result<State<N, T, R, G>, CastFailure<Id<T>, R, G>>
  /** Stops future pulses. Keeps costs, charges spent and cooldowns. */
  readonly cancel: (state: State<N, T, R, G>) =>
    Result.Result<State<N, T, R, G>, CancelFailure<Id<T>>>
  readonly gain: (state: State<N, T, R, G>, resource: R, amount: number) => State<N, T, R, G>
  readonly grant: (state: State<N, T, R, G>, ability: Id<T>, amount?: number) => State<N, T, R, G>
  /** Advance once per actor per simulation tick after processing commands. */
  readonly step: (state: State<N, T, R, G>) => {
    readonly state: State<N, T, R, G>
    readonly pulse: Pulse<T> | null
  }
}
