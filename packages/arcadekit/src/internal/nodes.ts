import * as Keyed from "./keyed.js"
import type { Binding } from "./keyed.js"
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
  readonly childEvents?: readonly import("./emission.js").ChildEvents[]
  readonly emissions?: readonly import("./emission.js").Emission[]
  readonly receipts: readonly unknown[]
  readonly scheduled: readonly { readonly key: string; readonly receipt: unknown }[]
}

export type { Binding } from "./keyed.js"

export interface Participant<S extends Scene.Any> {
  readonly id: number
  readonly scene: S
  state: State
  /** Keep only the validated entry snapshot in local evidence. */
  readonly external?: State
  /** Parent snapshot selecting the installed children while a different selection loads. */
  selection?: State
  binding?: Binding
  selected?: ReturnType<typeof Keyed.select>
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
  return { id, scene, state: initial(props, { ...options, [Keyed.Local]: true } as typeof options) }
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

/**
 * The old runtime's bubbling: a child's events reach its parent's `onEmit` by tag. A kernel scene names the events it
 * listens for, so phase 6 deletes this with the rest of the old presentation.
 */
export function bubble(slot: Participant<Scene.Any>, { events }: Pick<Frame, "events">, pending: Map<number, Reaction[]>) {
  const onEmit = slot.binding?.onEmit
  if (!onEmit || slot.parentId === undefined || !events.length) return
  const reactions = pending.get(slot.parentId) ?? []
  for (const event of events) reactions.push(() => onEmit(event))
  pending.set(slot.parentId, reactions)
}

/** Resolve the same declaration at entry, commit and restore. */
export function children(scene: Scene.Any, state: State) {
  const selected = Keyed.select(scene.spec, state as Keyed.Parent)
  const active = new Map<string, Binding>()
  const unique = new Set<Keyed.Binding>()
  const names = new Map<string, Scene.Any>()
  for (const [name, binding] of Object.entries(selected)) {
    if (!binding) continue
    if (unique.has(binding)) throw new TypeError("Expected a distinct named child binding")
    unique.add(binding)
    const child = binding.scene
    const sceneName = child.spec.name
    if (sceneName === scene.spec.name || (names.has(sceneName) && !sameScene(names.get(sceneName)!, child))) {
      throw new TypeError("Duplicate scene " + sceneName)
    }
    names.set(sceneName, child)
    active.set(name, binding)
  }
  return Object.assign(active, { selected })
}

/** Assemble the committed snapshot from installed instances, including retained and paused children. */
export function assemble(slot: Participant<Scene.Any>) {
  if (!slot.selected || slot.external) return
  const layout: Keyed.Layout = new Map()
  for (const { slot: child } of slot.children ?? []) {
    const { name } = child.bound!
    layout.set(name, {
      binding: child.binding!, identity: Symbol(name), state: child.state, ...(child.external && { external: true })
    })
  }
  slot.state = Keyed.attach(slot.scene, slot.state, layout, slot.selected)
}

export interface Submission {
  readonly input: unknown
  readonly messages: readonly unknown[]
  readonly roster?: readonly Player.Status[] | undefined
}

/** The host supplies slot inboxes. The scene runtime owns ordering and reactions. */
export function stageTree(
  root: Participant<Scene.Any>, batches: Map<number, Submission>, reactions: Map<number, Reaction[]>, probe?: Probe
) {
  const frames = new Map<number, Frame>()
  function stage(slot: Participant<Scene.Any>): Keyed.Stage {
    const { input, messages } = batches.get(slot.id)!
    const children = new Map<string, Keyed.Stage>()
    for (const child of slot.children ?? []) {
      if (child.status !== "active" || child.slot.external) continue
      children.set(child.slot.bound!.name, stage(child.slot))
    }
    return {
      ...(Array.isArray(input) ? { players: input } : { input }),
      messages, reactions: reactions.get(slot.id) ?? [], probe,
      child: name => children.get(name)!,
      finish(frame) {
        frames.set(slot.id, frame)
      }
    }
  }
  const local = stage(root)
  const batch = { ...batches.get(root.id)!, [Keyed.Local]: local, reactions: local.reactions,
    ...(local.players ? { input: undefined, players: local.players } : {}) }
  const step = root.scene.step as unknown as (previous: State, batch: object) => Frame
  const frame = step(root.state, batch)
  frames.set(root.id, frame)
  return frames
}

/** Recover a host tree from a portable simulation checkpoint (for example a network replay).
 * Local instance IDs are assigned in declaration order and never enter the simulation. */
export function expand<S extends Scene.Any>(root: S, state: State) {
  let id = 0
  function visit(scene: S, state: State, parentId?: number, name?: string, binding?: Binding): Participant<S> {
    const slot: Participant<S> = {
      scene, state, id: ++id, ...(binding && { parentId: parentId!, binding, bound: { name: name!, key: binding.key } })
    }
    if (Scene.hasChildren(scene)) {
      const active = children(scene, state)
      slot.selected = active.selected
      const layout = Keyed.layoutOf(state)!
      slot.children = Array.from(active, ([name, binding]) => ({
        status: binding.status,
        slot: visit(binding.scene as S, layout.get(name)!.state, slot.id, name, binding)
      }))
    }
    return slot
  }
  const nodes = [node(visit(root, state))]
  return { nodes, lastId: id, lastKey: 0, seed: (state as Keyed.Parent).randomSeed, tick: state.tick }
}

/**
 * The old runtime's focus: input belongs to the last active child, descending. The kernel routes input by captors
 * and ownership instead, so phase 6 deletes this with the rest of the old presentation.
 */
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
      ...(slot.bound && { childName: slot.bound.name }),
      ...(pending?.(slot.id) && { pending: pending(slot.id) }),
      name: slot.scene.spec.name, ...(slot.external && { hosted: true }), state: slot.state, status }) as Instance<S>
  )
  return { current: scenes.find(s => s.id === current.id)!, scenes: Object.freeze(scenes) }
}
