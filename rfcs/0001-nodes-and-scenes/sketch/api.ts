/**
 * RFC 0001: the public API of the node tree, as declarations. Nothing here has a body.
 *
 * What stays as it is in arcadekit today is imported: messages, players, input actions, the ECS columns, body
 * definitions, cameras, the canvas vocabulary and the audio mixer. `game.ts` is a whole game written against this
 * file, `misuse.ts` is the mistakes it refuses, and `inference.ts` pins what it infers.
 */
import type * as Context from "effect/Context"
import type * as Effect from "effect/Effect"
import type * as Layer from "effect/Layer"
import type * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import type * as View from "effect/ui/View"
import type { Html } from "effect/ui/html"
import type { Input, Message, Player, Session as Current } from "arcadekit"
import type { Asset } from "arcadekit/assets"
import type { Audio } from "arcadekit/audio"
import type { Canvas as Canvas2D, Renderer } from "arcadekit/browser"
import type { Camera2D } from "arcadekit/camera"
import type { Component } from "arcadekit/ecs"
import type { Body, Physics2D, Shape as Collider } from "arcadekit/physics/2d"

// ---------------------------------------------------------------------------------------------------------------------
// Small tools
// ---------------------------------------------------------------------------------------------------------------------

type Fields = Schema.Struct.Fields
type Data<F extends Fields> = { readonly [K in keyof Schema.Struct<F>["Type"]]: Schema.Struct<F>["Type"][K] }
type Said<M> = M extends Message.Any ? M["Type"] : never
/** Assignable one level deep. A nested value is replaced, never edited, so commits can share it. */
type Draft<T> = { -readonly [K in keyof T]: T[K] }
/** Leave the argument out when nothing in it is required. */
type Optionally<O> = {} extends O ? [options?: O] : [options: O]

export interface Vector2 {
  readonly x: number
  readonly y: number
}
export interface Pose2 extends Vector2 {
  readonly angle: number
}
/** Where a node is put, relative to its parent. The angle defaults to 0. */
export interface At2 extends Vector2 {
  readonly angle?: number
}
export interface Velocity2 extends Vector2 {
  readonly angular: number
}

// ---------------------------------------------------------------------------------------------------------------------
// Bases: what a kind of node can do beyond holding state. A kind extends exactly one, as a Godot script does.
// ---------------------------------------------------------------------------------------------------------------------

/** A scene whose type lists this can only run below a node of that name. `Gives` of a base satisfies it too. */
export interface Above<out Name extends string> {
  readonly "~arcadekit/Above": Name
}

/**
 * A type-level record of what a base adds. Physics and other packages implement it, and the kernel knows only this.
 * `Props` is bound to the props of the kind when `Setup` is read.
 */
export interface Base {
  readonly id: string
  readonly Props: object
  /** Added to `self` in the handlers of the node. */
  readonly Self: object
  /** Added to what every other node, look and test reads. */
  readonly Seen: object
  /** Added to the options of `.scene(...)`. */
  readonly Setup: object
  /** Added to the options of `Node.part` and `slot.spawn`. */
  readonly Place: object
  /** What it needs from above, or from a Layer. */
  readonly Needs: unknown
  readonly Gives: unknown
  /** It has a place on a stage, so a stage has to know how it looks. */
  readonly spatial: boolean
  /** It has bodies, so it can touch and be touched. */
  readonly solid: boolean
}

/** No base: state, behavior and children only. */
export interface Plain extends Base {
  readonly id: "Plain"
  readonly Self: {}
  readonly Seen: {}
  readonly Setup: {}
  readonly Place: {}
  readonly Needs: never
  readonly Gives: never
  readonly spatial: false
  readonly solid: false
}

/** A place relative to its parent, and nothing physical. */
export interface Node2D extends Base {
  readonly id: "Node2D"
  readonly Self: {
    /** Relative to the parent. Assign its fields to move the node. */
    readonly transform: Draft<Pose2>
    /** In the world: this transform as it is now, under the poses above as this round found them. */
    readonly pose: Pose2
  }
  readonly Seen: { readonly pose: Pose2 }
  readonly Setup: {}
  readonly Place: { readonly at?: At2 }
  readonly Needs: never
  readonly Gives: never
  readonly spatial: true
  readonly solid: false
}

export interface RayHit {
  readonly kind: string
  readonly ref: Ref<string>
  readonly point: Vector2
  readonly normal: Vector2
  readonly distance: number
}

/** Questions to the solver, answered from its last step. Results are ordered by distance, then oldest first. */
export interface Space2D {
  readonly raycast: (from: Vector2, direction: Vector2, distance: number, skip?: Ref<string>) => RayHit | undefined
  readonly within: <S extends Shape>(kind: Kind<S>, center: Vector2, radius: number) => readonly Handle<S>[]
}

/** The one physics world of the bodies below it. A game normally has one, at the root of its simulation. */
export interface World2D extends Base {
  readonly id: "World2D"
  readonly Self: { readonly space: Space2D }
  readonly Seen: {}
  readonly Setup: { readonly physics: Physics2D.Options }
  readonly Place: {}
  readonly Needs: Physics2D.Engine
  readonly Gives: Above<"World2D">
  readonly spatial: false
  readonly solid: false
}

/** Evaluated once, when the node is made. A restored body comes from the checkpoint. */
interface BodySetup<Props> {
  readonly body: (props: Props) => Body.Definition
}
/** A region has a shape and nothing else: no mass, no material, no velocity. */
export interface Region {
  readonly shape: Collider.Shape
  readonly groups?: number
}
interface AreaSetup<Props> {
  readonly area: (props: Props) => Region
}
/** Everything the solver knows: it can touch and be touched, and it needs a world above it. */
interface Touching extends Base {
  readonly Needs: Above<"World2D">
  readonly Gives: never
  readonly spatial: true
  readonly solid: true
}
interface Solid extends Touching {
  readonly Setup: BodySetup<this["Props"]>
}

/** Moved by the solver. Its pose is in the world, whatever it hangs under. */
export interface RigidBody2D extends Solid {
  readonly id: "RigidBody2D"
  readonly Self: {
    readonly pose: Pose2
    /** What you assign you read back at once. Others read it from the next round, and the solver starts from it. */
    readonly velocity: Draft<Velocity2>
    readonly space: Space2D
    /**
     * Both act on the next physics step, at the center of mass or at a point of the world. That is the step of this
     * tick, or of the next tick when a contact handler asks. Until then they wait in the body's row, which is in the
     * checkpoint.
     */
    readonly applyForce: (force: Vector2, at?: Vector2) => void
    readonly applyImpulse: (impulse: Vector2, at?: Vector2) => void
    readonly applyTorque: (torque: number) => void
    /** Move without passing through what lies between. Views do not interpolate across it. */
    readonly teleport: (pose: At2) => void
  }
  readonly Seen: { readonly pose: Pose2; readonly velocity: Velocity2 }
  readonly Place: { readonly at: At2; readonly velocity?: Partial<Velocity2> }
}

/** Never moves. */
export interface StaticBody2D extends Solid {
  readonly id: "StaticBody2D"
  readonly Self: { readonly pose: Pose2; readonly space: Space2D }
  readonly Seen: { readonly pose: Pose2 }
  readonly Place: { readonly at: At2 }
}

/** A region that notices bodies and stops none. It follows its parent. */
export interface Area2D extends Touching {
  readonly id: "Area2D"
  readonly Setup: AreaSetup<this["Props"]>
  readonly Self: {
    readonly transform: Draft<Pose2>
    readonly pose: Pose2
    readonly space: Space2D
    /** The nodes of a kind inside the region as the last physics step left them, oldest first. */
    readonly touching: <S extends Shape>(kind: Kind<S>) => readonly Handle<S>[]
  }
  readonly Seen: {
    readonly pose: Pose2
    /**
     * The same list as references, for `share` and for looks. The solver keeps it, so no scene keeps a second copy
     * in its state. A kind the scene does not list in `meets` is not tracked, and asking for it fails the tick.
     */
    readonly touching: <S extends Shape>(kind: Kind<S>) => readonly Ref<S["name"]>[]
  }
  readonly Place: { readonly at?: At2 }
}

type Columns = Readonly<Record<string, Component.Any>>
/** One row of a swarm. It is not a node: it has no handlers, no timers and no mail. */
export type RowId = number & { readonly "~arcadekit/Row": true }
export type SwarmRow<C extends Columns> =
  & { readonly id: RowId; readonly pose: Pose2; readonly velocity: Draft<Velocity2> }
  & { readonly [K in keyof C]: Draft<Component.Data<C[K]>> }
export type SwarmSeen<C extends Columns> =
  & { readonly id: RowId; readonly pose: Pose2; readonly velocity: Velocity2 }
  & { readonly [K in keyof C]: Component.Data<C[K]> }
type RowStart<C extends Columns> =
  & { readonly at: At2; readonly velocity?: Partial<Velocity2> }
  & { readonly [K in keyof C]: Component.Data<C[K]> }

/** One node that owns many bodies of one shape, as rows of packed columns in the world above it. */
export interface Swarm2D<C extends Columns = Columns> extends Solid {
  readonly id: "Swarm2D"
  readonly Self: {
    readonly space: Space2D
    readonly rows: {
      readonly size: number
      /** The row is only valid inside the call. */
      readonly forEach: (visit: (row: SwarmRow<C>) => void) => void
      readonly spawn: (row: RowStart<C>) => RowId
      readonly remove: (id: RowId) => void
    }
  }
  readonly Seen: {
    readonly rows: { readonly size: number; readonly forEach: (visit: (row: SwarmSeen<C>) => void) => void }
  }
  readonly Place: {}
}

export declare const Node2D: Node2D
export declare const World2D: World2D
export declare const RigidBody2D: RigidBody2D
export declare const StaticBody2D: StaticBody2D
export declare const Area2D: Area2D
export declare function Swarm2D<const C extends Columns = {}>(columns?: C): Swarm2D<C>

/** Where a base finds one node: its reference, its parent, and the value the base itself keeps in the record. */
export interface Site<K> {
  readonly ref: Ref<string>
  readonly parent: Ref<string> | null
  kept: K
}
/**
 * How a package adds a base. The kernel calls these and knows nothing else about space or bodies. `W` is the value of
 * the node above that provides the world, open for the current tick, or `null` for a base that needs none.
 *
 * This is the half that concerns one node. The half that concerns a tick is not sketched: applying intents, stepping a
 * world, reporting contacts, and saving and restoring it.
 */
export interface BaseRuntime<B extends Base, K, W> {
  readonly id: B["id"]
  readonly spatial: B["spatial"]
  readonly solid: B["solid"]
  /** What it keeps in the record of a node, such as a transform. Packed rows stay in the world. */
  readonly kept: Schema.Codec<K, Schema.Json>
  readonly enter: (world: W, setup: B["Setup"], place: B["Place"], site: Omit<Site<K>, "kept">) => K
  readonly exit: (world: W, site: Site<K>) => void
  readonly self: (world: W, site: Site<K>) => B["Self"]
  readonly seen: (world: W, site: Readonly<Site<K>>) => B["Seen"]
}
export declare function defineBase<B extends Base>(): <K, W>(runtime: BaseRuntime<B, K, W>) => B

type SetupOf<S extends Shape> = (S["base"] & { readonly Props: S["props"] })["Setup"]

// ---------------------------------------------------------------------------------------------------------------------
// Kinds: the typed contract of a node. Other modules depend on this and never on a scene.
// ---------------------------------------------------------------------------------------------------------------------

export interface Shape {
  readonly name: string
  readonly tier: "simulation" | "local"
  readonly base: Base
  readonly props: object
  readonly shared: object
  readonly accepts: Message.Any
  readonly emits: Message.Any
  readonly input: Input.Group
  readonly mortal: boolean
}

/** The identity of a node. It is a string, never reused, and stays equal across ticks, checkpoints and machines. */
export type Ref<Name extends string> = string & { readonly "~arcadekit/Ref": Name }

/** Any other node, as a handler sees it: what it shares as of the start of this round, and a way to tell it something. */
export type Handle<S extends Shape> = Seen<S> & {
  /** Messages of the authority are not among them: only a policy sends those. */
  readonly send: (message: Said<Exclude<S["accepts"], { readonly source: string }>>) => void
}

/** A node as a look, a test or a replica sees it. */
export type Seen<S extends Shape> = {
  readonly ref: Ref<S["name"]>
  /** The member whose input reaches this node: its own `owner`, or the nearest one above. */
  readonly owner: Player.Id | null
  readonly props: S["props"]
  readonly shared: S["shared"]
} & S["base"]["Seen"]

/** What another tier may do with a node: a local node reads a simulation and cannot send to it. Only input reaches one. */
type Met<Me extends Shape, S extends Shape> = S["tier"] extends Me["tier"] ? Handle<S> : Seen<S>
/** The nodes a handler can ask for: those of its own tree. A simulation never sees local nodes. */
type Reach<Me extends Shape> = Shape & { readonly tier: Me["tier"] }

export interface Kind<S extends Shape> {
  readonly name: S["name"]
  readonly "~arcadekit/Shape": S
  /**
   * Complete the kind with state, children and behavior. One kind can have several scenes, such as a human and a
   * bot driver, and they need not keep the same state.
   */
  readonly scene: <
    const St extends Fields = {},
    const P extends Parts = {},
    const L extends Slots = {},
    const N extends readonly AnyKind[] = readonly [],
    const M extends readonly AnyKind[] = readonly [],
    const V extends readonly Context.Key<any, any>[] = readonly [],
    T extends string = never
  >(options: SceneOptions<S, St, P, L, N, M, V, T>) => Scene<S, Data<St>, P, L, Members<S, P, L>, Requires<S, P, L, N, V>>
}
export type AnyKind = { readonly name: string; readonly "~arcadekit/Shape": Shape }
type ShapeOf<K> = K extends { readonly "~arcadekit/Shape": infer S extends Shape } ? S : never

interface KindOptions<
  N extends string, P extends Fields, Sh extends Fields, A extends readonly Message.Any[], E extends readonly Message.Any[],
  I extends Input.Group, F extends boolean
> {
  readonly name: N
  /** Given when the node is made. Only a parent that selects the node from its own state gives it new ones. */
  readonly props?: P
  /**
   * What other nodes, looks, tests and replicas may read of this node. The kind says what, as a schema; the scene
   * says how, in `share`. A node's state is private and is not declared here at all.
   */
  readonly shares?: Sh
  /** Calls down: what others may tell this node. Its scenes have to handle every one. */
  readonly accepts?: A
  /** Signals up: what this node announces to its parent. */
  readonly emits?: E
  readonly input?: I
  /** Keep these controls inside this subtree for as long as the node lives. */
  readonly captures?: Input.Captures
  /** The node may end its own life with `self.free()`, so it can only be spawned: never a part, never selected. */
  readonly mortal?: F
}

export declare namespace Node {
  /** A node of the simulation: deterministic, checkpointed, rolled back and replicated. */
  function simulation<
    const N extends string, B extends Base = Plain, const P extends Fields = {}, const Sh extends Fields = {},
    const A extends readonly Message.Any[] = readonly [], const E extends readonly Message.Any[] = readonly [],
    I extends Input.Group = {}, F extends boolean = false
  >(options: KindOptions<N, P, Sh, A, E, I, F> & { readonly base?: B }): Kind<{
    readonly name: N; readonly tier: "simulation"; readonly base: B; readonly props: Data<P>
    readonly shared: Data<Sh>; readonly accepts: A[number]; readonly emits: E[number]; readonly input: I; readonly mortal: F
  }>

  /** A node of this machine: menus, sessions, settings. It may run Effects and is never checkpointed. */
  function local<
    const N extends string, const P extends Fields = {}, const Sh extends Fields = {},
    const A extends readonly Message.Any[] = readonly [], const E extends readonly Message.Any[] = readonly [],
    I extends Input.Group = {}, F extends boolean = false
  >(options: KindOptions<N, P, Sh, A, E, I, F>): Kind<{
    readonly name: N; readonly tier: "local"; readonly base: Plain; readonly props: Data<P>
    readonly shared: Data<Sh>; readonly accepts: A[number]; readonly emits: E[number]; readonly input: I; readonly mortal: F
  }>

  /** A child that is made with its parent, lives exactly as long, and is reached by name. Use it in `parts`. */
  function part<Sc extends AnyScene>(
    scene: Sc & Immortal<Sc>, ...options: Optionally<Placement<ShapeOf<Sc>>>
  ): Part<Sc>

  /**
   * Children that follow the parent's state. Use it in `slots`: the scene's `select` then says, from props, state and
   * the roster, which children the slot holds. Nothing else puts a node into it or takes one out.
   */
  function each<Sc extends AnyScene>(scene: Sc & Immortal<Sc>): Each<Sc>

  /** The type of another node of a kind, for a helper function that is given one. */
  type Of<K extends AnyKind> = Handle<ShapeOf<K>>

  /**
   * The schema of a reference to a node of the named kind, for state, props and messages. It goes by name because
   * a message is declared before the kind that accepts it, and kinds refer to each other and to themselves. The
   * name is checked where the reference is used: `self.get(Car, ref)` refuses a `Ref<"Shell">`.
   */
  function ref<const Name extends string>(name: Name): Schema.Codec<Ref<Name>, string>
}

type Immortal<Sc> = ShapeOf<Sc>["mortal"] extends false ? unknown
  : { readonly "This kind is `mortal`: list its scene in `slots` and spawn it": ShapeOf<Sc>["name"] }

// ---------------------------------------------------------------------------------------------------------------------
// Scenes: a kind with its parts and its behavior. This is the template that is instanced.
// ---------------------------------------------------------------------------------------------------------------------

/** One kind below a scene, kept in the type so that a stage and a session can check what they are given. */
export interface Member<Name extends string, Spatial extends boolean> {
  readonly name: Name
  readonly spatial: Spatial
}

export interface Scene<S extends Shape, out St, out P, out L, out M, out R> {
  readonly kind: Kind<S>
  readonly "~arcadekit/Shape": S
  readonly "~arcadekit/State": St
  readonly "~arcadekit/Parts": P
  readonly "~arcadekit/Slots": L
  readonly "~arcadekit/Members": M
  readonly "~arcadekit/Requires"?: (_: never) => R
}
export type AnyScene = {
  readonly "~arcadekit/Shape": Shape
  readonly "~arcadekit/State": unknown
  readonly "~arcadekit/Parts": unknown
  readonly "~arcadekit/Slots": unknown
  readonly "~arcadekit/Members": unknown
  readonly "~arcadekit/Requires"?: (_: never) => unknown
}
type RequiresOf<Sc> = Sc extends { readonly "~arcadekit/Requires"?: (_: never) => infer R } ? R : never
type MembersOf<Sc> = Sc extends { readonly "~arcadekit/Members": infer M } ? M : never
type SlotsOf<Sc> = Sc extends { readonly "~arcadekit/Slots": infer L } ? L : never
export type StateOf<Sc> = Sc extends { readonly "~arcadekit/State": infer St } ? St : never

export interface Part<out Sc> {
  readonly scene: Sc
}
export interface Each<out Sc> {
  readonly "~arcadekit/Each": Sc
}
type Parts = Readonly<Record<string, Part<AnyScene>>>
/**
 * A slot is filled in exactly one way. A scene: this node's handlers spawn into it and free from it. `Node.each`
 * or `Session.slot`: `select` says what it holds, from this node's state.
 */
type Slots = Readonly<Record<string, AnyScene | Each<AnyScene> | SessionSlot<AnyScene, Mode, unknown>>>
type SceneIn<E> = E extends Part<infer Sc> ? Sc : E extends Each<infer Sc> ? Sc
  : E extends SessionSlot<infer Sc, Mode, unknown> ? Sc : E
type SelectKeys<L> = {
  [K in keyof L]: L[K] extends Each<AnyScene> | SessionSlot<AnyScene, Mode, unknown> ? K : never
}[keyof L]

type Members<S extends Shape, P, L> =
  | Member<S["name"], S["base"]["spatial"]>
  | MembersOf<SceneIn<P[keyof P]>>
  | MembersOf<SceneIn<Exclude<L[keyof L], SessionSlot<unknown, Mode, unknown>>>>

type NeedsOf<N extends readonly AnyKind[]> = N[number] extends infer K ? K extends AnyKind ? Above<K["name"]> : never : never
type ServicesOf<V extends readonly Context.Key<any, any>[]> = IdentityOf<V[number]>
type IdentityOf<K> = K extends Context.Key<infer I, any> ? I : never
type BelowRequires<E> = E extends SessionSlot<AnyScene, Mode, infer R> ? R : RequiresOf<SceneIn<E>>

/** What a scene still asks for: nodes above it, and services from a Layer. A node never provides itself to itself. */
type Requires<S extends Shape, P, L, N extends readonly AnyKind[], V extends readonly Context.Key<any, any>[]> =
  | S["base"]["Needs"]
  | NeedsOf<N>
  | ServicesOf<V>
  | Exclude<BelowRequires<P[keyof P]> | BelowRequires<L[keyof L]>, Above<S["name"]> | S["base"]["Gives"]>

/** Refuses a scene that still needs a node above it. */
type Closed<Sc> = [Extract<RequiresOf<Sc>, Above<string>>] extends [never] ? unknown
  : { readonly "This scene needs a node above it": Extract<RequiresOf<Sc>, Above<string>>["~arcadekit/Above"] }
type Rooted<Sc> = ShapeOf<Sc>["mortal"] extends false ? unknown
  : { readonly "The root of a session cannot be `mortal`": ShapeOf<Sc>["name"] }

type Placement<S extends Shape> =
  & (keyof S["props"] extends never ? {} : { readonly props: S["props"] })
  & S["base"]["Place"]
  & {
    /** The member of the match who plays this node and what is below it. */
    readonly owner?: Player.Id
  }

export interface Timer {
  /** Run the handler of this name after so many ticks. Starting it again replaces the earlier start. */
  readonly start: (ticks: number) => void
  readonly stop: () => void
  /** Ticks left, or `null` while it is not running. */
  readonly left: number | null
}

export interface Random {
  readonly next: () => number
  readonly between: (min: number, max: number) => number
  readonly int: (min: number, max: number) => number
  readonly pick: <T>(items: readonly T[]) => T | undefined
}

/** A slot handlers fill. Only the node that declares it can spawn into it or free from it. */
export interface Slot<Sc extends AnyScene> {
  /** In the order they were spawned. Nodes spawned in this handler are not in it yet. */
  readonly all: readonly Handle<ShapeOf<Sc>>[]
  readonly first: Handle<ShapeOf<Sc>> | undefined
  /** The node exists from the next round of this tick. Its reference is valid at once. */
  readonly spawn: (...options: Optionally<Placement<ShapeOf<Sc>>>) => Ref<ShapeOf<Sc>["name"]>
  /** The node and everything below it are gone from the next round. Freeing twice is freeing once. */
  readonly free: (ref: Ref<ShapeOf<Sc>["name"]>) => void
  readonly clear: () => void
}

/** A slot `select` fills. A handler reads it and changes it only by changing the state it follows. */
export interface Kept<Sc extends AnyScene> {
  /** In the order `select` listed them. */
  readonly all: readonly Handle<ShapeOf<Sc>>[]
  readonly first: Handle<ShapeOf<Sc>> | undefined
  readonly at: (key: string) => Handle<ShapeOf<Sc>> | undefined
}

type SlotIn<E> = E extends SessionSlot<infer Sc extends AnyScene, Mode, unknown> ? OpenSlot<Sc>
  : E extends Each<infer Sc extends AnyScene> ? Kept<Sc>
  : E extends AnyScene ? Slot<E> : never

/** One child `select` wants. In a list, a child without a key is known by its position. */
export type Chosen<S extends Shape> = Placement<S> & { readonly key?: string }
type Choice<S extends Shape> = Chosen<S> | readonly Chosen<S>[] | false | null | undefined
type Selected<E> = E extends SessionSlot<infer Sc extends AnyScene, infer M extends Mode, unknown>
  ? Opened<ShapeOf<Sc>, M> | false | null | undefined
  : Choice<ShapeOf<SceneIn<E>>>
/** Every selected slot is answered, and a slot that handlers fill cannot be. */
type Selection<L> =
  & { readonly [K in SelectKeys<L>]: Selected<L[K]> }
  & { readonly [K in Exclude<keyof L, SelectKeys<L>>]?: never }

/** What `select` and `invariant` are given: what the node owns, and for a simulation the members of the match. */
type Owned<S extends Shape, St> = { readonly props: S["props"]; readonly state: St }
  & (S["tier"] extends "simulation" ? { readonly roster: readonly Player.Id[] } : {})

interface Listed<C extends Shape> {
  readonly all: readonly Seen<C>[]
  readonly first: Seen<C> | undefined
}
/** What `share` is given: everything the node itself owns, and what its own children share. Nothing above it. */
type Sharing<S extends Shape, St, P, L> = {
  readonly state: St
  readonly props: S["props"]
  readonly parts: { readonly [K in keyof P]: Seen<ShapeOf<SceneIn<P[K]>>> }
  readonly slots: {
    readonly [K in keyof L as L[K] extends SessionSlot<unknown, Mode, unknown> ? never : K]: Listed<ShapeOf<SceneIn<L[K]>>>
  }
} & S["base"]["Seen"]

/** What a handler is given. Assignments and calls are recorded, and a tick that fails discards all of them. */
export type Self<
  S extends Shape, St, P, L, N extends readonly AnyKind[], V extends readonly Context.Key<any, any>[], T extends string
> = {
  readonly ref: Ref<S["name"]>
  readonly owner: Player.Id | null
  readonly props: S["props"]
  /**
   * This node's own state. A write is visible to this node at once. Others never see it: they read `shared`, as
   * of the start of the round.
   */
  readonly state: Draft<St>
  readonly tick: number
  readonly dt: number
  readonly random: Random
  /** What the axes and buttons of `input` read for this node's owner, after capture. */
  readonly input: Input.Values<S["input"]>
  readonly parts: { readonly [K in keyof P]: Handle<ShapeOf<SceneIn<P[K]>>> }
  readonly slots: { readonly [K in keyof L]: SlotIn<L[K]> }
  readonly timers: { readonly [K in T]: Timer }
  /** The node a reference names, or `undefined` once it is gone. */
  readonly get: <K extends Reach<S>>(kind: Kind<K>, ref: Ref<K["name"]> | null | undefined) => Met<S, K> | undefined
  /** Every node of a kind in the same tree, oldest first: the same order on every machine. */
  readonly all: <K extends Reach<S>>(kind: Kind<K>) => readonly Met<S, K>[]
  /** The nearest node of a kind above this one. Only for kinds in `needs`, so it is always there. */
  readonly above: <K extends N[number]>(kind: K) => Handle<ShapeOf<K>>
  /** Tell the parent. It hears it in the next round if its scene handles it, and nobody else does. */
  readonly emit: (message: Said<S["emits"]>) => void
} & S["base"]["Self"]
  & (S["mortal"] extends true ? { readonly free: () => void } : {})
  & (S["tier"] extends "local" ? {
    /** Start an Effect that ends with this node. A message it returns arrives like any other. */
    readonly run: (effect: Effect.Effect<Said<S["accepts"]> | void, never, ServicesOf<V> | Scope.Scope>) => void
    /** The members seated at this machine. */
    readonly seats: readonly Seat[]
  } : {})

export interface Seat {
  readonly seat: Player.Seat
  readonly player: Player.Id
}

export interface Contact {
  /** The row of each side, when that side is a swarm. */
  readonly mine: RowId | null
  readonly theirs: RowId | null
}

/** A simulation holds simulation nodes. A local node holds local ones, and a simulation only through `Session.slot`. */
type SameTier<S extends Shape, E> = {
  readonly [K in keyof E]: E[K] extends SessionSlot<unknown, Mode, unknown>
    ? S["tier"] extends "local" ? unknown : { readonly "A simulation cannot hold a session": K }
    : ShapeOf<SceneIn<E[K]>>["tier"] extends S["tier"] ? unknown
    : { readonly "This child belongs to the other tier": K }
}
type ChildShapes<P, L> = ShapeOf<SceneIn<P[keyof P]>> | ShapeOf<SceneIn<L[keyof L]>>
type Named<C, Name> = Extract<C, Shape & { readonly name: Name }>
type Tagged<M, Tag> = Said<Extract<M, { readonly tag: Tag }>>
type Speaking<C extends Shape> = C extends Shape ? [C["emits"]] extends [never] ? never : C : never

export type SceneOptions<
  S extends Shape, St extends Fields, P extends Parts, L extends Slots, N extends readonly AnyKind[],
  M extends readonly AnyKind[], V extends readonly Context.Key<any, any>[], T extends string,
  Me = Self<S, Data<St>, P, L, N, V, T>
> = {
  /** What the node keeps, as fields with schemas. Only its own handlers write it, and nobody else reads it. */
  readonly state?: St
  /** The first state: required when there is any. A failure of the schema here fails the tick that made the node. */
  readonly init?: (node: { readonly props: S["props"]; readonly random: Random; readonly tick: number }) => Data<St>
  /** Children made with this node: `Node.part(scene, placement)`. They live exactly as long as it does. */
  readonly parts?: P & SameTier<S, P>
  /**
   * Children that come and go, by name. A scene is a slot this node's handlers spawn into. `Node.each(scene)` is a
   * slot `select` fills from state, and `Session.slot(scene)` is one that holds a running simulation.
   */
  readonly slots?: L & SameTier<S, L>
  /**
   * Who is in each `Node.each` and `Session.slot` slot, as one pure function of what this node owns: required when
   * there is such a slot. Asked again only after a round in which this node's state or props changed, or when the
   * roster did. Children are matched by key: a new key makes a node, a missing key frees one, and a kept key keeps its
   * node and takes the props given now.
   */
  readonly select?: (node: Owned<S, Data<St>>) => Selection<L>
  /** Kinds that must be above this node. `self.above` finds them, to read what they share or to ask them something. */
  readonly needs?: N
  /** Services its Effects use. Only a local scene has them. */
  readonly services?: S["tier"] extends "local" ? V : never
  /** Named timers. A name is all a checkpoint keeps of the handler. */
  readonly timers?: { readonly [K in T]: (self: Me) => void }
  /** Once, in the round after this node and its parts were made. Never when a checkpoint is restored. */
  readonly ready?: (self: Me) => void
  /** Once per tick, from the tick after the node was made. */
  readonly step?: (self: Me) => void
  /** The press of a button, or the data of a choice, by this node's owner, or by any member when it has none. */
  readonly press?:
    & { readonly [K in Input.Buttons<S["input"]>]?: (self: Me, by: Player.Id) => void }
    & { readonly [K in Input.Choices<S["input"]>]?: (self: Me, data: Input.DataOf<S["input"][K]>, by: Player.Id) => void }
  /**
   * What direct children announce, by kind and message. `from` is the child as this round began, as any other
   * node is read. A child that freed itself in the round it spoke is given as it stood when it was removed. The root of a session is heard here by the node
   * that holds its slot, once the tick is confirmed.
   */
  readonly hears?: {
    readonly [Name in Speaking<ChildShapes<P, L>>["name"]]?: {
      readonly [Tag in Named<ChildShapes<P, L>, Name>["emits"]["tag"]]?: (
        self: Me, message: Tagged<Named<ChildShapes<P, L>, Name>["emits"], Tag>,
        from: Met<S, Named<ChildShapes<P, L>, Name>>
      ) => void
    }
  }
  /** Asked of every commit in which the node changed. A sentence fails the tick with it. */
  readonly invariant?: (node: Owned<S, Data<St>>) => string | null
}
  // `init` and `select` are declared above and only required here. Inside a condition on a type that is still
  // being inferred they would lose their contextual type, and `init: () => ({ boost: "ready" })` would read as string.
  & (keyof Data<St> extends never ? {} : { readonly init: unknown })
  & ([SelectKeys<L>] extends [never] ? {} : { readonly select: unknown })
  & (keyof S["shared"] extends never ? {} : {
    /**
     * What the kind promised to share, from what this node owns and what its own children share. Pure. Computed
     * the first time a round asks, and kept for that round.
     */
    readonly share: (node: Sharing<S, Data<St>, P, L>) => S["shared"]
  })
  & ([S["accepts"]] extends [never] ? {} : {
    readonly on: { readonly [Tag in S["accepts"]["tag"]]: (self: Me, message: Tagged<S["accepts"], Tag>) => void }
  })
  & (S["base"]["solid"] extends true ? {
    /** The kinds this node wants contacts with. The solver reports a pair when either side lists the other. */
    readonly meets?: M
    readonly touch?: {
      readonly [Name in ShapeOf<M[number]>["name"]]?: (
        self: Me, other: Handle<Named<ShapeOf<M[number]>, Name>>, contact: Contact
      ) => void
    }
    /**
     * The end of a touch, also because the other node was freed, which is why it comes as a reference. A touch that
     * ends by a free is reported in the next round of the same tick.
     */
    readonly leave?: { readonly [Name in ShapeOf<M[number]>["name"]]?: (self: Me, other: Ref<Name>) => void }
  } : {})
  & SetupOf<S>

// ---------------------------------------------------------------------------------------------------------------------
// Sessions: the border between the nodes of this machine and a simulation
// ---------------------------------------------------------------------------------------------------------------------

export type Mode = "local" | "online" | "replica"

/** A commit read from outside, by kind. A test, a policy, a tool and a look all read this way. */
export interface Reads {
  readonly tick: number
  readonly all: <K extends Shape>(kind: Kind<K>) => readonly Seen<K>[]
  readonly get: <K extends Shape>(kind: Kind<K>, ref: Ref<K["name"]> | null | undefined) => Seen<K> | undefined
}

export interface Opening<out M extends Mode> {
  readonly "~arcadekit/Mode": M
}
export interface Link {
  readonly status: "joining" | "playing" | "rejected" | "closed"
  readonly reason: string | null
}
/** A session as the local node that holds it sees it. There is no `send`: only input goes down. */
export interface Running<Sc extends AnyScene> {
  readonly link: Link
  /** The root of the simulation, as the session has confirmed it. */
  readonly root: Seen<ShapeOf<Sc>>
  /** The newest confirmed commit. Rules of local nodes read this one, never a prediction. */
  readonly confirmed: Reads
  /** The newest confirmed commit, as text. */
  readonly checkpoint: () => string
}
export interface OpenSlot<Sc extends AnyScene> {
  readonly session: Running<Sc> | undefined
}
/**
 * What `select` answers for a session slot: the props of the root, how to open it, and whether its clock runs.
 * Props and opening are read when the session opens. `frozen` is followed for as long as it runs.
 */
export type Opened<S extends Shape, M extends Mode> = Omit<Placement<S>, "owner"> & {
  readonly session: Opening<M>
  /** A new key closes the session and opens another. */
  readonly key?: string
  /** Stop the clock of a local session, or ask the room of an online one. */
  readonly frozen?: boolean
}

/** A slot of a local scene that holds one running simulation. */
export interface SessionSlot<out Sc, out M extends Mode, out R> {
  readonly simulation: Sc
  readonly mode: M
  readonly "~arcadekit/SlotRequires"?: (_: never) => R
}

export declare namespace Session {
  /** The service of today, unchanged: it turns a room into a connection. */
  type Transport = Current.Transport
  function slot<Sc extends AnyScene, const M extends readonly Mode[]>(
    scene: Sc & Closed<Sc> & Rooted<Sc>,
    options: {
      /** `"online"` and `"replica"` add `Session.Transport` to what the program has to provide. */
      readonly modes: M
    }
  ): SessionSlot<Sc, M[number], RequiresOf<Sc> | (M[number] extends "local" ? never : Transport)>
  function local(options?: { readonly seats?: number; readonly seed?: number; readonly resume?: string }): Opening<"local">
  function online(options: { readonly room: string; readonly seats?: number }): Opening<"online">
  /** Watch a room without simulating it. Looks and cues find the kinds the replica shows. */
  function replica<S extends Shape>(shown: Replica<S>, options: { readonly room: string }): Opening<"replica">
}

/** What a server sends to clients that only watch: chosen kinds, each as what other nodes may read of it. */
export interface Replica<out S> {
  readonly "~arcadekit/Replica": S
}
export interface Shown<out Name extends string> {
  readonly name: Name
}
export declare namespace Replica {
  /**
   * Send this kind as others may read it: its props, what it shares and the signals it emits, each by the schema the
   * kind declares. Poses and rows are sent packed.
   */
  function show<S extends Shape>(
    kind: Kind<S>,
    options?: { readonly visible?: (node: Seen<S>, viewer: Player.Id | null, reads: Reads) => boolean }
  ): Shown<S["name"]>
  function define<Sc extends AnyScene, const Ks extends readonly Shown<string>[]>(
    scene: Sc & Closed<Sc>, options: { readonly version: number; readonly nodes: Ks }
  ): Replica<ShapeOf<Sc>>
}
// ---------------------------------------------------------------------------------------------------------------------
// Looks and stages: what a tree looks like, or sounds like
// ---------------------------------------------------------------------------------------------------------------------

/** How one kind appears in one renderer. It knows the kind, never the scene, so it draws every scene of that kind. */
export interface Look<out Name extends string, out N> {
  readonly name: Name
  readonly "~arcadekit/Node": N
}

/** A one-shot answer to something a node announced: a bang, a burst of sparks. */
export interface Cue<out Name extends string, out N> {
  readonly name: Name
  readonly "~arcadekit/Cue": N
}

/** What a look may read besides its own node. */
export interface Frame extends Reads {
  /** `all` and `get` read what this machine predicts, as the picture does. This reads what is confirmed. */
  readonly confirmed: Reads
  /** Seconds of display time, for motion no rule depends on. */
  readonly time: number
  readonly seats: readonly Seat[]
}

type MemberNames<Sc> = MembersOf<Sc> extends infer M ? M extends Member<infer Name, boolean> ? Name : never : never
type LooksMissing<Sc, Ls extends readonly { readonly name: string }[]> = Exclude<
  Extract<MembersOf<Sc>, Member<string, true>>["name"], Ls[number]["name"]
>
type Complete<Sc, Ls extends readonly { readonly name: string }[]> = [LooksMissing<Sc, Ls>] extends [never] ? unknown
  : { readonly "These kinds have no look": LooksMissing<Sc, Ls> }

export interface Stage<out S, out R> {
  readonly "~arcadekit/Stage": S
  readonly "~arcadekit/Requires"?: (_: never) => R
}

/** `Whole` renderers refuse a stage that leaves a spatial kind without a look. */
export interface Vocabulary<H, N, C, Whole extends boolean, R = never> {
  /**
   * Draw one node in its own coordinates. The stage puts the result under the interpolated transform of the node and
   * draws the looks of its children after it, parts first, then slots.
   */
  readonly look: <S extends Shape>(
    kind: Kind<S>, draw: (h: H, node: Seen<S>, frame: Frame) => Renderer.Content<N>,
    options?: { /** Higher is drawn later, whatever the tree says. Defaults to 0. */ readonly layer?: number }
  ) => Look<S["name"], N>
  /** Say that a kind has no appearance in this renderer, so that a stage is complete without it. */
  readonly unseen: <S extends Shape>(kind: Kind<S>) => Look<S["name"], never>
  /**
   * Play something once when a node of the kind emits the signal, at the place the node had. `"confirmed"` plays
   * it once, when the tick can no longer be rolled back. `"predicted"`, the default, plays it at once and cuts it
   * off if a rollback takes the signal back.
   */
  readonly cue: <S extends Shape, E extends S["emits"]>(
    kind: Kind<S>, signal: E, play: (h: H, signal: E["Type"], node: Seen<S>, frame: Frame) => Renderer.Content<N>,
    options?: { readonly when?: "predicted" | "confirmed" }
  ) => Cue<S["name"], N>
  readonly stage: <Sc extends AnyScene, const Ls extends readonly Look<string, N>[]>(
    scene: Sc,
    options: {
      readonly looks: Ls & (Whole extends true ? Complete<Sc, Ls> : unknown)
      readonly cues?: readonly Cue<MemberNames<Sc>, N>[]
      /** Where the picture is taken from, or where the ears are. */
      readonly camera?: (frame: Frame, size: Renderer.Size) => C
    } & (Whole extends true ? { readonly size: Renderer.PanelSize } : {})
  ) => Stage<ShapeOf<Sc>, R>
}

export declare const Canvas: Vocabulary<Canvas2D.Draw, Canvas2D.Node, Camera2D.Camera, true>

export interface Voice {
  readonly clip: Audio.Clip
  readonly gain?: number
  readonly rate?: number
}
export interface SoundDraw {
  /** A sound that lasts as long as the look returns it. Gain and rate glide between frames. */
  readonly loop: (key: string, voice: Voice) => SoundNode
  /** A sound played once, from start to end. For cues. */
  readonly shot: (key: string, voice: Voice) => SoundNode
}
export interface SoundNode {
  readonly _tag: "Loop" | "Shot"
  readonly key: string
  readonly voice: Voice
}
/** The same tree for the ears. It is a renderer whose nodes are voices, placed where the node is. Most kinds are silent. */
export declare const Sound: Vocabulary<SoundDraw, SoundNode, Vector2, false, Audio.Mixer | Asset.Store>

export interface Screen<out S, out R> {
  readonly "~arcadekit/Screen": S
  readonly "~arcadekit/Requires"?: (_: never) => R
}
type ViewOf<E> = SceneIn<E> extends infer Sc ? E extends SessionSlot<unknown, Mode, unknown>
    ? {
      /** Put stages of the session here: a canvas, its sound, a second camera. */
      readonly show: <R>(...stages: readonly Stage<ShapeOf<Sc>, R>[]) => View.Child<never, R>
      /** The session as this machine predicts it, for a HUD. `undefined` until it is open. */
      readonly frame: Frame | undefined
    }
  : <R>(screen: Screen<ShapeOf<Sc>, R>) => View.Child<never, R>
  : never

/** What an HTML view is given: elements, its own node, and its children by name. */
export type HtmlHelper<S extends Shape, P, L> =
  & View.WithTags<Said<S["accepts"]> | Input.Pressable, S["props"], Html.Elements>
  & {
    readonly seats: readonly Seat[]
    readonly parts: { readonly [K in keyof P]: ViewOf<P[K]> }
    /** One element for every node in the slot, and nothing for an empty one. */
    readonly slots: { readonly [K in keyof L]: ViewOf<L[K]> }
  }

export declare namespace Page {
  /** Menus and HUD. Only local kinds have one. */
  function view<
    S extends Shape & { readonly tier: "local" }, St, P, L, M, R,
    A extends View.Content<Said<S["accepts"]> | Input.Pressable, any>
  >(
    scene: Scene<S, St, P, L, M, R>,
    /** A page is part of its scene, so it reads the node's own state. */
    view: (h: HtmlHelper<S, P, L>, node: Seen<S> & { readonly state: St }) => A
  ): Screen<S, R | View.Requirements<A>>
  function run<S extends Shape, R>(
    screen: Screen<S, R> & Closed<Screen<S, R>>, element: Element, options: { readonly input: readonly Input.Group[] }
  ): Effect.Effect<void, unknown, R | Scope.Scope>
}

// ---------------------------------------------------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------------------------------------------------

export interface TickFailed {
  readonly _tag: "TickFailed"
  readonly ref: string
  readonly handler: string
  readonly cause: unknown
}

type InputOf<G extends Input.Group> = Partial<Input.Values<G>>

type Spawns = Readonly<Record<string, readonly unknown[]>>

export interface StoryOf<S extends Shape, L extends Spawns = {}> extends Reads {
  readonly root: Seen<S>
  /** Run ticks, holding the same input in each. */
  readonly run: (ticks?: number) => Effect.Effect<void, TickFailed>
  /** Run until something holds, and fail when it has not after `within` ticks. */
  readonly until: (holds: () => boolean, options: { readonly within: number }) => Effect.Effect<void, TickFailed>
  readonly hold: <G extends Input.Group>(player: Player.Id, group: G, values: InputOf<G>) => void
  readonly press: (player: Player.Id, action: Input.Pressable) => void
  /** Change who is in the match, from the next tick. */
  readonly join: (player: Player.Id) => void
  readonly leave: (player: Player.Id) => void
  /** A node's private state, for the test of its own scene. */
  readonly state: <Sc extends AnyScene>(scene: Sc, ref: Ref<ShapeOf<Sc>["name"]> | null | undefined) => StateOf<Sc> | undefined
  /** Put a node into a slot of the root, as the root itself would, at the start of the next tick. */
  readonly spawn: <K extends keyof L>(slot: K, ...options: L[K]) => Ref<string>
  /** Hand a message to one node at the start of the next tick. */
  readonly tell: <K extends Shape>(kind: Kind<K>, ref: Ref<K["name"]>, message: Said<K["accepts"]>) => void
  /** What the root has announced since the story began. */
  readonly emitted: <E extends S["emits"]>(message: E) => readonly E["Type"][]
  /** What any node of a kind has announced since the story began, with who said it. */
  readonly heard: <K extends Shape, E extends K["emits"]>(kind: Kind<K>, message: E) => readonly {
    readonly tick: number; readonly from: Ref<K["name"]>; readonly signal: E["Type"]
  }[]
  readonly checkpoint: () => string
  readonly restore: (checkpoint: string) => Effect.Effect<void, InvalidCheckpoint>
}
type SpawnsOf<Sc> = {
  readonly [K in keyof SlotsOf<Sc>]: SlotsOf<Sc>[K] extends AnyScene ? Optionally<Placement<ShapeOf<SlotsOf<Sc>[K]>>> : never
}

export interface InvalidCheckpoint {
  readonly _tag: "InvalidCheckpoint"
  readonly reason: string
}

export interface Stub<out Name extends string> {
  readonly "~arcadekit/Stub": Name
}

export declare namespace Story {
  function simulate<Sc extends AnyScene>(
    scene: Sc & Closed<Sc>,
    options: Omit<Placement<ShapeOf<Sc>>, "owner"> & { readonly seed?: number; readonly roster?: readonly Player.Id[] }
  ): Effect.Effect<StoryOf<ShapeOf<Sc>, SpawnsOf<Sc>>, TickFailed, Exclude<RequiresOf<Sc>, Above<string>> | Scope.Scope>
  /** Run one scene alone. Every node it needs above it is given as a stub that shares a fixed value and records mail. */
  function alone<Sc extends AnyScene, const St extends readonly Stub<string>[] = readonly []>(
    scene: Sc & (Exclude<Extract<RequiresOf<Sc>, Above<string>>, Above<"World2D"> | StubsGive<St>> extends never ? unknown
      : { readonly "This need has no stub": Exclude<RequiresOf<Sc>, Above<"World2D"> | StubsGive<St>> }),
    options: Placement<ShapeOf<Sc>> & { readonly stubs?: St; readonly seed?: number; readonly physics?: Physics2D.Options }
  ): Effect.Effect<StoryOf<ShapeOf<Sc>>, TickFailed, Physics2D.Engine | Scope.Scope>
  function stub<S extends Shape>(kind: Kind<S>, shared: S["shared"]): Stub<S["name"]>
}
type StubsGive<St extends readonly Stub<string>[]> = St[number] extends infer K
  ? K extends Stub<infer Name> ? Above<Name> : never : never

// ---------------------------------------------------------------------------------------------------------------------
// From `@arcadekit/rapier/2d`, unchanged. It is not built in this checkout, so its one line is repeated here.
// ---------------------------------------------------------------------------------------------------------------------

export declare const Rapier2D: { readonly layer: Layer.Layer<Physics2D.Engine> }
