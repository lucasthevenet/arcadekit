import * as Schema from "effect/Schema"
import type * as Scene from "../Scene.js"
import type { Frame as LocalFrame } from "./nodes.js"
import type * as Player from "../Player.js"
import { sameScene, settings } from "./settings.js"
import { split } from "./timing.js"
import { freeze, sync } from "./data.js"
import type { Emission, ChildEvents } from "./emission.js"

type Tagged = { readonly _tag: string }
type State = { readonly tick: number }
export interface Frame {
  readonly commands?: readonly Scene.Command[]
  readonly state: State
  readonly events: readonly Tagged[]
  readonly emissions?: readonly Emission[]
  readonly childEvents?: readonly ChildEvents[]
}
interface Turn {
  readonly timers: () => void
  readonly run: () => void
  readonly frame: () => LocalFrame & Frame
  readonly finish: () => Frame
  readonly close: () => void
}
interface Runtime {
  readonly begin: (previous: never, batch: never, dt: number, emit: (event: Tagged) => void, timer?: import("./trace.js").Timer) => Turn
  readonly save: (state: never) => string
  readonly load: (json: string) => import("effect/Effect").Effect<State, Scene.InvalidCheckpoint>
  readonly attach: (state: never, children: object, details?: object) => State
  readonly checkpoint: (state: never, local?: boolean) => unknown
  readonly restore: (encoded: unknown) => State
  readonly encode: (event: Tagged) => Schema.JsonObject
}

// Scene configurations preserve the compiled step identity. Only compiled scenes can join a tick.
const compiled = new WeakMap<Scene.Any["step"], Runtime>()
export function member(scene: Scene.Any) { return compiled.get(scene.step)! }
export function register(step: Scene.Any["step"], runtime: Runtime) {
  compiled.set(step, runtime)
}

export interface Binding {
  readonly scene: Scene.Any
  readonly key: string
  readonly props: unknown
  readonly status: Scene.Status
  readonly onEmit?: (event: Tagged) => Tagged | undefined
}

interface Instance {
  readonly binding: Binding
  readonly identity: symbol
  readonly state: State
  readonly external?: boolean
}
export type Layout = Map<string, Instance>
export interface Parent {
  readonly props: unknown
  readonly model: unknown
  readonly players: readonly Player.Status[]
  readonly tick: number
  readonly randomSeed: number
}
export type Selector = (parent: Pick<Parent, "model" | "props">) =>
  Record<string, Binding | false | null | undefined>

// Each tentative tick owns its own list. Discarding a prediction also discards
// its commands, events and references to children removed during that tick.
// `Capture` and `layoutOf` below serve the old runtime's rollback alone: a kernel session keeps its confirmed tail in
// `internal/kernel/timeline.ts` instead. Phase 6 of `design/rendering-api/PLAN.md` removes both with that runtime.
export const Capture = Symbol("arcadekit/confirmed-children")
export type Completed = Map<symbol, Frame>

// Local sessions stage the same turns with per-instance inboxes. The host
// commits preparation, external sessions and scoped resources after the tick.
export const Local = Symbol("arcadekit/local")
export interface Stage {
  readonly input?: unknown
  readonly players?: unknown
  readonly messages: readonly unknown[]
  readonly reactions?: readonly (() => unknown)[]
  readonly probe: import("./trace.js").Probe | undefined
  readonly child: (name: string) => Stage
  readonly finish: (frame: LocalFrame) => void
}

export function select(spec: Scene.Spec, parent: Parent) {
  const choose = (spec as Scene.Spec & { children: Selector }).children
  const bindings = choose({ props: parent.props, model: parent.model })
  sync(bindings)
  if (typeof bindings !== "object" || !bindings || Array.isArray(bindings)) throw new TypeError("Expected named children")
  for (const [name, binding] of Object.entries(bindings)) {
    if (!name) throw new TypeError("Expected a named child")
    if (binding === false || binding == null) continue
    const { scene, key, status } = binding
    if (!compiled.has(scene?.step) || typeof key !== "string" || !("leave" in binding)) {
      throw new TypeError("Expected a child scene")
    }
    if (status !== "active" && status !== "paused" && status !== "sleeping") throw new TypeError("Invalid child status")
    if (!scene.spec.inherited && !spec.inherited && scene.spec.clock.hz !== spec.clock.hz) {
      throw new TypeError("Conflicting child clock")
    }
  }
  return bindings
}

const layouts = new WeakMap<object, Layout>()

export function layoutOf(state: object) {
  return "children" in state && state.children ? layouts.get(state.children as object) : undefined
}

/** Session metadata is available on a live snapshot, outside its serialized state. */
export function describe<S extends object, A extends object>(scene: Scene.Any, state: S, details: A): S & A {
  return member(scene).attach(state as never, (state as State & { children: object }).children, details) as unknown as S & A
}

export function childSeed(parent: Pick<Parent, "randomSeed" | "tick">, name: string, key: string) {
  return split(parent.randomSeed, JSON.stringify([name, key, parent.tick]))
}

function snapshots(layout: Layout, selected: ReturnType<typeof select>) {
  const children: Record<string, State | undefined> = Object.create(null)
  for (const name of Object.keys(selected)) children[name] = layout.get(name)?.state
  layouts.set(children, layout)
  return Object.freeze(children)
}

export function attach(scene: Scene.Any, state: object, layout: Layout, selected: ReturnType<typeof select>) {
  return member(scene).attach(state as never, snapshots(layout, selected))
}

export const Checkpoint = Schema.Array(Schema.Struct({
  name: Schema.String, key: Schema.String, state: Schema.Unknown
}))

export function compile(spec: Scene.Spec) {
  const { children } = spec as { children?: Selector }
  if (!children) return
  return simulation(spec)
}

function simulation(spec: Scene.Spec) {

  function reconcile(parent: Parent, previous?: Layout, saved?: typeof Checkpoint.Type) {
    const bindings = select(spec, parent)
    const layout: Layout = new Map()
    let cursor = 0
    for (const [name, binding] of Object.entries(bindings)) {
      if (!binding) continue
      const { scene, key, props } = binding
      const prior = previous?.get(name)
      const retained = prior?.binding.key === key && sameScene(prior.binding.scene, scene) ? prior : undefined
      let state = retained?.state
      if (saved) {
        const record = saved[cursor++]
        if (!record || record.name !== name || record.key !== key) throw new Error("Unexpected child checkpoint")
        state = member(scene).restore(record.state)
        if (state.tick > parent.tick) throw new Error("Invalid child tick")
      }
      if (!state) {
        const seed = childSeed(parent, name, key)
        const config = scene.spec.prepared ? settings(scene) : undefined
        if (config && !("prepared" in config)) throw new TypeError("Child initialization needs prepared data before simulation")
        state = scene.initial(props as never, { seed, players: parent.players.length, prepared: config?.prepared } as never) as State
      }
      layout.set(name, { binding, state, identity: retained?.identity ?? Symbol(name) })
    }
    if (saved && saved.length !== cursor) throw new Error("Extra child checkpoint")
    return snapshots(layout, bindings)
  }

  function checkpoint(children: object) {
    return Array.from(layouts.get(children)!, ([name, { binding, state }]) => ({
      name, key: binding.key, state: member(binding.scene).checkpoint(state as never)
    }))
  }

  function begin(previous: Parent & { readonly children: object | undefined }, dt: number,
    react: (message: Tagged, index: number) => void, stage?: Stage, completed?: Completed) {
    const layout = layouts.get(previous.children!)!
    const turns = new Map<string, Turn>()
    let reaction = 0
    function close() { for (const turn of turns.values()) turn.close() }
    try {
      for (const [name, { binding, state, external }] of layout) {
        if (binding.status !== "active" || external) continue
        const { scene, onEmit } = binding
        if (!scene.spec.inherited && scene.spec.clock.dt !== dt) throw new TypeError("Conflicting child clock")
        const child = stage?.child(name)
        const batch = child ? {
          [Local]: child, messages: child.messages, reactions: child.reactions,
          ...(child.players ? { players: child.players } : { input: child.input })
        } : completed ? { [Capture]: completed } : {}
        turns.set(name, member(scene).begin(state as never, batch as never, dt, event => {
          const message = onEmit?.(event)
          if (message === undefined) return
          sync(message)
          react(message, reaction++)
        }))
      }
    } catch (error) {
      close()
      throw error
    }
    return {
      close,
      timers() { for (const turn of turns.values()) turn.timers() },
      step() { for (const turn of turns.values()) turn.run() },
      finish() {
        const next = stage ? undefined : new Map(layout)
        const facts: ChildEvents[] = []
        for (const [name, turn] of turns) {
          const { binding, identity } = layout.get(name)!
          let frame: Frame
          if (stage) {
            const local = turn.frame()
            stage.child(name).finish(local)
            frame = local
          } else {
            frame = turn.finish()
            if (completed && (binding.scene.subscriptions || frame.events.length || frame.commands?.length)) {
              completed.set(identity, frame)
            }
            next!.set(name, { binding, identity, state: frame.state })
          }
          if (!frame.childEvents && !frame.events.length) continue
          const part = { name, key: binding.key }
          for (const group of frame.childEvents ?? []) facts.push({ ...group, path: [part, ...group.path] })
          const [first, ...rest] = frame.events
          if (first) {
            const { encode } = member(binding.scene)
            facts.push({ path: [part], events: [encode(first), ...rest.map(encode)], emissions: frame.emissions ?? [] })
          }
        }
        return { layout: next, ...(facts.length && { childEvents: freeze(facts) }) }
      }
    }
  }
  return { reconcile, checkpoint, begin }
}
