import type { Request } from "./commands/Command.js"
import type { Subscription } from "./commands/Subscription.js"
import type * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import type * as Player from "./Player.js"
import type * as Action from "./Action.js"
import type * as Event from "./Event.js"
import type * as Input from "./Input.js"
import * as Tick from "./Tick.js"
import type { InvalidAction, InvalidCheckpoint } from "./internal/errors.js"
import type * as World from "./internal/world.js"
import { compile } from "./internal/simulation.js"

/**
 * The schema and clock shared by every instance of a scene. The spec also declares which actions, facts, controls and ECS systems the rules can use.
 *
 * @category Models
 * @since 1.0.0-alpha.0
 */
export interface Spec {
  readonly name: string
  readonly inherited?: true
  readonly version?: number
  readonly clock: Tick.Fixed
  readonly props?: Schema.ConstraintCodec<unknown, unknown>
  /** Immutable simulation data obtained before init, included in checkpoints. */
  readonly prepared?: Schema.ConstraintCodec<unknown, unknown>
  readonly model: Schema.ConstraintCodec<unknown, unknown>
  readonly actions?: readonly Action.Any[]
  readonly events?: readonly Event.Any[]
  readonly input?: Input.Layout
  readonly world?: World.Plan
}

export type Props<D extends Spec> = D extends { props: Schema.Constraint } ? D["props"]["Type"] : Record<string, never>
export type Prepared<D extends Spec> = D extends { prepared: Schema.Constraint } ? D["prepared"]["Type"] : undefined
export type InitialArgs<D extends Spec> = D extends { prepared: Schema.Constraint }
  ? [options: { readonly prepared: Prepared<D>; readonly seed?: number }]
  : [options?: { readonly seed?: number; readonly prepared?: never }]
export type Model<D extends Spec> = D["model"] extends typeof EmptyModel ? {} : D["model"]["Type"]
export type InputLayout<D extends Spec> = D extends { input: Input.Layout } ? D["input"] : Record<string, never>
export type Controls<D extends Spec> = D extends { input: Input.Layout } ? Input.State<D["input"]> : Record<string, never>
export type Actions<D extends Spec> = D extends { actions: readonly Action.Any[] } ? D["actions"][number] : never
export type Events<D extends Spec> =
  | Actions<D>["events"][number]
  | (D extends { events: readonly Event.Any[] } ? D["events"][number] : never)
export type Intent<D extends Spec> = Actions<D>["Type"]
export type SystemIntent<D extends Spec> = Exclude<Actions<D>, { readonly source: "player" }>["Type"]
export type Dispatch<D extends Spec> =
  | SystemIntent<D>
  | { readonly player: Player.Seat; readonly action: Player.Intent<D> }

export type Fact<D extends Spec> = Events<D>["Type"]
export type Refusal<D extends Spec> = Actions<D>["rejects"][number]["Type"]

/** Even a model with no fields must reject promises and suspended work. */
export type Next<D extends Spec> = (unknown extends Model<D>
  ? Readonly<Record<string, unknown>> | string | number | boolean | readonly unknown[]
  : Model<D>) & { readonly then?: never; readonly [Effect.TypeId]?: never }
type Patch<M> = { readonly [K in keyof M]?: M[K] | ((value: M[K]) => M[K]) }

export interface Read<D extends Spec, W = World.Read<D>> {
  readonly world: W
  readonly model: Model<D>
  readonly props: Props<D>
  readonly prepared: Prepared<D>
  readonly tick: number
  readonly input: Controls<D>
  readonly dt: number
}

export interface Random {
  (): number
  /** Return a tick-local draw function for a persistent, independently seeded stream. */
  readonly for: (key: string) => () => number
}

export interface Timer<A> {
  readonly key: string
  readonly at: number
  readonly interval: number | null
  readonly action: A
}

export interface Scheduler<D extends Spec> {
  readonly random: Random
  readonly after: (key: string, ticks: number, action: SystemIntent<D>) => void
  readonly every: (key: string, ticks: number, action: SystemIntent<D>) => void
  readonly cancel: (key: string) => boolean
}

export interface Write<D extends Spec> extends Read<D, World.Write<D>>, Scheduler<D> {}

export type Initialize<D extends Spec> = (ctx: {
  readonly props: Props<D>
  readonly prepared: Prepared<D>
  readonly world: World.Write<D>
} & Scheduler<D>) => Next<D>

export type Definition = Omit<Spec, "model" | "clock"> & Partial<Pick<Spec, "clock" | "model">>
export type Resolved<D extends Definition> = D &
  (D extends { model: Schema.Constraint } ? {} : { readonly model: typeof EmptyModel }) &
  (D extends { clock: Tick.Fixed } ? {} : { readonly clock: Tick.Fixed; readonly inherited: true })

/** Every method carries dependencies of earlier requests through the rest of the chain. */
type Chained<D extends Spec, F extends Fact<D>, R> = Result<D, F, R> & Requires<R>

export interface Result<D extends Spec, F extends Fact<D> = Fact<D>, R = never> {
  readonly set: (model: Next<D>) => Chained<D, F, R>
  readonly evolve: (patch: Patch<Model<D>>) => Chained<D, F, R>
  readonly run: <const C extends readonly (Move | Request<SystemIntent<D> | void, never, unknown>)[]>(
    ...requests: C
  ) => Chained<D, F, R | CommandServices<C[number]>>
  readonly emit: (...facts: readonly F[]) => Chained<D, F, R>
  readonly write: (change: (world: World.Write<D>) => undefined) => Chained<D, F, R>
}

export type Update<D extends Spec, A extends Actions<D>> = Read<D> & Scheduler<D>
  & Result<D, A["events"][number]["Type"] & Fact<D>>
  & (A extends { source: "player" } ? { readonly player: Player.Seat } : {})
  & { readonly reject: (reason: A["rejects"][number]["Type"]) => Refused<A> }

export interface Refused<A extends Action.Any> {
  readonly _tag: "Refused"
  readonly reason: A["rejects"][number]["Type"]
}

export interface FrameContext<D extends Spec> extends Write<D>, Result<D> {}
type Inputs<D extends Spec> = D extends { world: World.Plan; events: readonly Event.Any[] } ? D["events"][number] : never
type Updates<D extends Spec> = {
  readonly [A in Actions<D> as A["tag"]]: ($: Update<D, A>, action: A["Type"]) =>
    Next<D> | Result<D, A["events"][number]["Type"] & Fact<D>, unknown> | Refused<A>
} & {
  readonly [F in Inputs<D> as F["tag"]]?: ($: FrameContext<D>, event: F["Type"]) => Next<D> | Result<D, Fact<D>, unknown>
}

export interface Requires<R> { readonly "~arcadekit/Requires": R }
export type Services<D> = D extends Requires<infer R> ? Exclude<R, import("effect/Scope").Scope> : never
type Returned<T> = T extends (...args: never[]) => infer O ? O : never
type CommandServices<C> = C extends Request<unknown, never, infer R> ? R : Services<C>
type ProgramServices<P> =
  | (P extends { initial: infer M } ? Services<M> : never)
  | (P extends { update: infer U } ? Services<Returned<U[keyof U]>> : never)
  | (P extends { step: infer F } ? Services<Returned<F>> : never)
  | (P extends { subscriptions: (...a: never[]) => readonly (Subscription<unknown, infer R> | false | undefined)[] } ? R : never)
type Built<D extends Spec, P> = Scene<D & ([ProgramServices<P>] extends [never] ? {} : Requires<ProgramServices<P>>)>
export type Program<D extends Spec> = {
  /** Complete the compiled logic with a platform host. */
  readonly view?: never
  /** Keep keyed streams alive for this instance while their keys remain selected. */
  readonly subscriptions?: (state: State<D>) => readonly (Subscription<SystemIntent<D>, unknown> | false | undefined)[]
  readonly step?: ($: FrameContext<D>) => Next<D> | Result<D, Fact<D>, unknown>
  readonly invariants?: Readonly<Record<string, (model: Model<D>, world: World.Read<D>) => boolean>>
} & ([Actions<D>] extends [never] ? { readonly update?: Updates<D> } : { readonly update: Updates<D> })
  & (D["model"] extends typeof EmptyModel ? { readonly init?: Initialize<D> } : { readonly init: Initialize<D> })

const EmptyModel = Schema.Record(Schema.String, Schema.Never)


/**
 * A committed simulation snapshot. Pass it to `scene.step` to compute the next frame or to `scene.checkpoint` to serialize it.
 *
 * @category Models
 * @since 1.0.0-alpha.0
 */
export interface State<D extends Spec> {
  readonly world: World.Read<D>
  readonly tick: number
  readonly props: Props<D>
  readonly prepared: Prepared<D>
  readonly model: Model<D>
  readonly randomState: number
  readonly randomSeed: number
  readonly streams: readonly (readonly [string, number])[]
  readonly timers: readonly Timer<Intent<D>>[]
}

export interface Batch<D extends Spec> {
  readonly actions?: ReadonlyArray<Dispatch<D>>
  readonly input?: Partial<Controls<D>>
}

export type Receipt<A extends Action.Any> = A extends Action.Any ? {
  readonly tick: number
  readonly action: A["Type"]
} & (A extends { readonly source: "player" } ? { readonly player: Player.Seat } : {}) & (
  | { readonly _tag: "Accepted"; readonly events: ReadonlyArray<A["events"][number]["Type"]> }
  | { readonly _tag: "Rejected"; readonly reason: A["rejects"][number]["Type"] }
) : never

/**
 * Result of one tick, including the new state, sampled controls, emitted facts and action receipts.
 *
 * @category Models
 * @since 1.0.0-alpha.0
 */
export interface Frame<D extends Spec> {
  readonly state: State<D>
  /** The complete input sample consumed by this tick. */
  readonly input: Controls<D>
  readonly events: ReadonlyArray<Fact<D>>
  readonly receipts: ReadonlyArray<Receipt<Actions<D>>>
  readonly commands?: readonly Command[]
  readonly scheduled: ReadonlyArray<{ readonly key: string; readonly receipt: Receipt<Actions<D>> }>
}

export interface Scene<D extends Spec> {
  readonly spec: D
  readonly initial: (props: Props<D>, ...options: InitialArgs<D>) => State<D>
  /** Bind a local intent to slot zero for direct simulation and test batches. */
  readonly local: (action: Intent<D>) => Dispatch<D>
  readonly step: (previous: State<D>, batch?: Batch<D>) => Frame<D>
  readonly decodeAction: (input: unknown) => Effect.Effect<Intent<D>, InvalidAction>
  readonly checkpoint: (state: State<D>) => string
  readonly restore: (checkpoint: string) => Effect.Effect<State<D>, InvalidCheckpoint>
}

export { InvalidAction, InvalidCheckpoint, InvariantViolation } from "./internal/errors.js"

/**
 * Define the protocol of a scene before writing its rules. Call `.logic` to get a reusable scene, then `.initial` for each independent playthrough.
 *
 * Keep the handlers synchronous. The same inputs, seed and tick count must produce the same state on every host.
 *
 * @example
 * ```ts
 * import { Schema } from "effect"
 * import { Scene, Tick } from "arcadekit"
 *
 * const Counter = Scene.define({
 *   name: "Counter",
 *   clock: Tick.fixed(60),
 *   model: Schema.Int
 * }).logic({
 *   init: () => 0,
 *   step: $ => $.set($.model + 1)
 * })
 *
 * const frame = Counter.step(Counter.initial({}))
 * console.log(frame.state.model) // 1
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function define<const S extends Definition, const C extends Bindings = never>(
  spec: { readonly [K in keyof S]: S[K] } & {
    readonly children?: (state: { readonly model: Model<Resolved<S>>; readonly props: Props<Resolved<S>> }) => C
  }
) {
  type D = Resolved<S> extends Spec ? Resolved<S> : never
  const definition = Object.freeze({
    model: EmptyModel,
    clock: Tick.fixed(60),
    ...(!spec.clock && { inherited: true }),
    ...spec,
    ...(spec.clock && { clock: Object.freeze({ ...spec.clock }) }),
    ...(spec.actions && { actions: Object.freeze([...spec.actions]) }),
    ...(spec.events && { events: Object.freeze([...spec.events]) }),
    ...(spec.input && { input: Object.freeze({ ...spec.input }) })
  }) as unknown as D
  function logic<I extends Any, const P extends Program<D>, const Stack extends readonly Any[] = []>(
    program: P & {
      readonly initial: [C] extends [never] ? Mount<I> : never
      readonly children?: Stack
      readonly restoreChild?: Resolvers<I | Stack[number]>
    }
  ): Built<D, P> & Tree<I | Stack[number]> & {
    readonly "~arcadekit/Failure": EntryError<P extends { initial: infer M } ? M : never> | EntryError<I>
  }
  function logic<const P extends Program<D>>(program: P & {
    readonly initial?: never
    readonly children?: never
    readonly restoreChild?: never
  }): Built<D, P> & (
    [C] extends [never] ? {} : Tree<Extract<C[keyof C], Mount>["scene"]> & {
      readonly bindings: (state: Pick<State<D>, "props" | "model">) => C
    }
  )
  function logic(input: Program<D>): unknown {
    const program = input as Program<D> & Partial<Layout>
    if (program.view !== undefined) throw new TypeError("Complete the scene with a platform host")
    if (spec.model && spec.model !== EmptyModel && !program.init) throw new TypeError("A model requires init")
    if (!spec.clock && (program.step || spec.world)) throw new TypeError("A fixed clock is required for step or world")
    const rules = { ...program, init: program.init ?? (() => ({})) }
    const initial = program.initial
    if (!initial && (program.children || program.restoreChild)) throw new TypeError("Declare bound children on Scene.define")
    if (spec.children && initial) throw new TypeError("A bound scene cannot also have a manual stack")
    const resolved = !spec.clock && initial && !initial.session ? Object.freeze({ ...definition, clock: initial.scene.spec.clock }) : definition
    const scene = { ...compile<D>(resolved as D, rules as Program<D> & { init: Initialize<D> }),
      ...(program.subscriptions && { subscriptions: program.subscriptions }) }
    if (spec.children) {
      return Object.freeze({ ...scene, bindings: spec.children, tree: Object.freeze({ children: Object.freeze([]) }) })
    }
    if (!initial) return Object.freeze(scene)
    const children = Object.freeze([...new Set([initial.scene, ...program.children ?? []])])
    return Object.freeze({ ...scene,
      tree: Object.freeze({ initial, children, restoreChild: program.restoreChild }) })
  }
  return { spec: definition, logic }
}

/** Common identity of heterogeneous scenes. Each exported builder retains the concrete spec. */
export interface Any {
  readonly subscriptions?: (state: never) => readonly unknown[]
  readonly spec: Spec
  readonly initial: (...args: never[]) => unknown
  readonly step: (state: never) => unknown
  readonly decodeAction: (input: unknown) => Effect.Effect<unknown, InvalidAction>
  readonly checkpoint: (state: never) => string
  readonly restore: (checkpoint: string) => Effect.Effect<{ readonly tick: number }, InvalidCheckpoint>
}

/** A scoped simulation driven independently of the local tree. */
export interface Hosted<D extends Spec> {
  readonly player: Player.Player<D, unknown, unknown>
  readonly read: <A>(select: (state: State<D>) => A) => Effect.Effect<A, import("./internal/errors.js").Closed>
  readonly events: import("effect/Stream").Stream<{ readonly event: Fact<D> }, unknown>
  readonly awaitExit: Effect.Effect<void, unknown>
}

/** The parent supplies bindings. Reusing a child never shares its running instance. */
export interface Mount<S extends Any = Any> {
  readonly scene: S
  readonly key?: string
  /** Paused children stay visible. Sleeping children also suspend presentation. */
  readonly status?: Status
  readonly session?: Effect.Effect<unknown, unknown, unknown>
  readonly onExit?: () => Move
  readonly props: unknown
  readonly onEmit?: Readonly<Record<string, (context: never, event: never, state: never) => unknown>>
}

/** A local child and pure commands for switching its session in the current parent.
 * @category Models
 * @since 1.0.0-alpha.0
 */
export interface Child<S extends Any = Any> extends Mount<S> {
  readonly join: <E, R>(session: Effect.Effect<Hosted<S["spec"]>, E, R>) => ReplaceChild<S> & Requires<R>
  readonly cancelJoin: () => { readonly _tag: "CancelPending"; readonly target: Mount<S> }
  readonly leave: () => ReplaceChild<S>
}

interface ReplaceChild<S extends Any> {
  readonly _tag: "Replace"
  readonly target: Mount<S>
  readonly scene: S
  readonly props: Props<S["spec"]>
  readonly binding: Mount<S>
}

type Bindings = Readonly<Record<string, (Mount & { readonly leave: () => Move }) | false | null | undefined>>

export type Command = Move | Request<{ readonly _tag: string } | void, never, unknown>
export type Move = (Transition<Any>
  | { readonly _tag: "Replace" | "Parallel"; readonly scene: Any; readonly props: unknown }
  | { readonly _tag: "Push"; readonly scene: Any; readonly props: unknown; readonly below: Below }
  | { readonly _tag: "CancelPending" }) & { readonly target?: Mount }
export const cancelPending = () => ({ _tag: "CancelPending" } as const)

type Handlers<S extends Any, D extends Spec> = {
  readonly onEmit?: { readonly [K in Fact<S["spec"]>["_tag"]]?:
    ($: FrameContext<D>, event: Extract<Fact<S["spec"]>, { readonly _tag: K }>, state: State<S["spec"]>) => Result<D, Fact<D>, unknown> | Next<D> | Move | undefined }
}

export function child<S extends Any, D extends Spec = Spec>(scene: S, options: Handlers<S, D> & {
  readonly props: Props<S["spec"]>
  readonly key?: string
  /** Paused children stay visible. Sleeping children also suspend presentation. */
  readonly status?: Status
  readonly session?: never
}): Child<S>
export function child<S extends Any, R, E, D extends Spec = Spec>(scene: S, options: Handlers<S, D> & {
  readonly session: Effect.Effect<Hosted<NoInfer<S>["spec"]>, E, R>
  readonly props?: never
  readonly onExit?: () => Move
}): Mount<S> & Requires<R> & { readonly "~arcadekit/Failure": E }
export function child(scene: Any, options: object) {
  if (("session" in options) === ("props" in options)) throw new TypeError("Expected either props or a session")
  if ("session" in options) return Object.freeze({ scene, props: undefined, ...options }) as Mount
  // A descriptor never captures a running session. The owner resolves the
  // target when committing the frame, even when two roots share this value.
  const local: Mount = Object.freeze({
    scene, props: undefined, ...options,
    join: (session: Effect.Effect<unknown, unknown, unknown>) => ({
      ...replace({ ...local, session, onExit: leave }), target: local
    }),
    cancelJoin: () => ({ _tag: "CancelPending", target: local }),
    leave
  })
  function leave(): Move { return { ...replace(local), target: local } }
  return local
}

export interface Tree<S extends Any = Any> extends Any {
  readonly bindings?: (state: never) => Bindings
  readonly tree: { readonly initial?: Mount<S>; readonly children: readonly S[]; readonly restoreChild?: Layout["restoreChild"] }
}

export function isTree(scene: Any): scene is Tree {
  return "tree" in scene
}

type Descendants<S> = S extends Tree<infer N> ? S | Descendants<N> : S
export type EntryError<T> = T extends { readonly "~arcadekit/Failure": infer E } ? E : never
export type TreeServices<T extends Tree> = Services<Members<T>["spec"]>
export type Members<T extends Tree> = T | Descendants<T["tree"]["children"][number]>

type Resolvers<S extends Any> = {
  readonly [T in S as T["spec"]["name"]]?: (props: Props<T["spec"]>) => Mount<T>
}

export interface Layout {
  /** Rebuild dynamic event bindings from decoded child props on cold restore. */
  readonly restoreChild?: Readonly<Record<string, (props: never) => Mount>>
  readonly initial: Mount
  /** Additional definitions reached through dynamic transitions, for restore and typed session access. */
  readonly children?: readonly Any[]
}


export type Below = "pause" | "sleep" | "continue"
export type Status = "active" | "paused" | "sleeping"

export type Transition<S extends Any> =
  | { readonly _tag: "Pop" }
  | { readonly _tag: "Pause" | "Sleep" | "Resume" | "Stop"; readonly scene: S }
  | (S extends Any ? {
    readonly _tag: "Replace" | "Parallel"
    readonly scene: S
    readonly props: Props<S["spec"]>
  } | {
    readonly _tag: "Push"
    readonly scene: S
    readonly props: Props<S["spec"]>
    readonly below: Below
  } : never)

/**
 * Replace the foreground layer, including any parallel scenes it owns.
 *
 * @category Transitions
 * @since 1.0.0-alpha.0
 */
export function replace<S extends Any, M extends Mount<S>>(child: Mount<S> & M): Requires<Services<M>> & { readonly _tag: "Replace"; readonly scene: S; readonly props: Props<S["spec"]>; readonly binding: Mount<S> }
export function replace<S extends Any>(scene: S, props: Props<NoInfer<S>["spec"]>): { readonly _tag: "Replace"; readonly scene: S; readonly props: Props<S["spec"]> }
export function replace(target: Any | Mount, props?: unknown) {
  return "props" in target ? { _tag: "Replace" as const, ...target, binding: target }
    : { _tag: "Replace" as const, scene: target, props }
}

/**
 * Place a new scene on top of the foreground layer. The layer underneath pauses by default. Pass `{ below: "sleep" }` to hide it, or `{ below: "continue" }` to keep it running.
 *
 * @category Transitions
 * @since 1.0.0-alpha.0
 */
export function push<S extends Any, M extends Mount<S>>(
  child: Mount<S> & M, options?: { readonly below?: Below }
): Requires<Services<M>> & { readonly _tag: "Push"; readonly scene: S; readonly props: Props<S["spec"]>; readonly binding: Mount<S>; readonly below: Below }
export function push<S extends Any>(
  scene: S, props: Props<NoInfer<S>["spec"]>, options?: { readonly below?: Below }
): { readonly _tag: "Push"; readonly scene: S; readonly props: Props<S["spec"]>; readonly below: Below }
export function push(target: Any | Mount, props: unknown = {}, options: { readonly below?: Below } = {}) {
  return "props" in target
    ? { _tag: "Push" as const, ...target, binding: target, below: (props as typeof options).below ?? "pause" }
    : { _tag: "Push" as const, scene: target, props, below: options.below ?? "pause" }
}

/**
 * Remove the foreground layer and restore the previous layer's activity. The root layer cannot be popped.
 *
 * @category Transitions
 * @since 1.0.0-alpha.0
 */
export const pop = () => ({ _tag: "Pop" } as const)

/**
 * Attach a sibling scene, such as a HUD, to the foreground layer.
 *
 * @category Transitions
 * @since 1.0.0-alpha.0
 */
export function parallel<S extends Any, M extends Mount<S>>(child: Mount<S> & M):
  Requires<Services<M>> & { readonly _tag: "Parallel"; readonly scene: S; readonly props: Props<S["spec"]>; readonly binding: Mount<S> }
export function parallel<S extends Any>(scene: S, props: Props<NoInfer<S>["spec"]>):
  { readonly _tag: "Parallel"; readonly scene: S; readonly props: Props<S["spec"]> }
export function parallel(target: Any | Mount, props?: unknown) {
  return "props" in target ? { _tag: "Parallel" as const, ...target, binding: target }
    : { _tag: "Parallel" as const, scene: target, props }
}

/**
 * Suspend simulation for this scene while keeping its last frame visible.
 *
 * @category Transitions
 * @since 1.0.0-alpha.0
 */
export const pause = <S extends Any>(scene: S) => ({ _tag: "Pause", scene } as const)
/**
 * Suspend this scene and omit it from rendering.
 *
 * @category Transitions
 * @since 1.0.0-alpha.0
 */
export const sleep = <S extends Any>(scene: S) => ({ _tag: "Sleep", scene } as const)
/**
 * Reactivate a paused or sleeping scene.
 *
 * @category Transitions
 * @since 1.0.0-alpha.0
 */
export const resume = <S extends Any>(scene: S) => ({ _tag: "Resume", scene } as const)
/**
 * Remove a sibling or a whole layer. Use the match handle to stop the last layer.
 *
 * @category Transitions
 * @since 1.0.0-alpha.0
 */
export const stop = <S extends Any>(scene: S) => ({ _tag: "Stop", scene } as const)

export interface Preparation<S extends Any, E, R> {
  readonly scene: S
  readonly phase: "data" | "resources"
  readonly run: (input: never, instance: number) => Effect.Effect<unknown, E, R>
}

type PreparationInput<D extends Spec> = D extends { prepared: Schema.Constraint }
  ? { readonly props: Props<D> }
  : State<D>
type PreparationResult<D extends Spec> = D extends { prepared: Schema.Constraint } ? Prepared<D> : unknown

/** A prepared schema requests data before init. Resource-only hooks see the initialized state. */
export function prepare<S extends Any, A extends PreparationResult<NoInfer<S>["spec"]>, E, R>(
  scene: S,
  acquire: Effect.Effect<A, E, R> | ((input: PreparationInput<S["spec"]>) => Effect.Effect<A, E, R>)
): Preparation<S, E, R> {
  return {
    scene, phase: scene.spec.prepared ? "data" : "resources",
    run: typeof acquire === "function" ? acquire : () => acquire
  }
}

/** Acquire presentation resources after init, even for scenes with prepared data. */
export function resources<S extends Any, E, R>(
  scene: S,
  acquire: (state: State<S["spec"]>, instance: number) => Effect.Effect<unknown, E, R>
): Preparation<S, E, R> {
  return { scene, phase: "resources", run: acquire }
}
