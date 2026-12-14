import type * as Effect from "effect/Effect"
import type * as Schema from "effect/Schema"
import type * as Action from "./Action.js"
import type * as Event from "./Event.js"
import type * as Input from "./Input.js"
import type * as Tick from "./Tick.js"
import type { InvalidAction, InvalidCheckpoint } from "./internal/errors.js"
import { compile } from "./internal/simulation.js"

export interface Spec {
  readonly name: string
  readonly version?: number
  readonly clock: Tick.Fixed
  readonly props?: Schema.ConstraintCodec<unknown, unknown>
  readonly model: Schema.ConstraintCodec<unknown, unknown>
  readonly actions?: readonly Action.Any[]
  readonly events?: readonly Event.Any[]
  readonly input?: Input.Layout
}

export type Props<D extends Spec> = D extends { props: Schema.Constraint } ? D["props"]["Type"] : Record<string, never>
export type Model<D extends Spec> = D["model"]["Type"]
export type Controls<D extends Spec> = D extends { input: Input.Layout } ? Input.State<D["input"]> : Record<string, never>
export type Actions<D extends Spec> = D extends { actions: readonly Action.Any[] } ? D["actions"][number] : never
export type Events<D extends Spec> =
  | Actions<D>["events"][number]
  | (D extends { events: readonly Event.Any[] } ? D["events"][number] : never)
export type Intent<D extends Spec> = Actions<D>["Type"]
export type Fact<D extends Spec> = Events<D>["Type"]
export type Refusal<D extends Spec> = Actions<D>["rejects"][number]["Type"]

/** Even a model with no fields must reject promises and suspended work. */
export type Next<D extends Spec> = Model<D> & { readonly then?: never; readonly [Effect.TypeId]?: never }
type Patch<M> = { readonly [K in keyof M]?: M[K] | ((value: M[K]) => M[K]) }

export interface Read<D extends Spec> {
  readonly model: Model<D>
  readonly props: Props<D>
  readonly tick: number
  readonly input: Controls<D>
  readonly dt: number
}

export interface Step<D extends Spec> extends Read<D> {
  readonly random: () => number
  readonly set: (model: Model<D>) => Next<D>
  readonly evolve: (patch: Patch<Model<D>>) => Next<D>
  readonly record: (fact: Fact<D>) => Next<D>
}

type Decision<A extends Action.Any> = ReadonlyArray<A["events"][number]["Type"]> | A["rejects"][number]["Type"]

export type Rules<D extends Spec> = {
  readonly init: (ctx: { readonly props: Props<D>; readonly random: () => number }) => Next<D>
  readonly step?: (ctx: Step<D>) => Next<D>
  readonly invariants?: Readonly<Record<string, (model: Model<D>) => boolean>>
} & ([Actions<D>] extends [never] ? { readonly decide?: never } : {
  readonly decide: { readonly [A in Actions<D> as A["tag"]]: (ctx: Read<D>, action: A["Type"]) => Decision<A> }
}) & ([Events<D>] extends [never] ? { readonly evolve?: never } : {
  readonly evolve: { readonly [E in Events<D> as E["tag"]]: (model: Model<D>, event: E["Type"]) => Next<D> }
})

export interface State<D extends Spec> {
  readonly tick: number
  readonly props: Props<D>
  readonly model: Model<D>
  readonly randomState: number
}

export interface Batch<D extends Spec> {
  readonly actions?: ReadonlyArray<Intent<D>>
  readonly input?: Partial<Controls<D>>
}

export type Receipt<A extends Action.Any> = A extends Action.Any ? {
  readonly tick: number
  readonly action: A["Type"]
} & (
  | { readonly _tag: "Accepted"; readonly events: ReadonlyArray<A["events"][number]["Type"]> }
  | { readonly _tag: "Rejected"; readonly reason: A["rejects"][number]["Type"] }
) : never

export interface Frame<D extends Spec> {
  readonly state: State<D>
  readonly events: ReadonlyArray<Fact<D>>
  readonly receipts: ReadonlyArray<Receipt<Actions<D>>>
}

export interface Scene<D extends Spec> {
  readonly spec: D
  readonly initial: (props: Props<D>, options?: { readonly seed?: number }) => State<D>
  readonly step: (previous: State<D>, batch?: Batch<D>) => Frame<D>
  readonly decodeAction: (input: unknown) => Effect.Effect<Intent<D>, InvalidAction>
  readonly checkpoint: (state: State<D>) => string
  readonly restore: (checkpoint: string) => Effect.Effect<State<D>, InvalidCheckpoint>
}

export { InvalidAction, InvalidCheckpoint, InvariantViolation } from "./internal/errors.js"

/** Fix the protocol before inferring each handler. Definitions hold no live state. */
export function define<const D extends Spec>(spec: D) {
  const definition = Object.freeze({
    ...spec,
    clock: Object.freeze({ ...spec.clock }),
    ...(spec.actions && { actions: Object.freeze([...spec.actions]) }),
    ...(spec.events && { events: Object.freeze([...spec.events]) }),
    ...(spec.input && { input: Object.freeze({ ...spec.input }) })
  })
  return {
    logic(rules: Rules<D>): Scene<D> {
      return Object.freeze(compile<D>(definition, rules))
    }
  }
}
