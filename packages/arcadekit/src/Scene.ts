import type { Pipeable } from "effect/Pipeable"
import type * as Policy from "./Policy.js"
import { configure, sameScene } from "./internal/settings.js"
import type { Request } from "./commands/Command.js"
import type { Subscription } from "./commands/Subscription.js"
import type * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import type { Roster } from "./Roster.js"
import type * as Player from "./Player.js"
import type * as Message from "./Message.js"
import type * as Event from "./Event.js"
import type * as Input from "./Input.js"
import * as Tick from "./Tick.js"
import type { InvalidMessage, InvalidCheckpoint } from "./internal/errors.js"
import type * as World from "./internal/world.js"
import { compile } from "./internal/simulation.js"
import { isLogic, pick } from "./internal/kernel/contract.js"
import type { Logic, Pick_, Placement, Shape } from "./internal/kernel/contract.js"

/**
 * The scene API of the new kernel: one tree, contracts as keys, rounds within a tick.
 *
 * `simulation` declares a contract of the replicated simulation and `local` one of this machine's presentation.
 * `.logic` implements either. `optional` marks a dependency that may be missing, and `child` selects one.
 */
export { local, optional, simulation } from "./internal/kernel/contract.js"
export type {
  AnyContract, AnyLogic, Closed, Context, Contract, Dependency, InScope, Logic, Options, Optional, Picks, Placement,
  Provides, Reader, RequirementsOf, Shape, ShapeOf, ShapeOfLogic, Step, Tier
} from "./internal/kernel/contract.js"

/**
 * The schema and clock shared by every instance of a scene. The spec also declares which messages, facts, controls and ECS systems the rules can use.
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
  readonly messages?: readonly Message.Any[]
  readonly events?: readonly Event.Any[]
  readonly input?: Input.Layout
  readonly world?: World.Plan
}

export type Props<D extends Spec> = D extends { props: Schema.Constraint } ? D["props"]["Type"] : Record<string, never>
export type Prepared<D extends Spec> = D extends { prepared: Schema.Constraint } ? D["prepared"]["Type"] : undefined
interface InitialOptions {
  readonly seed?: number
  /** Slot count, or initial membership in slot order. Defaults to one local player. */
  readonly players?: number | readonly Player.Status[]
}
export type InitialArgs<D extends Spec> = D extends { prepared: Schema.Constraint }
  ? [options: InitialOptions & { readonly prepared: Prepared<D> }]
  : [options?: InitialOptions & { readonly prepared?: never }]
export type Model<D extends Spec> = D["model"] extends typeof EmptyModel ? {} : D["model"]["Type"]
export type InputLayout<D extends Spec> = D extends { input: Input.Layout } ? D["input"] : Input.Layout<Record<string, never>>
export type Controls<D extends Spec> = D extends { input: Input.Layout } ? Input.State<D["input"]> : Record<string, never>
export type Messages<D extends Spec> = D extends { messages: readonly Message.Any[] } ? D["messages"][number] : never
export type Events<D extends Spec> =
  D extends { events: readonly Event.Any[] } ? D["events"][number] : never
export type Intent<D extends Spec> = Exclude<Messages<D>, { readonly source: "engine" }>["Type"]
export type SystemIntent<D extends Spec> = Exclude<Messages<D>, { readonly source: "player" | "engine" }>["Type"]
export type Dispatch<D extends Spec> =
  | SystemIntent<D>
  | { readonly player: Player.Ref; readonly message: Player.Intent<D> }

export type Fact<D extends Spec> = Events<D>["Type"]

/** Even a model with no fields must reject promises and suspended work. */
export type Next<D extends Spec> = (unknown extends Model<D>
  ? Readonly<Record<string, unknown>> | string | number | boolean | readonly unknown[]
  : Model<D>) & { readonly then?: never; readonly [Effect.TypeId]?: never }
type Patch<M> = { readonly [K in keyof M]?: M[K] | ((value: M[K]) => M[K]) }

export interface Read<D extends Spec, W = World.Read<D>> {
  readonly players: readonly Player.Read<D>[]
  readonly roster: Roster
  readonly world: W
  readonly model: Model<D>
  readonly props: Props<D>
  readonly prepared: Prepared<D>
  readonly tick: number
  readonly input: Controls<D>
  /** This tick's sample, or neutral controls if the ID is unassigned or absent. */
  readonly inputOf: (id: Player.Id | null | undefined) => Controls<D>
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
  readonly message: A
}

export interface Scheduler<D extends Spec> {
  readonly random: Random
  readonly after: (key: string, ticks: number, message: SystemIntent<D>) => void
  readonly every: (key: string, ticks: number, message: SystemIntent<D>) => void
  readonly cancel: (key: string) => boolean
}

export interface Write<D extends Spec> extends Read<D, World.Write<D>>, Scheduler<D> {}

export type Initialize<D extends Spec> = (ctx: {
  readonly roster: Roster
  readonly players: readonly Player.Status[]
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
  readonly run: <const C extends readonly (ChildCommand | Request<SystemIntent<D> | void, never, unknown>)[]>(
    ...requests: C
  ) => Chained<D, F, R | CommandServices<C[number]>>
  readonly emit: (...facts: readonly F[]) => Chained<D, F, R>
  readonly write: (change: (world: World.Write<D>) => undefined) => Chained<D, F, R>
}

export type Update<D extends Spec, A extends Messages<D>> = Read<D> & Scheduler<D>
  & Result<D, Fact<D>>
  & (A extends { source: "player" } ? { readonly player: Player.Sender<D> } : {})

export interface FrameContext<D extends Spec> extends Write<D>, Result<D> {}
type Updates<D extends Spec> = [Messages<D>] extends [never] ? Record<string, never> : {
  readonly [A in Messages<D> as A["tag"]]: ($: Update<D, A>, message: A["Type"]) =>
    Next<D> | Result<D, Fact<D>, unknown>
}

export interface Requires<R> { readonly "~arcadekit/Requires": R }
export type Services<D> = D extends Requires<infer R> ? Exclude<R, import("effect/Scope").Scope> : never
type Returned<T> = T extends (...args: never[]) => infer O ? O : never
type CommandServices<C> = C extends Request<unknown, never, infer R> ? R :
  C extends { readonly session: Effect.Effect<unknown, unknown, infer R> } ? R : never
type ProgramServices<P> =
  | (P extends { update: infer U } ? Services<Returned<U[keyof U]>> : never)
  | (P extends { step: infer F } ? Services<Returned<F>> : never)
  | (P extends { subscriptions: (...a: never[]) => readonly (Subscription<unknown, infer R> | false | undefined)[] } ? R : never)
type Built<D extends Spec, P> = Scene<D & ([ProgramServices<P>] extends [never] ? {} : Requires<ProgramServices<P>>)>

type Tagged = { readonly _tag: string }
type EmitHandler<E, Msg> = (event: E) => Msg | undefined
type OnEmit<E extends Tagged, Msg> =
  | EmitHandler<E, Msg>
  | ([E] extends [never] ? never : string extends E["_tag"] ? never : {
      readonly [K in E["_tag"]]: EmitHandler<Extract<E, { readonly _tag: K }>, Msg>
    })
// Capture all returned messages, including bindings defined separately from their parent.
type InferEmit<E extends Tagged, H> = {
  readonly onEmit?: (H & Record<Exclude<keyof H, E["_tag"]>, never>) | undefined
}
type MappedMessage<H> = Exclude<H extends (...args: never[]) => infer M ? M : Returned<H[keyof H]>, undefined>

function resolveOnEmit<E extends Tagged, Msg>(listener: OnEmit<E, Msg> | undefined): EmitHandler<E, Msg> | undefined {
  if (listener === undefined || typeof listener === "function") return listener
  const handlers: Record<string, EmitHandler<never, Msg>> = listener
  return event => handlers[event._tag]!(event as never)
}

type Selection<D extends Spec> = {
  readonly model: Model<D>
  readonly props: Props<D>
}

type Binding<Msg> = {
  readonly scene: Any
  readonly onEmit?: (event: never) => Msg | undefined
  readonly leave: () => ChildCommand
} | false | null | undefined

export type Bindings<D> = D extends { children: (state: never) => infer B } ? B : {}
type ChildState<B> = B extends { scene: infer S extends Any } ? State<S["spec"]> : undefined
export type Children<D> = { readonly [N in keyof Bindings<D>]: ChildState<Bindings<D>[N]> }

type ChildOptions<S extends Any> = {
  readonly key?: string
  readonly status?: Status
  readonly onEmit?: OnEmit<Fact<S["spec"]>, Tagged> | undefined
} & (S["spec"] extends { props: Schema.Constraint }
  ? { readonly props: Props<S["spec"]> }
  : { readonly props?: Props<S["spec"]> })

/**
 * Select a child of a `Scene.simulation`, or a named child of a `Scene.define`.
 *
 * The first form takes a logic and its placement: a key tells siblings apart, and changing it restarts the scene.
 * The second form is the old runtime's: a stable key retains the instance, `false` removes it, and `onEmit` maps
 * emitted events to parent messages with a callback or one handler per tag.
 */
export function child<S extends Shape, U, B, R>(
  logic: Logic<S, U, B, R>,
  ...options: {} extends Placement<S> ? [options?: Placement<S>] : [options: Placement<S>]
): Pick_<Logic<S, U, B, R>>
export function child<S extends Any, const H = unknown>(
  scene: S, options: ChildOptions<S> & InferEmit<Fact<S["spec"]>, H>
): Child<S, MappedMessage<H>>
export function child(selected: unknown, given: unknown = {}): unknown {
  if (isLogic(selected)) return pick(selected as never, given as never)
  const scene = selected as Any, options = given as ChildOptions<Any>
  if ("session" in options) throw new TypeError("Use join to attach a session")
  if ("input" in options) throw new TypeError("Unknown child option input")
  if ("keys" in options) throw new TypeError("Unknown child option keys")
  const onEmit = resolveOnEmit(options.onEmit)
  const binding: Child<Any> = {
    scene, key: options.key ?? "", props: "props" in options ? options.props : {} as Props<Any["spec"]>,
    status: options.status ?? "active", ...(onEmit && { onEmit }),
    join: session => ({ _tag: "Join", target: binding, session }),
    cancelJoin: () => ({ _tag: "CancelJoin", target: binding }),
    leave: () => ({ _tag: "Leave", target: binding })
  }
  return Object.freeze(binding)
}

export type Program<D extends Spec> = {
  /** Complete the compiled logic with a platform host. */
  readonly view?: never
  /** Keep keyed streams alive for this instance while their keys remain selected. */
  readonly subscriptions?: (state: State<D>) => readonly (Subscription<SystemIntent<D>, unknown> | false | undefined)[]
  readonly step?: ($: FrameContext<D>) => Next<D> | Result<D, Fact<D>, unknown>
  readonly invariants?: Readonly<Record<string, (model: Model<D>, world: World.Read<D>) => boolean>>
}
  & ([Messages<D>] extends [never] ? { readonly update?: Updates<D> } : { readonly update: Updates<D> })
  & (D["model"] extends typeof EmptyModel ? { readonly init?: Initialize<D> } : { readonly init: Initialize<D> })

const EmptyModel = Schema.Record(Schema.String, Schema.Never)

/**
 * A committed simulation snapshot. Pass it to `scene.step` to compute the next frame or to `scene.checkpoint` to serialize it.
 *
 * @category Models
 * @since 1.0.0-alpha.0
 */
export interface State<D extends Spec> {
  readonly children: D extends { children: unknown } ? Children<D> : undefined
  readonly players: readonly Player.Status[]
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

/** One local, remote or replayed player sample. */
export type PlayerFrame<D extends Spec> = Input.Frame<InputLayout<D>, Player.Intent<D>>

export interface Batch<D extends Spec> {
  readonly players?: readonly (PlayerFrame<D> | undefined)[]
  /** Authority-supplied membership for this tick. Omit to keep the previous roster. */
  readonly roster?: readonly Player.Status[]
  readonly messages?: ReadonlyArray<Dispatch<D>>
  readonly input?: Partial<Controls<D>>
}

export type Receipt<A extends Message.Any> = A extends { readonly source: "engine" } ? never : A extends Message.Any ? {
  readonly tick: number
  readonly message: A["Type"]
} & (A extends { readonly source: "player" } ? { readonly player: Player.Ref } : {}) : never

/**
 * Result of one tick, including the new state, sampled controls, emitted facts and message receipts.
 *
 * @category Models
 * @since 1.0.0-alpha.0
 */
export interface Frame<D extends Spec> {
  readonly state: State<D>
  /** Present on the tick a membership change took effect. */
  readonly roster?: readonly Player.Status[]
  /** Complete samples in slot order, including commands submitted with explicit provenance. */
  readonly players: readonly PlayerFrame<D>[]
  /** Slot zero shorthand. */
  readonly input: Controls<D>
  /** Encoded facts grouped by deterministic child path, in simulation order. */
  readonly childEvents?: readonly import("./internal/emission.js").ChildEvents[]
  readonly events: ReadonlyArray<Fact<D>>
  readonly receipts: ReadonlyArray<Receipt<Messages<D>>>
  readonly commands?: readonly Command[]
  readonly scheduled: ReadonlyArray<{ readonly key: string; readonly receipt: Receipt<Messages<D>> }>
}

export interface Scene<D extends Spec> extends Pipeable {
  readonly spec: D
  readonly initial: (props: Props<D>, ...options: InitialArgs<D>) => State<D>
  /** Bind a local intent to slot zero for direct simulation and test batches. */
  readonly local: (message: Intent<D>) => Dispatch<D>
  readonly step: (previous: State<D>, batch?: Batch<D>) => Frame<D>
  readonly decodeMessage: (input: unknown) => Effect.Effect<Intent<D>, InvalidMessage>
  readonly checkpoint: (state: State<D>) => string
  readonly restore: (checkpoint: string) => Effect.Effect<State<D>, InvalidCheckpoint>
}

export { InvalidMessage, InvalidCheckpoint, InvalidState, InvariantViolation } from "./internal/errors.js"

/**
 * Define the contract of a scene and call `.logic` to supply its behavior.
 * Declare one tree in `children`. A session manages resources for committed instances.
 * Select children from the parent model and props. Restore uses the same declaration.
 * Use `.initial` and `.step` directly when all initialization data is available.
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
 * @deprecated Use `Scene.simulation` for replicated scenes. `Scene.local` and views follow in later releases, and
 * the release that completes them removes `define`.
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function define<const S extends Definition,
  const B extends Readonly<Record<string, unknown>> = never>(
  spec: { readonly [K in keyof S]: S[K] }
    & Record<Exclude<keyof S, keyof Definition | "children">, never> & {
    readonly children?: (state: Selection<Resolved<S>>) =>
      B & { readonly [K in keyof B]: Binding<SystemIntent<Resolved<NoInfer<S>>>> }
  }
) {
  type D = (Resolved<S> extends Spec ? Resolved<S> : never) &
    ([B] extends [never] ? {} : { readonly children: (state: Selection<Resolved<S>>) => B })
  for (const key of ["rejections", "rejects", "actions", "players", "mounts"]) {
    if (Object.hasOwn(spec, key)) throw new TypeError("Unknown scene option " + key)
  }
  const definition = Object.freeze({
    model: EmptyModel,
    clock: Tick.fixed(60),
    ...(!spec.clock && { inherited: true }),
    ...spec,
    ...(spec.clock && { clock: Object.freeze({ ...spec.clock }) }),
    ...(spec.messages && { messages: Object.freeze([...spec.messages]) }),
    ...(spec.events && { events: Object.freeze([...spec.events]) })
  }) as unknown as D
  function logic<const P extends Program<D>>(program: P & Record<Exclude<keyof P, keyof Program<D>>, never>): Built<D, P>
  function logic(program: Program<D>): unknown {
    if ("initial" in program || "children" in program || "mounts" in program || "players" in program || "restoreChild" in program) {
      throw new TypeError("Declare children on Scene.define")
    }
    if (program.view !== undefined) throw new TypeError("Complete the scene with a platform host")
    if (spec.model && spec.model !== EmptyModel && !program.init) throw new TypeError("A model requires init")
    if (!spec.clock && spec.world) throw new TypeError("A fixed clock is required for world")
    const rules = { ...program, init: program.init ?? (() => ({})) }
    const scene = { ...compile<D>(definition, rules as Program<D> & { init: Initialize<D> }),
      ...(program.subscriptions && { subscriptions: program.subscriptions }) }
    return Object.freeze(scene)
  }
  return { spec: definition, logic }
}

/** Common identity of heterogeneous scenes. Each exported builder retains the concrete spec. */
export interface Any extends Pipeable {
  readonly subscriptions?: (state: never) => readonly unknown[]
  readonly spec: Spec
  readonly initial: (...args: never[]) => unknown
  readonly step: (state: never) => unknown
  readonly decodeMessage: (input: unknown) => Effect.Effect<unknown, InvalidMessage>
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

/** A named child can temporarily switch to an independently driven session. */
export interface Child<S extends Any = Any, Msg = unknown> {
  readonly scene: S
  readonly key: string
  readonly props: Props<S["spec"]>
  readonly status: Status
  readonly onEmit?: EmitHandler<Fact<S["spec"]>, Msg>
  readonly join: <E, R>(session: Effect.Effect<Hosted<S["spec"]>, E, R>) => { readonly _tag: "Join"; readonly target: Child<S, Msg>; readonly session: Effect.Effect<Hosted<S["spec"]>, E, R> }
  readonly cancelJoin: () => { readonly _tag: "CancelJoin"; readonly target: Child<S, Msg> }
  readonly leave: () => { readonly _tag: "Leave"; readonly target: Child<S, Msg> }
}

type ChildCommand = {
  readonly target: { readonly scene: Any; readonly key: string }
} & ({ readonly _tag: "Join"; readonly session: Effect.Effect<unknown, unknown, unknown> }
  | { readonly _tag: "CancelJoin" | "Leave" })

export type Command = ChildCommand | Request<{ readonly _tag: string } | void, never, unknown>

/** Structural information about the children a scene can select, even when none are currently active. */
export interface WithChildren extends Any {
  readonly spec: Spec & { readonly children: (state: never) => Readonly<Record<string, unknown>> }
}

export function hasChildren(scene: Any): scene is WithChildren {
  return "children" in scene.spec && typeof scene.spec.children === "function"
}

type Selected<B> = B extends { readonly scene: infer S extends Any } ? S : never
type Descendants<S extends Any> = S extends WithChildren
  ? S | Descendants<Selected<Bindings<S["spec"]>[keyof Bindings<S["spec"]>]>> : S
type Original<T> = T extends Configuration<infer S extends Any, unknown, unknown, unknown, unknown> ? S : T
export type Members<T extends Any> = T | Descendants<T> | Original<Descendants<T>>
/** Active children play normally. Paused children stay visible without local ticks or input.
 * Sleeping children are also hidden. Descendants inherit these restrictions.
 */
export type Status = "active" | "paused" | "sleeping"

export interface Preparation<S extends Any, E, R, Phase extends "data" | "resources" = "data" | "resources"> {
  readonly scene: S
  readonly phase: Phase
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
): Preparation<S, E, R, S["spec"] extends { prepared: Schema.Constraint } ? "data" : "resources"> {
  return {
    scene, phase: (scene.spec.prepared ? "data" : "resources") as S["spec"] extends { prepared: Schema.Constraint } ? "data" : "resources",
    run: typeof acquire === "function" ? acquire : () => acquire
  }
}

/** Acquire presentation resources after init, even for scenes with prepared data. */
export function resources<S extends Any, E, R>(
  scene: S,
  acquire: (state: State<S["spec"]>, instance: number) => Effect.Effect<unknown, E, R>
): Preparation<S, E, R, "resources"> {
  return { scene, phase: "resources", run: acquire }
}

// Configuration is covariant in its dependencies. Keep the original scene type
// so piping another operator combines (rather than intersects) its requirements.
declare const Config: unique symbol
export interface Configuration<S, E, P, R, Ready> {
  readonly [Config]: { readonly source: S; readonly error: E; readonly preparation: P; readonly services: R; readonly ready: Ready }
}
type Settings<S> = S extends Configuration<unknown, unknown, unknown, unknown, unknown>
  ? S[typeof Config] : { source: S; error: never; preparation: never; services: never; ready: never }
type Configured<S, E, P, R, Ready = never> = Settings<S>["source"] & Configuration<Settings<S>["source"],
  Settings<S>["error"] | E, Settings<S>["preparation"] | P, Settings<S>["services"] | R, Settings<S>["ready"] | Ready>

export type All<S extends Any> = Members<S>
export type Requirements<S extends Any> = Services<All<S>["spec"]> | Settings<All<S>>["services"]
export type Failure<S extends Any> = Settings<All<S>>["error"]
export type LoadError<S extends Any> = Settings<All<S>>["preparation"]
export type Runnable<S extends Any> = S["spec"] extends { prepared: Schema.Constraint }
  ? [Extract<Settings<S>["ready"], "fixture" | "loader">] extends [never] ? never : S
  : S

/** Replication needs deterministic data before initialization. */
export type Replicable<S extends Any> = "loader" extends Settings<All<S>>["ready"] ? never : Runnable<S>

/** Install a confirmed policy on this scene or one of its descendants. */
export function withPolicy<D extends Spec, E, R>(policy: Policy.Policy<D, E, R>) {
  return <S extends Any>(scene: S & ([D] extends [All<S>["spec"]] ? unknown : never)): Configured<S, E, never, R> => {
    if (!hasChildren(scene) && !sameScene(scene, policy.scene)) throw new TypeError("Policy belongs to a different scene")
    return configure(scene, { policy }) as Configured<S, E, never, R>
  }
}

/** Install a data loader or an instance-scoped resource hook. */
export function withPreparation<T extends Any, P, R, K extends "data" | "resources">(hook: Preparation<T, P, R, K>) {
  type Installed<S extends Any> = Configured<S, never, P, R,
    "hook" | (K extends "data" ? "loader" : never)>
  return <S extends Any>(scene: S & ([T["spec"]] extends [All<S>["spec"]] ? unknown : never)): Installed<S> => {
    if (!hasChildren(scene) && !sameScene(scene, hook.scene)) throw new TypeError("Preparation belongs to a different scene")
    return configure(scene, { hook }) as Installed<S>
  }
}

/** Supply prepared data for a deterministic fixture or a replicated scene. */
export function withPrepared<const A>(prepared: A) {
  return <S extends Any>(scene: S & (S["spec"] extends { prepared: Schema.Constraint }
    ? [A] extends [Prepared<S["spec"]>] ? unknown : never : never)): Configured<S, never, never, never, "fixture"> => {
    if (!scene.spec.prepared) throw new TypeError("This scene has no prepared data")
    return configure(scene, { prepared }) as Configured<S, never, never, never, "fixture">
  }
}
