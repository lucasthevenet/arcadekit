import type * as Context from "effect/Context"
import type * as Message from "../Message.js"
import type * as Resource from "../ecs/Resource.js"
import type { Id } from "../Player.js"

/** Measures one system of one tick. A world has one only while something asks for it. */
export interface Timer {
  readonly now: () => number
  readonly system: (name: string, phase: string, start: number, end: number) => void
}

/** Draws from the random numbers of the game. `for` gives a stream of its own to a key, seeded anew each tick. */
export interface Random {
  (): number
  readonly for: (key: string) => () => number
}

/** The services a value says it needs. Nothing, or a phantom that infers as `unknown`, means none. */
export type Needs<A> = A extends { readonly "~arcadekit/Services"?: (_: never) => infer R }
  ? unknown extends R ? never : R : never

export const PhysicsContacts = Symbol("arcadekit/PhysicsContacts")
export interface ContactSource {
  readonly type: Message.Any
  readonly resource: Resource.Any
  readonly read: (value: unknown) => readonly { readonly _tag: string }[]
}

export const PhysicsDebug = Symbol("arcadekit/PhysicsDebug")

/** The services of the program, on what a system receives. Only the physics step reads it, to find its solver. */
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

/** What one tick of a world gets from the node that holds it. */
export interface Frame {
  readonly timer?: Timer | undefined
  /** What the program that opened this simulation was given. */
  readonly services: Context.Context<never>
  readonly tick: number
  /** The seconds that pass for the node in this tick. */
  readonly dt: number
  /** Whether its time comes to a multiple of this many ticks, or passes one. */
  readonly passes: (ticks: number) => boolean
  readonly random: Random
  /** One entry per player in slot order, with the routed number of each action part, by its id. */
  readonly seats: readonly {
    readonly slot: number
    readonly player: Id
    readonly input: Readonly<Record<string, number>>
  }[]
  readonly engine: (type: Message.Any, read: () => readonly { readonly _tag: string }[]) => void
  readonly send: (message: { readonly _tag: string }) => void
}

export interface Transaction<V, W> {
  readonly reader: V
  readonly writer: W
  /** Run every system in phase order. */
  readonly execute: (frame: Frame) => void
  readonly finish: () => V
  readonly revoke: () => void
}

interface Names {
  readonly has: (name: string) => boolean
}

/** One entity of a world, what is before and after it, and what the world holds beside its entities. */
export interface Inspection {
  readonly size: number
  readonly entity: { readonly index: number; readonly generation: number } | undefined
  readonly previous: number | undefined
  readonly next: number | undefined
  readonly components: Readonly<Record<string, unknown>>
  readonly relations: Readonly<Record<string, unknown>>
  readonly resources: Readonly<Record<string, unknown>>
  readonly systems: readonly { readonly name: string; readonly phase: string; readonly every: number }[]
}

export interface Plan<V = unknown, W = unknown> {
  readonly "~arcadekit/World": {
    /** Whether a system sends this message, or the solver of the world reports it. */
    readonly sends: (type: Message.Any) => boolean
    /** The ids of the actions the systems read. It throws when the game does not list one of them. */
    readonly actions: (listed: Names | undefined) => readonly string[]
    /** Without a previous commit the world starts from nothing. */
    readonly begin: (previous?: unknown) => Transaction<V, W>
    readonly encode: (view: unknown) => unknown
    readonly decode: (data: unknown, services: Context.Context<never>) => V
    readonly metrics?: (view: unknown) => {
      readonly entities: number
      readonly slots: number
      readonly columnBytes: number
      readonly physics: readonly Geometry[]
    }
    readonly inspect?: (view: unknown, index?: number) => Inspection
  }
}
