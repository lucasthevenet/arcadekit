import { sameScene, type Settings } from "./settings.js"
import type * as Scope from "effect/Scope"
import type { Instance } from "../Composition.js"
import type * as Player from "../Player.js"
import type { Reaction } from "./simulation.js"
import * as Scene from "../Scene.js"
import type { inbox } from "./runtime.js"
import { measured, type Probe } from "./trace.js"

// State is opaque while handling a heterogeneous tree. Only its declaring scene
// reads it, and instance identity stays attached to every frame and input queue.
export interface State {
  readonly tick: number
}

export interface Frame {
  readonly roster?: readonly Player.Status[]
  readonly commands?: readonly Scene.Command[]
  readonly state: State
  readonly input: Readonly<Record<string, number | boolean | import("../math/Vec2.js").Vec2>>
  readonly players: readonly { readonly input: Frame["input"] }[]
  readonly events: readonly { readonly _tag: string }[]
  readonly playerEvents?: readonly (readonly { readonly _tag: string }[])[]
  readonly playerEmissions?: readonly (readonly import("./emission.js").Emission[])[]
  readonly emissions?: readonly import("./emission.js").Emission[]
  readonly receipts: readonly unknown[]
  readonly scheduled: readonly { readonly key: string; readonly receipt: unknown }[]
}

export interface Binding extends Scene.Mount {
  readonly target: Scene.Mount
  readonly mapping?: NonNullable<Scene.Tree["onChild"]>[string]
}

export interface Participant<S extends Scene.Any> {
  readonly id: number
  readonly scene: S
  state: State
  /** Keep only the validated entry snapshot in local evidence. */
  readonly external?: State
  /** Parent snapshot selecting the installed children while a different selection loads. */
  selection?: State
  binding?: Binding
  bound?: { readonly name: string; readonly key: string }
  /** Data-only copy of the parent binding for deferred checkpoints. */
  readonly handlers?: readonly string[]
  readonly parentId?: number
  children?: Nodes<Participant<S>>
}

export interface Slot<S extends Scene.Any> extends Participant<S> {
  readonly settings: Settings
  readonly link?: {
    readonly handle: Scene.Hosted<Scene.Spec>
    readonly facts: { readonly _tag: string }[]
    ended: boolean
  }
  children?: Tree<S>
  readonly commands?: import("./commands.js").Commands
  readonly scope: Scope.Closeable
  readonly input: ReturnType<typeof inbox<unknown, unknown>>
}

export function initialize<S extends Scene.Any>(
  scene: S, props: unknown, id: number,
  options: { readonly seed?: number; readonly prepared?: unknown; readonly players?: number }
): Participant<S> {
  const initial = scene.initial as unknown as (props: unknown, args: typeof options) => State
  return { id, scene, state: initial(props, options) }
}

export function simulate(
  slot: Participant<Scene.Any>, messages: readonly unknown[], input: unknown,
  probe?: Probe, reactions?: readonly Reaction[], roster?: readonly Player.Status[]
): Frame {
  const step = slot.scene.step as unknown as (previous: State, batch: { messages: readonly unknown[]; input?: unknown }) => Frame
  const batch = Array.isArray(input) ? { messages, players: input, reactions, roster } : { messages, input, reactions, roster }
  return probe ? measured(probe, step, slot.state, batch) : step(slot.state, batch)
}

interface Member<T> {
  readonly slot: T
  readonly status: Scene.Status
}

export type Nodes<T> = readonly Member<T>[]
export type Tree<S extends Scene.Any> = Nodes<Slot<S>>

export function node<T>(slot: T): Member<T> {
  return { slot, status: "active" }
}

/** Render parents first. Tick children first so their owner can handle a fact in the same tick. */
export function walk<T extends Participant<Scene.Any>>(roots: Nodes<T>, postorder = false): Member<T>[] {
  const result: Member<T>[] = []
  function visit(entries: Nodes<T>, parent: Scene.Status) {
    for (const { slot, status } of entries) {
      const effective = parent === "sleeping" || (parent === "paused" && status === "active") ? parent : status
      if (!postorder) result.push({ slot, status: effective })
      if (slot.children) visit(slot.children as Nodes<T>, effective)
      if (postorder) result.push({ slot, status: effective })
    }
  }
  visit(roots, "active")
  return result
}

export function bubble(slot: Participant<Scene.Any>, frame: Pick<Frame, "events"> & Partial<Pick<Frame, "state">>, pending: Map<number, Reaction[]>) {
  const bindings = slot.binding?.mapping
  if (!bindings || slot.parentId === undefined) return
  for (const fact of frame.events) {
    const handle = Object.hasOwn(bindings, fact._tag) && bindings[fact._tag]
    if (!handle) continue
    const reactions = pending.get(slot.parentId) ?? []
    const state = frame.state ?? slot.state
    reactions.push(() => handle(fact as never, state as never))
    pending.set(slot.parentId, reactions)
  }
}

/** The sole resolver used for entry, reconciliation and checkpoint validation. */
export function children(scene: Scene.Any, state: State) {
  const active = new Map<string, Binding>()
  if (Scene.isTree(scene)) {
    const unique = new Set<Scene.Mount>()
    const names = new Map<string, Scene.Any>()
    const selected = scene.bindings(state as never)
    for (const name of Object.keys(scene.onChild ?? {})) {
      if (!Object.hasOwn(selected, name)) throw new TypeError(`Unknown child ${name}`)
    }
    for (const [name, binding] of Object.entries(selected)) {
      if (!binding) continue
      if (!name || unique.has(binding)) throw new TypeError("Expected a distinct named child binding")
      const sceneName = binding.scene.spec.name
      if (sceneName === scene.spec.name || (names.has(sceneName) && !sameScene(names.get(sceneName)!, binding.scene))) {
        throw new TypeError("Duplicate scene " + sceneName)
      }
      names.set(sceneName, binding.scene)
      if (binding.status !== undefined && !["active", "paused", "sleeping"].includes(binding.status)) {
        throw new TypeError("Invalid child status")
      }
      unique.add(binding)
      const mapping = scene.onChild && Object.hasOwn(scene.onChild, name) ? scene.onChild[name] : undefined
      for (const [tag, handler] of Object.entries(mapping ?? {})) {
        if (!binding.scene.spec.events?.some(event => event.tag === tag) || typeof handler !== "function") {
          throw new TypeError(`Invalid child event ${name}.${tag}`)
        }
      }
      active.set(name, { ...binding, target: binding, ...(mapping && { mapping }) })
    }
  }
  return active
}

export function inspect<S extends Scene.Any>(roots: Nodes<Participant<S>>, pending?: (id: number) => number | undefined) {
  let current = roots[0]!.slot
  while (current.children?.length) {
    const siblings = current.children
    const focus = siblings.findLast(member => member.status === "active")
    if (!focus) break
    current = focus.slot
  }
  const scenes = walk(roots).map(({ slot, status }) =>
    Object.freeze({ id: slot.id, ...(slot.parentId !== undefined && { parentId: slot.parentId }), scene: slot.scene,
      ...(slot.bound && { childName: slot.bound.name }), ...(pending?.(slot.id) && { pending: pending(slot.id) }),
      name: slot.scene.spec.name, ...(slot.external && { hosted: true }), state: slot.state, status }) as Instance<S>
  )
  return { current: scenes.find(s => s.id === current.id)!, scenes: Object.freeze(scenes) }
}
