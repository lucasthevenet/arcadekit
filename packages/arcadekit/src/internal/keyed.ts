import * as Schema from "effect/Schema"
import type * as Scene from "../Scene.js"
import type * as Player from "../Player.js"
import { fromPlayers, type Roster } from "../Roster.js"
import { sameScene, settings } from "./settings.js"
import { split } from "./timing.js"
import { freeze, sync } from "./data.js"
import type { Emission, ChildEvents } from "./emission.js"

type Tagged = { readonly _tag: string }
type State = { readonly tick: number; readonly model: unknown }
interface Frame {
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
  readonly finish: () => Frame
  readonly close: () => void
}
interface Runtime {
  readonly begin: (previous: never, batch: never, dt: number, emit: (event: Tagged) => void) => Turn
  readonly checkpoint: (state: never) => unknown
  readonly restore: (encoded: unknown) => State
  readonly encode: (event: Tagged) => Schema.JsonObject
}

// Scene configurations preserve the compiled step identity. Only compiled scenes can join a tick.
const compiled = new WeakMap<Scene.Any["step"], Runtime>()
export function register(step: Scene.Any["step"], runtime: Runtime) {
  compiled.set(step, runtime)
}

interface Binding {
  readonly many: boolean
  readonly scene: Scene.Any
  readonly keys: readonly string[]
  readonly props: (key: string) => unknown
  readonly status: (key: string) => "active" | "paused"
  readonly input?: (frame: Scene.InputFrame<unknown>, key: string) => unknown
  readonly onEmit?: (event: Tagged, key: string) => Tagged | undefined
}
interface Instance {
  readonly state: State
  readonly active: boolean
}
interface Group {
  readonly binding: Binding
  readonly instances: Map<string, Instance>
}
export type Layout = Map<string, Group>
interface Parent {
  readonly props: unknown
  readonly model: unknown
  readonly players: readonly Player.Status[]
  readonly tick: number
  readonly randomSeed: number
}
type Selector = (parent: Pick<Parent, "model" | "props"> & { readonly roster: Roster }) =>
  Record<string, Binding | false | null | undefined>

export const Checkpoint = Schema.Array(Schema.Struct({
  name: Schema.String, key: Schema.String, state: Schema.Unknown
}))

export function compile(spec: Scene.Spec) {
  const { children } = spec as { children?: Selector }
  if (!children) return
  return simulation(spec, children)
}

function simulation(spec: Scene.Spec, select: Selector) {
  const layouts = new WeakMap<object, Layout>()

  function reconcile(parent: Parent, previous?: Layout, saved?: typeof Checkpoint.Type) {
    const bindings = select({ props: parent.props, model: parent.model, roster: fromPlayers(parent.players) })
    sync(bindings)
    if (typeof bindings !== "object" || !bindings || Array.isArray(bindings)) throw new TypeError("Expected named children")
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
      const runtime = compiled.get(scene.step)
      const config = settings(scene)
      if (!runtime || "bindings" in scene || scene.subscriptions || scene.spec.prepared ||
          config.preparations.length || config.policies.length || !Array.isArray(keys) ||
          typeof many !== "boolean" || (!many && keys.length !== 1)) {
        throw new TypeError("Expected a synchronous child scene. Use Scene.hosted for scoped resources")
      }
      if (!scene.spec.inherited && !spec.inherited && scene.spec.clock.hz !== spec.clock.hz) {
        throw new TypeError("Conflicting child clock")
      }
      const prior = previous?.get(name)
      const retained = prior && sameScene(prior.binding.scene, scene) && prior.binding.many === many ? prior.instances : undefined
      const instances = new Map<string, Instance>()
      const states: Record<string, State> = Object.create(null)
      for (const key of keys) {
        if (typeof key !== "string" || (many && !key.length) || instances.has(key)) {
          throw new TypeError("Invalid or duplicate child key in " + name)
        }
        const status = binding.status(key)
        if (status !== "active" && status !== "paused") throw new TypeError("Invalid child status")
        let state = retained?.get(key)?.state
        if (saved) {
          const record = saved[cursor++]
          if (!record || record.name !== name || record.key !== key) throw new Error("Unexpected child checkpoint")
          state = runtime.restore(record.state)
          if (state.tick > parent.tick) throw new Error("Invalid child tick")
        }
        if (!state) {
          const seed = split(parent.randomSeed, JSON.stringify([name, key, parent.tick]))
          state = scene.initial(binding.props(key) as never, { seed } as never) as State
        }
        instances.set(key, { state, active: status === "active" })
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
    input: Scene.InputFrame<unknown>, dt: number, react: (message: Tagged, index: number) => void) {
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
        for (const [key, { state, active }] of instances) {
          if (!active) continue
          if (!binding.scene.spec.inherited && binding.scene.spec.clock.dt !== dt) throw new TypeError("Conflicting child clock")
          const controls = binding.input?.(input, key)
          sync(controls)
          const runtime = compiled.get(binding.scene.step)!
          group.set(key, runtime.begin(state as never, { input: controls } as never, dt, event => {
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
        const next: Layout = new Map()
        const facts: ChildEvents[] = []
        for (const [name, { binding, instances }] of layout) {
          const updated = new Map(instances)
          next.set(name, { binding, instances: updated })
          for (const [key, turn] of turns.get(name)!) {
            const frame = turn.finish()
            updated.set(key, { state: frame.state, active: true })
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
