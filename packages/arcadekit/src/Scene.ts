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
  readonly children: { readonly [N in keyof Groups<D>]: Channel<Groups<D>[N], Chained<D, F, R>> }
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
type EmitHandler<E, Msg, Args extends readonly unknown[]> = (event: E, ...args: Args) => Msg | undefined
type OnEmit<E extends Tagged, Msg, Args extends readonly unknown[]> =
  | EmitHandler<E, Msg, Args>
  | ([E] extends [never] ? never : string extends E["_tag"] ? never : {
      readonly [K in E["_tag"]]: EmitHandler<Extract<E, { readonly _tag: K }>, Msg, Args>
    })
// Capture all returned messages, including bindings defined separately from their parent.
type InferEmit<E extends Tagged, H> = {
  readonly onEmit?: (H & Record<Exclude<keyof H, E["_tag"]>, never>) | undefined
}
type MappedMessage<H> = Exclude<H extends (...args: never[]) => infer M ? M : Returned<H[keyof H]>, undefined>

function resolveOnEmit<E extends Tagged, Msg, Args extends readonly unknown[]>(
  listener: OnEmit<E, Msg, Args> | undefined
): EmitHandler<E, Msg, Args> | undefined {
  if (listener === undefined || typeof listener === "function") return listener
  const handlers: Record<string, EmitHandler<never, Msg, Args>> = listener
  return (event, ...args) => handlers[event._tag]!(event as never, ...args)
}

type Selection<D extends Spec> = {
  readonly model: Model<D>
  readonly props: Props<D>
  readonly roster: Roster
}

/** Controls sampled once by the enclosing simulation. */
export interface InputFrame<I> {
  readonly input: I
  readonly inputOf: (member: string) => I
}

type Placement<S extends Any, K extends string, I, M> = {
  readonly scene: S
  readonly many: boolean
  readonly keys: readonly K[]
  readonly props: (key: K) => Props<S["spec"]>
  readonly status: (key: K) => "active" | "paused"
  readonly input?: (frame: InputFrame<I>, key: K) => Partial<Controls<S["spec"]>>
  readonly onEmit?: (event: Fact<S["spec"]>, key: K) => M | undefined
}

type SimulationBinding<I, M> = {
  readonly scene: Any
  readonly many: boolean
  readonly keys: readonly string[]
  readonly props: (key: never) => unknown
  readonly status: (key: never) => "active" | "paused"
  readonly input?: (frame: InputFrame<I>, key: never) => unknown
  readonly onEmit?: (event: never, key: never) => M | undefined
} | false | null | undefined

type Groups<D> = D extends { children: (state: never) => infer B } ? B : {}
type ChildState<B> = B extends { scene: infer S extends Any }
  ? B extends { many: true; keys: readonly (infer K extends string)[] }
    ? Readonly<Partial<Record<K, State<S["spec"]>>>> : State<S["spec"]>
  : undefined
export type Children<D> = { readonly [N in keyof Groups<D>]: ChildState<Groups<D>[N]> }
type Channel<B, Chain> = B extends { scene: infer S extends Any }
  ? B extends { many: true; keys: readonly (infer K extends string)[] }
    ? { readonly get: (key: K) => Model<S["spec"]> | undefined; readonly send: (key: K, message: SystemIntent<S["spec"]>) => Chain }
    : { readonly get: () => Model<S["spec"]> | undefined; readonly send: (message: SystemIntent<S["spec"]>) => Chain }
  : undefined

type ChildOptions<S extends Any, K extends string, I, Many extends boolean> = {
  readonly input?: (frame: InputFrame<I>, key: K) => Partial<Controls<S["spec"]>>
  readonly onEmit?: OnEmit<Fact<S["spec"]>, Tagged, [K]>
} & (Many extends true ? {
  readonly keys: readonly K[]
  readonly status?: (key: K) => "active" | "paused"
} : { readonly key?: K; readonly status?: "active" | "paused" })
  & (S["spec"] extends { props: Schema.Constraint }
    ? { readonly props: Many extends true ? (key: K) => Props<S["spec"]> : Props<S["spec"]> }
    : { readonly props?: Many extends true ? (key: K) => Props<S["spec"]> : Props<S["spec"]> })

/** Select one deterministic scene. Its clock, transaction and lifetime belong to the parent. */
export function child<S extends Any, const K extends string = string, const H = unknown>(
  scene: S, options: ChildOptions<S, K, unknown, false> & { readonly input?: never } & InferEmit<Fact<S["spec"]>, H>
): Placement<S, NoInfer<K>, unknown, MappedMessage<H>> & { readonly many: false }
export function child<S extends Any, const K extends string = string, I = Controls<S["spec"]>, const H = unknown>(
  scene: S, options: ChildOptions<S, K, I, false> & InferEmit<Fact<S["spec"]>, H>
): Placement<S, NoInfer<K>, I, MappedMessage<H>> & { readonly many: false }
export function child<S extends Any>(scene: S, options: ChildOptions<S, string, never, false>): unknown {
  const onEmit = resolveOnEmit(options.onEmit)
  return Object.freeze({
    scene, many: false, keys: Object.freeze([options.key ?? ""]), props: () => "props" in options ? options.props : {},
    status: () => options.status ?? "active", input: options.input, onEmit
  })
}

/** Select independent instances by stable key. Key order determines the order of their steps. */
export function childMany<S extends Any, const K extends string, const H = unknown>(
  scene: S, options: ChildOptions<S, K, unknown, true> & { readonly input?: never } & InferEmit<Fact<S["spec"]>, H>
): Placement<S, NoInfer<K>, unknown, MappedMessage<H>> & { readonly many: true }
export function childMany<S extends Any, const K extends string, I = Controls<S["spec"]>, const H = unknown>(
  scene: S, options: ChildOptions<S, K, I, true> & InferEmit<Fact<S["spec"]>, H>
): Placement<S, NoInfer<K>, I, MappedMessage<H>> & { readonly many: true }
export function childMany<S extends Any>(scene: S, options: ChildOptions<S, string, never, true>): unknown {
  if (!Array.isArray(options.keys)) throw new TypeError("Expected an array of child keys")
  return Object.freeze({
    scene, many: true, keys: Object.freeze([...options.keys]), props: options.props ?? (() => ({})),
    status: options.status ?? (() => "active"), input: options.input, onEmit: resolveOnEmit(options.onEmit)
  })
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

export { InvalidMessage, InvalidCheckpoint, InvariantViolation } from "./internal/errors.js"

/**
 * Define the contract of a scene and call `.logic` to supply its behavior.
 * For independently hosted scenes, declare `mounts` here and run the root with `Session.open` or `Session.start`.
 * Each child is selected from the parent model and props. Restore uses the same declaration.
 * For a single scene, `.initial` and `.step` also work directly.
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
export function define<const S extends Definition, const C extends Readonly<Record<string, unknown>> = never,
  const B extends Readonly<Record<string, unknown>> = never>(
  spec: { readonly [K in keyof S]: S[K] }
    & Record<Exclude<keyof S, keyof Definition | "children" | "mounts">, never> & {
    readonly children?: (state: Selection<Resolved<S>>) =>
      B & { readonly [K in keyof B]: SimulationBinding<Controls<Resolved<NoInfer<S>>>, SystemIntent<Resolved<NoInfer<S>>>> }
    readonly mounts?: (state: { readonly model: Model<Resolved<S>>; readonly props: Props<Resolved<S>> }) =>
      C & { readonly [K in keyof C]: Binding<SystemIntent<Resolved<NoInfer<S>>>> }
  }
) {
  type D = (Resolved<S> extends Spec ? Resolved<S> : never) &
    ([B] extends [never] ? {} : { readonly children: (state: Selection<Resolved<S>>) => B })
  for (const key of ["rejections", "rejects", "actions", "players"]) {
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
  function logic<const P extends Program<D>>(program: P & Record<Exclude<keyof P, keyof Program<D>>, never>): Built<D, P> & (
    [C] extends [never] ? {} : Tree<Extract<C[keyof C], Mount>["scene"]> & {
      readonly bindings: (state: Pick<State<D>, "props" | "model">) => C
    }
  )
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
    return Object.freeze(spec.mounts ? { ...scene, bindings: spec.mounts } : scene)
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

/** The parent supplies bindings. Reusing a child never shares its running instance. */
export interface Mount<S extends Any = Any, Msg = unknown> {
  readonly scene: S
  readonly key?: string
  /** Paused children stay visible. Sleeping children also suspend presentation. */
  readonly status?: Status
  readonly props: unknown
  readonly onEmit?: (event: never) => Msg | undefined
}

/** A local child and pure commands for switching its session in the current parent.
 * @category Models
 * @since 1.0.0-alpha.0
 */
export interface HostedChild<S extends Any = Any, Msg = unknown> extends Mount<S, Msg> {
  readonly onEmit?: (event: Fact<S["spec"]>) => Msg | undefined
  readonly join: <E, R>(session: Effect.Effect<Hosted<S["spec"]>, E, R>) => { readonly _tag: "Join"; readonly target: Mount<S>; readonly session: Effect.Effect<Hosted<S["spec"]>, E, R> }
  readonly cancelJoin: () => { readonly _tag: "CancelJoin"; readonly target: Mount<S> }
  readonly leave: () => { readonly _tag: "Leave"; readonly target: Mount<S> }
}

type ChildCommand = {
  readonly target: Mount
} & ({ readonly _tag: "Join"; readonly session: Effect.Effect<unknown, unknown, unknown> }
  | { readonly _tag: "CancelJoin" | "Leave" })

type Binding<Msg> = (Mount<Any, Msg> & { readonly leave: () => ChildCommand }) | false | null | undefined

export type Command = ChildCommand | Request<{ readonly _tag: string } | void, never, unknown>

type HostedOptions<S extends Any> = {
  readonly props: Props<S["spec"]>
  readonly key?: string
  /** Paused children stay visible. Sleeping children also suspend presentation. */
  readonly status?: Status
  readonly onEmit?: OnEmit<Fact<S["spec"]>, Tagged, []> | undefined
}

/**
 * Bind a child to a name returned by its parent's `mounts` function. Keeping
 * the name, scene and key preserves the instance. Change the key for new initial
 * props or return `false` to remove it. Listen to the child's declared events
 * with `onEmit`. Use one callback or a handler for every event tag. Each
 * receives the event and returns a parent message or `undefined` to ignore it.
 *
 * @example
 * ```ts
 * import { Schema } from "effect"
 * import { Event, Message, Scene } from "arcadekit"
 *
 * class TogglePause extends Message.make("TogglePause") {}
 * class Finished extends Event.make("Finished") {}
 * const Track = Scene.define({ name: "Track", events: [Finished] }).logic({})
 * const Menu = Scene.define({ name: "Menu" }).logic({})
 * const Game = Scene.define({
 *   name: "Racer", model: Schema.Boolean, messages: [TogglePause],
 *   mounts: ({ model: paused }) => ({
 *     track: Scene.hosted(Track, {
 *       props: {}, status: paused ? "paused" : "active",
 *       onEmit: { Finished: () => new TogglePause() }
 *     }),
 *     menu: paused && Scene.hosted(Menu, { props: {} })
 *   })
 * }).logic({
 *   init: () => false,
 *   update: { TogglePause: $ => $.set(!$.model) }
 * })
 * ```
 *
 * @category Constructors
 */
export function hosted<S extends Any, const H = unknown>(
  scene: S, options: HostedOptions<S> & InferEmit<Fact<S["spec"]>, H>
): HostedChild<S, MappedMessage<H>>
export function hosted<S extends Any>(scene: S, options: HostedOptions<S>): HostedChild<S> {
  if (!("props" in options) || "session" in options) throw new TypeError("A child needs local props")
  const { onEmit: listener, ...placement } = options
  const onEmit = resolveOnEmit(listener)
  const local: HostedChild<S> = {
    scene, ...placement, ...(onEmit && { onEmit }),
    join: session => ({ _tag: "Join", target: local, session }),
    cancelJoin: () => ({ _tag: "CancelJoin", target: local }),
    leave: () => ({ _tag: "Leave", target: local })
  }
  return Object.freeze(local)
}

export interface Tree<S extends Any = Any> extends Any {
  readonly bindings: (state: never) => Readonly<Record<string, Mount<S> | false | null | undefined>>
}

export function isTree(scene: Any): scene is Tree {
  return "bindings" in scene
}

type Descendants<S> = S extends Tree<infer C> ? S | Descendants<C> : S
export type TreeServices<T extends Tree> = Requirements<T>
type Original<T> = T extends Configuration<infer S extends Any, unknown, unknown, unknown, unknown> ? S : T
export type Members<T extends Tree> = T | Descendants<T> | Original<Descendants<T>>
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

export type All<S extends Any> = S extends Tree ? Members<S> : S
export type Requirements<S extends Any> = Services<All<S>["spec"]> | Settings<All<S>>["services"]
export type Failure<S extends Any> = Settings<All<S>>["error"]
export type LoadError<S extends Any> = Settings<All<S>>["preparation"]
export type Runnable<S extends Any> = S["spec"] extends { prepared: Schema.Constraint }
  ? [Extract<Settings<S>["ready"], "fixture" | "loader">] extends [never] ? never : S
  : S

/** Replication requires a single scene with synchronous initialization. */
export type Replicable<S extends Any> = S extends Tree ? never
  : "hook" extends Settings<S>["ready"] ? never : Runnable<S>

/** Install a confirmed policy on this scene or one of its descendants. */
export function withPolicy<D extends Spec, E, R>(policy: Policy.Policy<D, E, R>) {
  return <S extends Any>(scene: S & ([D] extends [All<S>["spec"]] ? unknown : never)): Configured<S, E, never, R> => {
    if (!isTree(scene) && !sameScene(scene, policy.scene)) throw new TypeError("Policy belongs to a different scene")
    return configure(scene, { policy }) as Configured<S, E, never, R>
  }
}

/** Install a data loader or an instance-scoped resource hook. */
export function withPreparation<T extends Any, P, R, K extends "data" | "resources">(hook: Preparation<T, P, R, K>) {
  type Installed<S extends Any> = Configured<S, never, P, R,
    "hook" | (K extends "data" ? T["spec"] extends S["spec"] ? "loader" : never : never)>
  return <S extends Any>(scene: S & ([T["spec"]] extends [All<S>["spec"]] ? unknown : never)): Installed<S> => {
    if (!isTree(scene) && !sameScene(scene, hook.scene)) throw new TypeError("Preparation belongs to a different scene")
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
