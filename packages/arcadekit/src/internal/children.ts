import { layoutOf } from "./keyed.js"
import type * as Scene from "../Scene.js"

/** A slot has the same meaning on HTML and graphical hosts. */
export type Bindings<L extends Scene.Any> = Scene.Groups<L["spec"]>

export interface ChildState {
  readonly pending: boolean
  readonly hosted: boolean
  readonly active: boolean
  readonly status: Scene.Status | undefined
}

export function childState(bound?: { readonly pending?: number | boolean; readonly hosted?: boolean; readonly status: Scene.Status }): ChildState {
  return { active: !!bound, pending: !!bound?.pending, hosted: !!bound?.hosted, status: bound?.status }
}

// An adapter may use any object (including a tagged union) as a native node.
export const placement = Symbol("arcadekit/placement")

// A tuple distinguishes a keyed instance from an arbitrary single-child name.
export function address(group: string, key?: string) {
  return key === undefined ? (group.startsWith("[") ? JSON.stringify([group]) : group) : JSON.stringify([group, key])
}

export type Placements<B, View> = B extends { many: true; keys: readonly (infer K extends string)[] }
  ? Readonly<Partial<Record<K, View>>> : View

/** A view can inspect a child's state and place its renderer at the same path. */
export function views(states: object | undefined, place: (address: string) => object,
  groups?: ReadonlyMap<string, readonly string[]>) {
  const layout = layoutOf({ children: states })
  return new Proxy({ ...states } as Record<string, unknown>, {
    get(target, name) {
      if (typeof name !== "string") return
      const state = target[name]
      const binding = layout?.get(name)?.binding
      const keys = groups?.get(name) ?? (binding?.many ? binding.keys : undefined)
      if (keys) {
        const instances = state as Record<string, object> | undefined
        return Object.fromEntries(keys.map(key =>
          [key, Object.assign(place(address(name, key)), instances?.[key])]))
      }
      return Object.assign(place(address(name)), state)
    }
  })
}
