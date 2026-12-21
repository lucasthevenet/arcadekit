// Throwaway spike: arcadekit scene views on the effect/ui Pixi host, through Presentation.host.
import type { TypeLambda } from "effect/HKT"
import type { Scene, Session } from "arcadekit"
import { Presentation } from "arcadekit/ui"
import * as Pixi from "./pixi-ui.ts"

/** What a game view adds to `h`: the frame's interpolation. Presentation.host names this slot `viewport`. */
interface Interp extends TypeLambda {
  readonly type: this["Target"] extends infer D extends Scene.Spec ? {
    readonly alpha: number
    readonly lerp: (read: (model: Scene.Model<D>) => number) => number
  } : never
}

/** Presentation's snapshot plus the state to interpolate from. */
export type Frame = Presentation.Snapshot & { readonly previous: { readonly model: unknown }; readonly alpha: number }

export const scene = Presentation.host<Interp>()("pixi", Pixi.component, (_h, snapshot) => {
  const { state, previous, alpha } = snapshot as Frame
  const model = (state as { model: unknown }).model
  return {
    alpha,
    lerp: (read: (model: never) => number) => {
      const from = read(previous.model as never)
      return from + alpha * (read(model as never) - from)
    }
  }
})

type Snapshot = { readonly scenes: readonly Session.Instance<Scene.Any>[] }

/** Build the props tree for one animation frame. Paused and new instances do not interpolate. */
export function project(now: Snapshot, before: Snapshot, alpha: number): Frame {
  const prior = new Map(before.scenes.map(s => [s.id, s]))
  const flat = new Map<number, Frame & { children: Map<string, Frame> }>()
  for (const item of now.scenes) {
    const old = prior.get(item.id)
    const from = item.status === "active" && old?.status === "active" ? old.state : item.state
    const node = {
      id: item.id, logic: item.scene, state: item.state, status: item.status, hosted: !!item.hosted,
      pending: item.pending !== undefined, children: new Map<string, Frame>(), previous: from, alpha
    }
    flat.set(item.id, node)
    if (item.parentId !== undefined) flat.get(item.parentId)!.children.set(item.childName!, node)
  }
  return flat.get(now.scenes[0]!.id)!
}

