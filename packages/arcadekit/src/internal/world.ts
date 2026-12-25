import type * as Context from "effect/Context"
import type * as Message from "../Message.js"
import type * as Resource from "../ecs/Resource.js"
import type { Id as Entity } from "../ecs/Id.js"
import type { Action } from "../input/actions.js"
import type { Id } from "../Player.js"

/** Measures one system of one tick. A world has one only while something asks for it. */
export interface Timer {
  readonly now: () => number
  readonly system: (name: string, phase: string, start: number, end: number) => void
}

/** Draws from the node's own generator. `for` gives a stream of its own to a key, seeded anew each tick. */
export interface Random {
  (): number
  readonly for: (key: string) => () => number
}

/** The services a value says it needs. Nothing, or a phantom that infers as `unknown`, means none. */
export type Needs<A> = A extends { readonly "~arcadekit/Services"?: (_: never) => infer R }
  ? unknown extends R ? never : R : never

export const PhysicsContacts = Symbol("arcadekit/PhysicsContacts")
/** On the system that runs a solver: who met whom in its last step, as the scene hears it and as each of the two does. */
export interface ContactSource {
  readonly contact: Message.Any
  readonly touch: Message.Any
  readonly resource: Resource.Any
  readonly read: (value: unknown) => readonly Meeting[]
}
export interface Meeting {
  readonly contact: { readonly _tag: string }
  readonly touches: readonly { readonly to: Entity; readonly message: { readonly _tag: string } }[]
}

export const PhysicsDebug = Symbol("arcadekit/PhysicsDebug")

/** The services of the program, on what a rule receives. Only the physics step reads it, to find its solver. */
export const PhysicsServices = Symbol("arcadekit/PhysicsServices")

/** Decodes a physics frame in place of its schema, because only the solver can check the bytes it wrote. */
export const PhysicsLoad = Symbol("arcadekit/PhysicsLoad")
export type Load = (data: unknown, services: Context.Context<never>) => unknown

/** Snapshot counters and lazy line vertices for the inspector's collision overlay. */
export interface Geometry {
  readonly dimension: 2 | 3
  readonly bodies: number
  readonly contacts: number
  readonly bytes: number
  readonly lines: () => Float32Array
}

/** One thing a player did on a tick: a press, or a choice with its data. */
export interface Press {
  readonly player: Id
  readonly action: string
  /** Whether nobody before this player pressed the same button. What belongs to anyone hears only that one. */
  readonly first: boolean
  readonly data?: unknown
}

/** What a scene gives its world for one tick. The core knows a world only by this interface. */
export interface Frame {
  readonly timer?: Timer | undefined
  /** What the program that opened this simulation was given. */
  readonly services: Context.Context<never>
  readonly tick: number
  readonly dt: number
  readonly random: Random
  /** The strongest value any member gave each action, by action id. */
  readonly input: Readonly<Record<string, number>>
  /** One entry per roster slot, with that member's routed action values. */
  readonly seats: readonly {
    readonly slot: number
    readonly player: Id
    readonly input: Readonly<Record<string, number>>
  }[]
  /** In the order the scene itself hears them. */
  readonly presses: readonly Press[]
  /** Whether the scene handles this very message. The contacts of two solvers have one tag. */
  readonly accepts: (type: Message.Any) => boolean
  /** Hand the scene a message, which it handles or passes on. */
  readonly tell: (message: { readonly _tag: string }) => void
}

export interface Transaction<V, W> {
  readonly reader: V
  readonly writer: W
  /** Run every rule of a tick. `handlers` is what the scene does first, and `step` what it does last. */
  readonly execute: (frame: Frame, handlers: () => void, step: () => void) => void
  /** Let entities and parts come and go, and deliver what was said. */
  readonly settle: (frame: Frame) => void
  readonly finish: () => V
  readonly revoke: () => void
}

/** What a world needs of the scene around it. */
export interface Wants {
  /** The actions its rules hear. */
  readonly actions: readonly Action[]
  /** What its rules tell the scene, by the rule that says it. */
  readonly tells: readonly { readonly rule: string; readonly message: Message.Any }[]
  /** What its rules send and no rule of it accepts, by the rule that sends it. */
  readonly unheard: readonly { readonly rule: string; readonly message: Message.Any }[]
  /** Who has a body or listens for a touch while no system here is the solver for it, such as `"2d"`. */
  readonly solvers: readonly { readonly holder: string; readonly engine: string }[]
}

export interface Plan<V = unknown, W = unknown> {
  readonly "~arcadekit/World": {
    readonly wants: Wants
    /** Whether an engine in this world raises a message. */
    readonly produces: (type: Message.Any) => boolean
    /** Open the world a commit holds. */
    readonly begin: (previous: unknown) => Transaction<V, W>
    /** Fill a world from nothing. */
    readonly initial: (now: Pick<Frame, "tick" | "dt" | "random" | "services">, build: (writer: W) => undefined) => V
    readonly encode: (view: unknown) => unknown
    readonly decode: (data: unknown, services: Context.Context<never>) => V
    readonly metrics?: (view: unknown) => {
      readonly entities: number
      readonly slots: number
      readonly columnBytes: number
      readonly physics: readonly Geometry[]
    }
    readonly inspect?: (view: unknown, index?: number) => {
      readonly size: number
      readonly entity: { readonly index: number; readonly generation: number } | undefined
      readonly previous: number | undefined
      readonly next: number | undefined
      readonly components: Readonly<Record<string, unknown>>
      readonly relations: Readonly<Record<string, unknown>>
      readonly resources: Readonly<Record<string, unknown>>
      readonly plan: readonly {
        readonly name: string
        readonly phase: string
        readonly every: number
        readonly reads: readonly string[]
        readonly writes: readonly string[]
        readonly changes: readonly string[]
      }[]
    }
  }
}
