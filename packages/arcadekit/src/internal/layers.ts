import type * as Scope from "effect/Scope"
import type { Instance } from "../Composition.js"
import type { Reaction } from "./simulation.js"
import * as Scene from "../Scene.js"
import type { inbox } from "./runtime.js"
import { measured, type Probe } from "./trace.js"

// State is opaque while handling a heterogeneous stack. Only its declaring scene
// reads it, and instance identity stays attached to every frame and input queue.
export interface State {
  readonly tick: number
}

export interface Frame {
  readonly commands?: readonly Scene.Command[]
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
  /** Keep only the validated entry snapshot in local evidence. */
  readonly external?: State
  /** Parent snapshot selecting the installed children while a different selection loads. */
  selection?: State
  source?: Scene.Mount
  binding?: Scene.Mount
  bound?: { readonly name: string; readonly key: string }
  /** Data-only copy of the parent binding for deferred checkpoints. */
  readonly handlers?: readonly string[]
  readonly parentId?: number
  children?: Layers<Participant<S>>
}

export interface Slot<S extends Scene.Any> extends Participant<S> {
  readonly link?: {
    readonly handle: Scene.Hosted<Scene.Spec>
    readonly facts: { readonly _tag: string }[]
    ended: boolean
  }
  children?: Stack<S>
  readonly commands?: import("./commands.js").Commands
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

export function simulate(slot: Participant<Scene.Any>, actions: readonly unknown[], input: unknown, probe?: Probe, reactions?: readonly Reaction[]): Frame {
  const step = slot.scene.step as unknown as (previous: State, batch: { actions: readonly unknown[]; input: unknown }) => Frame
  const batch = { actions, input, reactions }
  return probe ? measured(probe, step, slot.state, batch) : step(slot.state, batch)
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

/** Render parents before their children. For updates, visit children first so a
 * parent can consume outputs in the same transaction. */
export function walk<T extends Participant<Scene.Any>>(stack: Layers<T>, postorder = false): Member<T>[] {
  const result: Member<T>[] = []
  function visit(layers: Layers<T>, parent: Scene.Status) {
    for (const { slot, status } of members(layers)) {
      const effective = parent === "sleeping" || (parent === "paused" && status === "active") ? parent : status
      if (!postorder) result.push({ slot, status: effective })
      if (slot.children) visit(slot.children as Layers<T>, effective)
      if (postorder) result.push({ slot, status: effective })
    }
  }
  visit(stack, "active")
  return result
}

export function bubble(slot: Participant<Scene.Any>, frame: Pick<Frame, "events"> & Partial<Pick<Frame, "state">>, pending: Map<number, Reaction[]>) {
  const bindings = slot.binding?.onEmit
  if (!bindings || slot.parentId === undefined) return
  for (const fact of frame.events) {
    const handle = Object.hasOwn(bindings, fact._tag) && bindings[fact._tag]
    if (!handle) continue
    const reactions = pending.get(slot.parentId) ?? []
    reactions.push(ctx => handle(ctx as never, fact as never, (frame.state ?? slot.state) as never))
    pending.set(slot.parentId, reactions)
  }
}

/** The sole resolver used for entry, reconciliation and checkpoint validation. */
export function children(scene: Scene.Any, state: State) {
  const active = new Map<string, Scene.Mount>()
  if (Scene.isTree(scene) && scene.bindings) {
    const unique = new Set<Scene.Mount>()
    for (const [name, binding] of Object.entries(scene.bindings(state as never))) {
      if (!binding) continue
      if (!name || unique.has(binding)) throw new TypeError("Expected a distinct named child binding")
      unique.add(binding)
      active.set(name, binding)
    }
  }
  return active
}

export function inspect<S extends Scene.Any>(stack: Layers<Participant<S>>, pending?: (id: number) => number | undefined) {
  let current = stack.at(-1)!.members[0]!.slot
  while (current.children?.length) {
    const siblings = current.children.at(-1)!.members
    if (!Scene.isTree(current.scene) || !current.scene.bindings) {
      current = siblings[0]!.slot
      continue
    }
    const focus = siblings.findLast(member => member.status === "active")
    if (!focus) break
    current = focus.slot
  }
  const scenes = walk(stack).map(({ slot, status }) =>
    Object.freeze({ id: slot.id, ...(slot.parentId !== undefined && { parentId: slot.parentId }), scene: slot.scene,
      ...(slot.bound && { childName: slot.bound.name }), ...(pending?.(slot.id) && { pending: pending(slot.id) }),
      name: slot.scene.spec.name, ...(slot.external && { hosted: true }), state: slot.state, status }) as Instance<S>
  )
  return { current: scenes.find(s => s.id === current.id)!, scenes: Object.freeze(scenes) }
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
