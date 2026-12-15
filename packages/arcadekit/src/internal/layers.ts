import type * as Scope from "effect/Scope"
import type { Definition, Instance } from "../Composition.js"
import type * as Scene from "../Scene.js"
import type { inbox } from "./runtime.js"
import { measured, type Probe } from "./trace.js"

// State is opaque while handling a heterogeneous stack. Only its declaring scene
// reads it, and instance identity stays attached to every frame and input queue.
export interface State {
  readonly tick: number
}

export interface Frame {
  readonly state: State
  readonly input: Readonly<Record<string, number | boolean>>
  readonly events: readonly { readonly _tag: string }[]
  readonly receipts: readonly unknown[]
  readonly scheduled: readonly { readonly key: string; readonly receipt: unknown }[]
}

export interface Participant<S extends Scene.Any> {
  readonly id: number
  readonly scene: S
  state: State
}

export interface Slot<S extends Scene.Any> extends Participant<S> {
  readonly scope: Scope.Closeable
  readonly input: ReturnType<typeof inbox<unknown, unknown>>
}

export function initialize<S extends Scene.Any>(
  scene: S, props: unknown, id: number,
  options: { readonly seed?: number; readonly prepared?: unknown }
): Participant<S> {
  const initial = scene.initial as unknown as (props: unknown, args: typeof options) => State
  return { id, scene, state: initial(props, options) }
}

export function simulate(slot: Participant<Scene.Any>, actions: readonly unknown[], input: unknown, probe?: Probe): Frame {
  const step = slot.scene.step as unknown as (previous: State, batch: { actions: readonly unknown[]; input: unknown }) => Frame
  return probe ? measured(probe, step, slot.state, { actions, input }) : step(slot.state, { actions, input })
}

interface Member<T> {
  readonly slot: T
  readonly status: Scene.Status
}

interface Layer<T> {
  readonly members: readonly Member<T>[]
  readonly below: Scene.Below
}

export type Layers<T> = readonly Layer<T>[]
export type Stack<S extends Scene.Any> = Layers<Slot<S>>

export function layer<T>(slot: T, below: Scene.Below = "pause"): Layer<T> {
  return { members: [{ slot, status: "active" }], below }
}

/** A covering layer changes effective visibility and activity without overwriting local state. */
export function members<T>(stack: Layers<T>): Member<T>[] {
  const result: Member<T>[][] = []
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

export function inspect<S extends Scene.Any>(stack: Layers<Participant<S>>) {
  const current = stack.at(-1)!.members[0]!.slot
  const scenes = members(stack).map(({ slot, status }) =>
    Object.freeze({ id: slot.id, scene: slot.scene, name: slot.scene.spec.name, state: slot.state, status }) as Instance<S>
  )
  return { current: scenes.find(s => s.id === current.id)!, scenes: Object.freeze(scenes) }
}

export function decide<S extends Scene.Any>(
  routes: Definition<S, S>["routes"], scene: S, event: { readonly _tag: string }, frame: Frame
) {
  const route = routes?.find(r => r.source === scene && r.tag === event._tag)
  return route?.decide(event as never, frame.state as never)
}

/** Pure stack edit. Retained slots keep advancing while the candidate is loading. */
export function plan<S extends Scene.Any, T extends Participant<S>>(stack: Layers<T>, request: Scene.Transition<S>): Layers<T> | {
  readonly scene: S
  readonly props: unknown
  readonly install: (slot: T) => Layers<T>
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
