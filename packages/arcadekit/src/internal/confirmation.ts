import * as Effect from "effect/Effect"
import type * as Session from "../Session.js"
import type * as Policy from "../Policy.js"
import type * as Scene from "../Scene.js"
import { observations, type Confirmed } from "./observations.js"
import { capacity, runtime } from "./runtime.js"
import { trace } from "./trace.js"

/** Local and network sessions cross this boundary once per final tick. Predictions stay outside it. */
export function confirmation<D extends Scene.Spec, E, R>(
  scene: Scene.Scene<D>, policies: readonly Policy.Policy<D, E, R>[], initial: Scene.State<D>,
  options: Session.RestoreOptions, onClose: () => void, release = Effect.void
) {
  return Effect.gen(function*() {
    let state = initial
    const observers = observations<Scene.State<D>, Confirmed<D>>(() => state, capacity(options.eventCapacity ?? 256))
    const match = yield* runtime<E, R>(options.policyCapacity ?? 64, () => {
      observers.close()
      onClose()
    }, release)
    const tags = new Set(policies.map(policy => policy.tag))
    const commits = trace(() => scene.checkpoint(state), () => {
      const saved = state
      const current = { id: 0, scene, name: scene.spec.name, status: "active" as const, state: saved }
      return {
        name: scene.spec.name, tick: saved.tick, current, scenes: [current], pending: undefined,
        checkpoint: () => scene.checkpoint(saved)
      }
    })

    function publish(frame: Scene.Frame<D>, children?: Effect.Effect<void, E, R>) {
      state = frame.state
      if (commits.active) commits.publish({ tick: state.tick, frames: [{ slot: { scene, id: 0, state }, frame }] })
      observers.publish(state, () => frame.events.map((event, index) => Object.freeze({ tick: state.tick, index, event })))
      if (children || frame.events.some(event => tags.has(event._tag))) {
        match.offer(Effect.gen(function*() {
          if (children) yield* children
          for (const [index, event] of frame.events.entries()) {
            const confirmation = Object.freeze({ instance: 0, tick: frame.state.tick, index })
            for (const policy of policies) {
              if (policy.tag === event._tag) yield* policy.run(frame.state, event, confirmation)
            }
          }
        }))
      }
    }
    return { get state() { return state }, match, observers, commits, publish }
  })
}
