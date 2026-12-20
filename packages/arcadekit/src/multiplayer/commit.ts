import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Scope from "effect/Scope"
import type * as Scene from "../Scene.js"
import { commands, type Commands } from "../internal/commands.js"
import { layoutOf, type Completed } from "../internal/keyed.js"
import { resources, settings, sameScene, type Settings } from "../internal/settings.js"

interface Live {
  readonly id: number
  readonly scene: Scene.Any
  readonly config: Settings
  scope?: Scope.Closeable
  requests?: Commands
}

function reply(): never {
  throw new TypeError("Handle command replies in the local parent of a network scene")
}

/** Only the authority owns live instances. Prediction can replace a whole pending
 * suffix without opening a scope, starting a subscription or dispatching a command. */
export function authority<E, R>(root: Scene.Any, config: Settings) {
  return Effect.gen(function*() {
    const owner = yield* Scope.fork(yield* Effect.scope)
    const context = yield* Effect.context<R>()
    const live = new Map<symbol, Live>()
    const rootId = Symbol()
    let next = 0
    function commit<D extends Scene.Spec>(state: Scene.State<D>, rootFrame?: Scene.Frame<D>, completed?: Completed) {
      const retained = new Set<symbol>()
      const effects: Effect.Effect<void, unknown, unknown>[] = []
      const jobs: Effect.Effect<void, E, R>[] = []
      function visit(key: symbol, scene: Scene.Any, value: { readonly tick: number }, parent?: Settings) {
        retained.add(key)
        let instance = live.get(key)
        const entered = !instance
        if (!instance) {
          instance = { id: next++, scene, config: parent ? settings(scene, parent) : config }
          live.set(key, instance)
        }
        const current = instance
        const layout = layoutOf(value)
        if (layout) for (const { binding, instances } of layout.values()) {
          for (const child of instances.values()) visit(child.identity, binding.scene, child.state, current.config)
        }
        const frame = key === rootId ? rootFrame : completed?.get(key)
        const prepare = entered && current.config.preparations.some(p => p.phase === "resources" && sameScene(p.scene, scene))
        const dispatch = (entered || frame) && (current.requests || scene.subscriptions || frame?.commands?.length)
        if (prepare || dispatch) {
          effects.push(Effect.gen(function*() {
            const scope = current.scope ??= yield* Scope.fork(owner)
            if (prepare) yield* resources(scene, current.config, value, current.id).pipe(Scope.provide(scope))
            if (dispatch) {
              const requests = current.requests ??= yield* commands(scene, reply).pipe(Scope.provide(scope))
              yield* requests.commit(value, frame)
            }
          }))
        }
      }
      visit(rootId, root, state)
      // A final event belongs to the old generation even when the parent
      // removed or replaced the instance on the same tick.
      if (completed) for (const [key, frame] of completed) {
        const instance = live.get(key)
        if (!instance) continue
        for (const policy of instance.config.policies) {
          if (!sameScene(policy.scene, instance.scene)) continue
          for (const [index, event] of frame.events.entries()) {
            if (event._tag === policy.tag) {
              const confirmation = { instance: instance.id, tick: state.tick, index }
              jobs.push(Effect.suspend(() => policy.run(frame.state as never, event as never, confirmation) as Effect.Effect<void, E, R>))
            }
          }
        }
      }
      for (const [key, instance] of live) {
        if (retained.has(key)) continue
        live.delete(key)
        if (instance.scope) {
          instance.requests?.detach()
          effects.push(Scope.close(instance.scope, Exit.void))
        }
      }
      return {
        policies: jobs.length ? Effect.forEach(jobs, job => job, { discard: true }) : undefined,
        apply: effects.length ? Effect.forEach(effects, effect => effect, { discard: true }).pipe(
          Effect.provideContext(context as import("effect/Context").Context<unknown>)
        ) : Effect.void
      }
    }
    return { commit, close: Scope.close(owner, Exit.void) }
  })
}
