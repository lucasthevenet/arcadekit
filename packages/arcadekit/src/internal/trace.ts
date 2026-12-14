import type * as Scene from "../Scene.js"
import type { Frame, Participant } from "./layers.js"

/** Private synchronous tap at publication. Replay encoding stays in the optional subpath. */
export const Trace = Symbol("arcadekit/Trace")

export interface Commit {
  readonly tick: number
  readonly frames: readonly { readonly slot: Participant<Scene.Any>; readonly frame: Frame }[]
  readonly route?: Scene.Transition<Scene.Any> | undefined
  readonly applied?: Scene.Transition<Scene.Any> | undefined
  readonly pending?: number | undefined
  readonly failed?: boolean
}

/** Committed simulation references. Encoding is deferred until an inspector asks for an export. */
export interface Sample {
  readonly name: string
  readonly tick: number
  readonly current: { readonly id: number }
  readonly scenes: readonly (Participant<Scene.Any> & { readonly name: string; readonly status: Scene.Status })[]
  readonly pending: number | undefined
  readonly checkpoint: () => string
}

export interface Source {
  readonly [Trace]: {
    readonly checkpoint: () => string
    readonly sample: () => Sample
    readonly pending: () => number | undefined
    readonly subscribe: (listener: (commit: Commit) => void) => () => void
  }
}

export function trace(checkpoint: () => string, sample: () => Sample, pending: () => number | undefined = () => undefined) {
  const listeners = new Set<(commit: Commit) => void>()
  return {
    checkpoint, sample, pending,
    subscribe(listener: (commit: Commit) => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    get active() { return listeners.size > 0 },
    publish(commit: Commit) {
      for (const listener of listeners) listener(commit)
    }
  }
}
