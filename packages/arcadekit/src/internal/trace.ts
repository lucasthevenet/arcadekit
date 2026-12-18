import type * as Scene from "../Scene.js"
import type { Frame, Participant } from "./nodes.js"

/** Private synchronous tap at publication. Replay encoding stays in the optional subpath. */
export const Trace = Symbol("arcadekit/Trace")

export interface Timer {
  readonly now: () => number
  readonly system: (name: string, phase: string, start: number, end: number) => void
}

/** The owner decides what to retain. No clocks run on the ordinary step path. */
export interface Probe {
  readonly now: () => number
  readonly begin: () => Timer & { end(frame: object): void }
  readonly draw: (time: number | undefined, ms: number, timing: { steps: number; dropped: number; backlog: number }) => void
  readonly packet: (direction: "sent" | "received", packet: string) => void
  readonly pressure: () => void
  readonly idle: () => void
}

export function measured<A, B, F extends object>(
  probe: Probe, step: (state: A, batch: B, timer?: Timer) => F, state: A, batch: B
): F {
  const timer = probe.begin()
  const frame = step(state, batch, timer)
  timer.end(frame)
  return frame
}

export interface ChildRequest {
  readonly owner: number
  readonly child: string
  readonly instance: number
  readonly command: "Join" | "Leave" | "CancelJoin"
}

export interface Commit {
  readonly requested?: readonly ChildRequest[]
  readonly tick: number
  readonly frames: readonly { readonly slot: Participant<Scene.Any>; readonly frame: Frame }[]
  readonly incoming?: readonly { readonly slot: Participant<Scene.Any>; readonly events: Frame["events"] }[]
  readonly pending?: number | undefined
  readonly edited?: boolean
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
    readonly probe: Probe | undefined
    readonly instrument: (probe: Probe) => () => void
    readonly network: {
      prediction?: () => { lead: number; rollbacks: number }
      transport?: () => { connections: number; queued: number }
    }
    readonly checkpoint: () => string
    readonly sample: () => Sample
    readonly pending: () => number | undefined
    readonly subscribe: (listener: (commit: Commit) => void) => () => void
  }
}

export function trace(checkpoint: () => string, sample: () => Sample, pending: () => number | undefined = () => undefined) {
  const listeners = new Set<(commit: Commit) => void>()
  const network: Source[typeof Trace]["network"] = {}
  let probe: Probe | undefined
  return {
    checkpoint, sample, pending, network,
    get probe() { return probe },
    instrument(next: Probe) {
      if (probe) throw new Error("A profiler is already attached to this game")
      probe = next
      return () => { if (probe === next) probe = undefined }
    },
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
