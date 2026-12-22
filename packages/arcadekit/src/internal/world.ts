import type * as Message from "../Message.js"
import type * as Event from "../Event.js"
import type * as Input from "../Input.js"
import type * as Scene from "../Scene.js"
import type { Timer } from "./trace.js"

export const PhysicsContacts = Symbol("arcadekit/PhysicsContacts")
export interface ContactSource {
  readonly type: Message.Any
  readonly resource: import("../ecs/Resource.js").Any
  readonly read: (value: unknown) => readonly { readonly _tag: string }[]
}

export const PhysicsDebug = Symbol("arcadekit/PhysicsDebug")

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
  readonly tick: number
  readonly dt: number
  readonly random: Scene.Random
  readonly input: Readonly<Record<string, number | boolean | import("../math/Vec2.js").Vec2>>
  readonly players: readonly (import("../Player.js").Status & { readonly input: Frame["input"] })[]
  readonly roster: import("../Roster.js").Roster
  /** Kernel scenes only: one entry per roster slot, with that member's routed action values. */
  readonly seats?: readonly {
    readonly slot: number
    readonly player: import("../Player.js").Id
    readonly input: Readonly<Record<string, number>>
  }[]
  readonly engine: (type: Message.Any, read: () => readonly { readonly _tag: string }[]) => void
  readonly send: (message: { readonly _tag: string }) => void
  readonly record: (fact: { readonly _tag: string }) => unknown
}

export interface Transaction<V, W> {
  readonly reader: V
  readonly writer: W
  readonly execute: (frame: Frame, update: () => void, gameplay: () => void) => void
  readonly finish: () => V
  readonly revoke: () => void
}

export interface Plan<V = unknown, W = unknown> {
  readonly "~arcadekit/World": {
    readonly produces: (type: Message.Any) => boolean
    readonly validate: (input: Input.Layout, events: readonly Event.Any[], messages: readonly Message.Any[]) => void
    /**
     * Check a kernel scene's declarations against what this world's systems read, and answer with the action ids the
     * systems need routed to the node. A system that names something the scene does not declare is a type error here.
     */
    readonly scene: (declared: {
      readonly actions: readonly string[]
      readonly events: readonly string[]
      readonly messages: readonly string[]
    }) => readonly string[]
    readonly begin: (previous?: unknown) => Transaction<V, W>
    readonly encode: (view: unknown) => unknown
    readonly decode: (data: unknown) => V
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
