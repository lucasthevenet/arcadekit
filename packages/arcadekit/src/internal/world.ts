import type * as Context from "effect/Context"
import type * as Message from "../Message.js"
import type * as Resource from "../ecs/Resource.js"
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

/** The core calls this interface only when the scene opts into an ECS world. */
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
  /** What members did in this tick: each press and each choice, by member and then in the order they were made. */
  readonly events: readonly { readonly player: Id; readonly action: string; readonly data?: unknown }[]
  readonly engine: (type: Message.Any, read: () => readonly { readonly _tag: string }[]) => void
  readonly send: (message: { readonly _tag: string }) => void
  readonly record: (fact: { readonly _tag: string }) => unknown
}

/** What a new world can learn from the program that opens it. */
export interface Opening {
  readonly services: Context.Context<never>
  readonly dt: number
}

export interface Transaction<V, W> {
  readonly reader: V
  readonly writer: W
  /** Run every system in phase order. The scene's handlers run before `decisions`, and its `step` after `gameplay`. */
  readonly execute: (frame: Frame, handlers: () => void, step: () => void) => void
  readonly finish: () => V
  readonly revoke: () => void
}

export interface Plan<V = unknown, W = unknown> {
  readonly "~arcadekit/World": {
    readonly produces: (type: Message.Any) => boolean
    /**
     * Check a scene's declarations against what this world's systems read, and answer with the action ids the
     * systems need routed to the node. A system that names something the scene does not declare is a type error here.
     */
    readonly scene: (declared: {
      readonly actions: readonly string[]
      readonly accepts: readonly string[]
      readonly emits: readonly string[]
    }) => readonly string[]
    /** `opening` is for a world that starts from nothing. */
    readonly begin: (previous?: unknown, opening?: Opening) => Transaction<V, W>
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
      readonly systems: readonly { readonly name: string; readonly phase: string; readonly every: number }[]
    }
  }
}

export type Read<D> = D extends { world: Plan<infer V, unknown> } ? V : undefined
export type Write<D> = D extends { world: Plan<unknown, infer W> } ? W : undefined
