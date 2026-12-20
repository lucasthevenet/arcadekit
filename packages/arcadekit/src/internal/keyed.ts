import * as Schema from "effect/Schema"
import type * as Scene from "../Scene.js"
import type { Frame as LocalFrame } from "./nodes.js"
import type * as Player from "../Player.js"
import { fromPlayers, type Roster } from "../Roster.js"
import { sameScene, settings } from "./settings.js"
import { split } from "./timing.js"
import { freeze, sync } from "./data.js"
import type { Emission, ChildEvents } from "./emission.js"

type Tagged = { readonly _tag: string }
type State = { readonly tick: number; readonly model: unknown }
export interface Frame {
  readonly commands?: readonly Scene.Command[]
  readonly state: State
  readonly events: readonly Tagged[]
  readonly emissions?: readonly Emission[]
  readonly childEvents?: readonly ChildEvents[]
}
interface Turn {
  readonly readModel: () => unknown
  readonly send: (message: Tagged, index: number) => void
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
  readonly many: boolean
  readonly scene: Scene.Any
  readonly keys: readonly string[]
  readonly props: (key: string) => unknown
  readonly status: (key: string) => Scene.Status
  readonly input?: (frame: Scene.InputFrame<unknown>, key: string) => unknown
  readonly onEmit?: (event: Tagged, key: string) => Tagged | undefined
}
export interface Instance {
  readonly identity: symbol
  readonly state: State
  readonly active: boolean
  readonly external?: boolean
}
export interface Group {
  readonly binding: Binding
  readonly instances: Map<string, Instance>
}
export type Layout = Map<string, Group>
export interface Parent {
  readonly props: unknown
  readonly model: unknown
  readonly players: readonly Player.Status[]
  readonly tick: number
  readonly randomSeed: number
}
export type Selector = (parent: Pick<Parent, "model" | "props"> & { readonly roster: Roster }) =>
  Record<string, Binding | false | null | undefined>

// Each tentative tick owns its own list. Discarding a prediction also discards
// its commands, events and references to children removed during that tick.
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
  readonly child: (name: string, key?: string) => Stage
  readonly finish: (frame: LocalFrame) => void
}

export function select(spec: Scene.Spec, parent: Parent) {
  const choose = (spec as Scene.Spec & { children: Selector }).children
  const bindings = choose({ props: parent.props, model: parent.model, roster: fromPlayers(parent.players) })
  sync(bindings)
  if (typeof bindings !== "object" || !bindings || Array.isArray(bindings)) throw new TypeError("Expected named children")
  return bindings
}

export function validate(spec: Scene.Spec, binding: Binding) {
  const { scene, many, keys } = binding
  if (!compiled.has(scene.step) || !Array.isArray(keys) || typeof many !== "boolean" || (!many && keys.length !== 1)) {
    throw new TypeError("Expected a child scene")
  }
  if (!scene.spec.inherited && !spec.inherited && scene.spec.clock.hz !== spec.clock.hz) {
    throw new TypeError("Conflicting child clock")
  }
}

export function statusOf(name: string, binding: Binding, key: string, duplicate: boolean) {
  if (typeof key !== "string" || (binding.many && !key.length) || duplicate) {
    throw new TypeError("Invalid or duplicate child key in " + name)
  }
  const status = binding.status(key)
  if (status !== "active" && status !== "paused" && status !== "sleeping") throw new TypeError("Invalid child status")
  return status
}

const layouts = new WeakMap<object, Layout>()

export function layoutOf(state: object) {
  return "children" in state && state.children ? layouts.get(state.children as object) : undefined
}

/** Session metadata is available on a live snapshot, outside its serialized state. */
export function describe<S extends object, A extends object>(scene: Scene.Any, state: S, details: A): S & A {
  return member(scene).attach(state as never, (state as State & { children: object }).children, details) as unknown as S & A
}

export function childSeed(parent: Pick<Parent, "randomSeed" | "tick">, group: string, key: string) {
  return split(parent.randomSeed, JSON.stringify([group, key, parent.tick]))
}

export function attach(scene: Scene.Any, state: object, layout: Layout, selected: ReturnType<typeof select>) {
  const children: Record<string, unknown> = Object.create(null)
  for (const [name, binding] of Object.entries(selected)) {
    if (!binding) {
      children[name] = undefined
      continue
    }
    const { instances } = layout.get(name)!
    if (!binding.many) {
      children[name] = instances.get(binding.keys[0]!)?.state
      continue
    }
    const states: Record<string, State> = Object.create(null)
    for (const [key, instance] of instances) states[key] = instance.state
    children[name] = Object.freeze(states)
  }
  layouts.set(children, layout)
  return compiled.get(scene.step)!.attach(state as never, Object.freeze(children))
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
    const children: Record<string, unknown> = Object.create(null)
    let cursor = 0
    for (const [name, binding] of Object.entries(bindings)) {
      if (!name) throw new TypeError("Expected a named child")
      if (binding === false || binding == null) {
        children[name] = undefined
        continue
      }
      const { scene, keys, many } = binding
      validate(spec, binding)
      const runtime = compiled.get(scene.step)!
      const prior = previous?.get(name)
      const retained = prior && sameScene(prior.binding.scene, scene) && prior.binding.many === many ? prior.instances : undefined
      const instances = new Map<string, Instance>()
      const states: Record<string, State> = Object.create(null)
      for (const key of keys) {
        const status = statusOf(name, binding, key, instances.has(key))
        const prior = retained?.get(key)
        let state = prior?.state
        if (saved) {
          const record = saved[cursor++]
          if (!record || record.name !== name || record.key !== key) throw new Error("Unexpected child checkpoint")
          state = runtime.restore(record.state)
          if (state.tick > parent.tick) throw new Error("Invalid child tick")
        }
        if (!state) {
          const seed = childSeed(parent, name, key)
          const config = scene.spec.prepared ? settings(scene) : undefined
          if (config && !("prepared" in config)) throw new TypeError("Child initialization needs prepared data before simulation")
          state = scene.initial(binding.props(key) as never, { seed, ...(many ? {} : { players: parent.players.length }), prepared: config?.prepared } as never) as State
        }
        instances.set(key, { state, identity: prior?.identity ?? Symbol(key), active: status === "active" })
        states[key] = state
      }
      layout.set(name, { binding, instances })
      children[name] = many ? Object.freeze(states) : states[keys[0]!]
    }
    if (saved && saved.length !== cursor) throw new Error("Extra child checkpoint")
    layouts.set(children, layout)
    return Object.freeze(children)
  }

  function checkpoint(children: object) {
    const saved = []
    for (const [name, { binding, instances }] of layouts.get(children)!) {
      for (const [key, { state }] of instances) {
        saved.push({ name, key, state: compiled.get(binding.scene.step)!.checkpoint(state as never) })
      }
    }
    return saved
  }

  function begin(previous: Parent & { readonly children: object | undefined }, players: Parent["players"],
    input: Scene.InputFrame<unknown>, dt: number, react: (message: Tagged, index: number) => void, stage?: Stage, completed?: Completed) {
    const prior = layouts.get(previous.children!)!
    const layout = previous.players === players ? prior :
      layouts.get(reconcile({ ...previous, players, tick: previous.tick + 1 }, prior))!
    const turns = new Map<string, Map<string, Turn>>()
    const channels: Record<string, import("./update.js").Channels[string]> = Object.create(null)
    let reaction = 0
    let sendIndex = 0
    let depth = 0
    function each(action: (turn: Turn) => void) {
      for (const group of turns.values()) for (const turn of group.values()) action(turn)
    }
    function close() { each(turn => turn.close()) }
    try {
      for (const [name, { binding, instances }] of layout) {
        const group = new Map<string, Turn>()
        turns.set(name, group)
        channels[name] = { many: binding.many, keys: binding.keys, get(key) {
          const active = group.get(key)
          return active ? active.readModel() : instances.get(key)?.state.model
        } }
        for (const [key, { state, active, external }] of instances) {
          if (!active || external) continue
          if (!binding.scene.spec.inherited && binding.scene.spec.clock.dt !== dt) throw new TypeError("Conflicting child clock")
          const controls = binding.input?.(input, key)
          sync(controls)
          const runtime = compiled.get(binding.scene.step)!
          const child = stage?.child(name, binding.many ? key : undefined)
          const batch = child ? {
            [Local]: child, messages: child.messages, reactions: child.reactions,
            ...(binding.input ? { input: controls } : child.players ? { players: child.players } : { input: child.input })
          } : completed ? { input: controls, [Capture]: completed } : { input: controls }
          group.set(key, runtime.begin(state as never, batch as never, dt, event => {
            const message = binding.onEmit?.(event, key)
            if (message === undefined) return
            sync(message)
            react(message, reaction++)
          }))
        }
      }
    } catch (error) {
      close()
      throw error
    }
    return {
      channels, close,
      timers: () => each(turn => turn.timers()),
      step: () => each(turn => turn.run()),
      send(name: string, key: string, message: Tagged) {
        const turn = turns.get(name)?.get(key)
        if (!turn) return // A removed or paused key cannot receive new work.
        if (++depth > 32) throw new RangeError("Child reaction cycle")
        try { turn.send(message, sendIndex++) } finally { depth-- }
      },
      finish() {
        const next: Layout | undefined = stage ? undefined : new Map()
        const facts: ChildEvents[] = []
        for (const [name, { binding, instances }] of layout) {
          const updated = next && new Map(instances)
          if (updated) next!.set(name, { binding, instances: updated })
          for (const [key, turn] of turns.get(name)!) {
            let frame: Frame
            if (stage) {
              const local = turn.frame()
              stage.child(name, binding.many ? key : undefined).finish(local)
              frame = local
            } else {
              frame = turn.finish()
              const { identity } = instances.get(key)!
              if (completed && (binding.scene.subscriptions || frame.events.length || frame.commands?.length)) {
                completed.set(identity, frame)
              }
              updated!.set(key, { state: frame.state, active: true, identity })
            }
            if (!frame.childEvents && !frame.events.length) continue
            const part = { name, key }
            for (const group of frame.childEvents ?? []) facts.push({ ...group, path: [part, ...group.path] })
            const [first, ...rest] = frame.events
            if (first) {
              const { encode } = compiled.get(binding.scene.step)!
              facts.push({ path: [part], events: [encode(first), ...rest.map(encode)], emissions: frame.emissions ?? [] })
            }
          }
        }
        return { layout: next, ...(facts.length && { childEvents: freeze(facts) }) }
      }
    }
  }
  return { reconcile, checkpoint, begin }
}
