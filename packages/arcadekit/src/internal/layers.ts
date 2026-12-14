import type * as Scope from "effect/Scope"
import type * as Scene from "../Scene.js"
import { inbox } from "./runtime.js"

// State is opaque while handling a heterogeneous stack. Only its declaring scene
// reads it, and instance identity stays attached to every frame and input queue.
interface State {
  readonly tick: number
  readonly props: unknown
  readonly model: unknown
  readonly randomState: number
}

export interface Frame {
  readonly state: State
  readonly events: readonly { readonly _tag: string }[]
  readonly receipts: readonly unknown[]
}

export interface Slot<S extends Scene.Any> {
  readonly id: number
  readonly scene: S
  readonly scope: Scope.Closeable
  readonly input: ReturnType<typeof inbox<unknown, unknown>>
  state: State
}

export function create<S extends Scene.Any>(
  scene: S, props: unknown, scope: Scope.Closeable, id: number, limit: number,
  options: { readonly seed?: number; readonly prepared?: unknown }
): Slot<S> {
  const initial = scene.initial as unknown as (props: unknown, args: typeof options) => State
  return { id, scene, scope, input: inbox(limit), state: initial(props, options) }
}

export function simulate<S extends Scene.Any>(slot: Slot<S>, input: unknown): Frame {
  const step = slot.scene.step as unknown as (previous: State, batch: { actions: unknown[]; input: unknown }) => Frame
  return step(slot.state, { actions: slot.input.actions, input })
}

interface Member<S extends Scene.Any> {
  readonly slot: Slot<S>
  readonly status: Scene.Status
}

export interface Layer<S extends Scene.Any> {
  readonly members: readonly Member<S>[]
  readonly below: Scene.Below
}

export type Stack<S extends Scene.Any> = readonly Layer<S>[]

export function layer<S extends Scene.Any>(slot: Slot<S>, below: Scene.Below = "pause"): Layer<S> {
  return { members: [{ slot, status: "active" }], below }
}

/** A covering layer changes effective visibility and activity without overwriting local state. */
export function members<S extends Scene.Any>(stack: Stack<S>): Member<S>[] {
  const result: Member<S>[][] = []
  let cover: Scene.Below = "continue"
  for (let i = stack.length - 1; i >= 0; i--) {
    const group = stack[i]!
    result.push(group.members.map(({ slot, status }) => ({
      slot,
      status: cover === "sleep" ? "sleeping" : cover === "pause" && status === "active" ? "paused" : status
    })))
    if (group.below === "sleep" || cover === "continue") cover = group.below
  }
  return result.reverse().flat()
}

export function foreground<S extends Scene.Any>(stack: Stack<S>) {
  return stack.at(-1)!.members[0]!.slot
}

/** Pure stack edit. Retained slots keep advancing while the candidate is loading. */
export function plan<S extends Scene.Any>(stack: Stack<S>, request: Scene.Transition<S>): Stack<S> | {
  readonly scene: S
  readonly props: unknown
  readonly install: (slot: Slot<S>) => Stack<S>
} {
  const lower = stack.slice(0, -1)
  const top = stack.at(-1)!
  if (request._tag === "Pop") {
    if (!lower.length) throw new RangeError("Cannot pop the last scene")
    return lower
  }
  const scene = request.scene as S
  const owner = stack.find(group => group.members.some(m => m.slot.scene === scene))
  switch (request._tag) {
    case "Push":
    case "Replace":
    case "Parallel": {
      if (owner && !(request._tag === "Replace" && owner === top)) {
        throw new Error(`Scene ${scene.spec.name} is already running`)
      }
      return {
        scene, props: request.props,
        install(slot) {
          if (request._tag === "Push") return [...stack, layer(slot, request.below)]
          if (request._tag === "Replace") return [...lower, layer(slot, top.below)]
          return [...lower, { ...top, members: [...top.members, { slot, status: "active" }] }]
        }
      }
    }
    case "Stop": {
      if (!owner) throw new Error(`No instance of ${scene.spec.name}`)
      if (owner.members[0]!.slot.scene === scene) {
        if (stack.length === 1) throw new RangeError("Use match.stop to close the last scene")
        return stack.filter(group => group !== owner)
      }
      return stack.map(group => group !== owner ? group : {
        ...group, members: group.members.filter(m => m.slot.scene !== scene)
      })
    }
    case "Pause":
    case "Sleep":
    case "Resume": {
      if (!owner) throw new Error(`No instance of ${scene.spec.name}`)
      const status = request._tag === "Pause" ? "paused" : request._tag === "Sleep" ? "sleeping" : "active"
      return stack.map(group => group !== owner ? group : {
        ...group, members: group.members.map(m => m.slot.scene === scene ? { ...m, status } : m)
      })
    }
    default: throw new TypeError("Unknown scene transition")
  }
}
