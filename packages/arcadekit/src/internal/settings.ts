import type * as Scene from "../Scene.js"
import * as Effect from "effect/Effect"
import { propCodec } from "./simulation.js"
import { freeze } from "./data.js"
import type { Confirmation } from "../Policy.js"

export interface Listener {
  readonly scene: Scene.Any
  readonly tag: string
  readonly run: (state: never, event: never, confirmation: Confirmation) => Effect.Effect<void, unknown, unknown>
}

type Hook = Scene.Preparation<Scene.Any, unknown, unknown>
export interface Settings {
  readonly policies: readonly Listener[]
  readonly preparations: readonly Hook[]
  readonly prepared?: unknown
}

export const empty: Settings = { policies: [], preparations: [] }
const installed = new WeakMap<Scene.Any, Settings>()

/** Each compiled logic has its own step function, shared by all its immutable variants. */
export function sameScene(a: Scene.Any, b: Scene.Any) {
  return a.step === b.step
}

export function configure(scene: Scene.Any, add: { policy: Listener } | { hook: Hook } | { prepared: unknown }) {
  const value = Object.freeze({ ...scene })
  const current = installed.get(scene) ?? empty
  installed.set(value, {
    ...current,
    ...("policy" in add ? { policies: [...current.policies, add.policy] }
      : "hook" in add ? { preparations: [...current.preparations, add.hook] }
      : { prepared: add.prepared })
  })
  return value
}

/** A parent's hooks follow its own subtree. Siblings do not acquire each other's services. */
export function settings(scene: Scene.Any, inherited: Settings = empty): Settings {
  const own = installed.get(scene)
  if (!own) return "prepared" in inherited ? { policies: inherited.policies, preparations: inherited.preparations } : inherited
  if (inherited === empty) return own
  return {
    ...own, policies: [...inherited.policies, ...own.policies],
    preparations: [...inherited.preparations, ...own.preparations]
  }
}

export function prepare(scene: Scene.Any, config: Settings, raw: unknown, id: number) {
  return Effect.gen(function*() {
    const data = config.preparations.filter(hook => hook.phase === "data" && sameScene(hook.scene, scene))
    if (data.length + Number("prepared" in config) !== 1) throw new TypeError("Expected one preparation for " + scene.spec.name)
    if ("prepared" in config) return config.prepared
    const props = freeze(propCodec(scene.spec).check(raw))
    return yield* data[0]!.run({ props } as never, id)
  })
}

export function resources(scene: Scene.Any, config: Settings, state: unknown, id: number) {
  return Effect.gen(function*() {
    for (const hook of config.preparations) {
      if (hook.phase === "resources" && sameScene(hook.scene, scene)) yield* hook.run(state as never, id)
    }
  })
}
