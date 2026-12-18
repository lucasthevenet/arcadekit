import type * as Scene from "../Scene.js"

/** A slot has the same meaning on HTML and graphical hosts. */
export type Bindings<L> = L extends { readonly bindings: (state: never) => infer C } ? C : {}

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
