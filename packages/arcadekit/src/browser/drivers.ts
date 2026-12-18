import { batch, interpolate } from "./drawing.js"
import * as Effect from "effect/Effect"
import * as Session from "../Session.js"
import * as Input from "../Input.js"
import type * as Scene from "../Scene.js"
import * as Tick from "../Tick.js"
import type * as Renderer from "./Renderer.js"
import { attach, devices } from "./devices.js"
import { profiles, type Settings, type Command } from "./profiles.js"
import { Trace, type Sample } from "../internal/trace.js"

type Options = Tick.Options & Session.Options
export type Start<Props> = { readonly props: Props } | { readonly checkpoint: string }
type Timing = ReturnType<ReturnType<typeof Tick.driver>["advance"]>

export function single<D extends Scene.Spec, E, R, H, N, F>(
  screen: Renderer.Screen<D, E, R, H, N, F>, start: Start<Scene.Props<D>>, canvas: HTMLCanvasElement, options: Options
) {
  return Effect.gen(function*() {
    const clock = Tick.driver(screen.game.scene.spec.clock, options)
    const assets = screen.load ? yield* screen.load : undefined
    const session = "checkpoint" in start
      ? yield* Session.restore(screen.game, start.checkpoint, options)
      : yield* Session.open(screen.game, start.props, options)
    let current = yield* session.read(s => s).pipe(Effect.orDie)
    let previous = current
    const controls = yield* attach<Scene.InputLayout<D>, Scene.Intent<D>>(
      canvas, (screen.game.scene.spec.input ?? {}) as Scene.InputLayout<D>, screen, options.inputCapacity ?? 256, () => {
        clock.reset()
        session[Trace].probe?.idle()
        previous = current
      }
    )
    const tick = Effect.gen(function*() {
      const { input, commands } = yield* controls.sample
      for (const command of commands) yield* session.send(command)
      const result = yield* session.step(input as Scene.Controls<D>)
      previous = current
      current = result.state
    })
    const { scene, player, read, changes, events, send, checkpoint } = session
    return {
      clock, tick, session, controls,
      handle: { scene, player, read, changes, events, send, checkpoint, input: controls.input, [Trace]: session[Trace] },
      draw(device: Renderer.Device<N>, timing: Timing, now: number, size: Renderer.Size, preview?: Sample) {
        const shown = preview ? preview.scenes[0]!.state as Scene.State<D> : current
        const frame = interpolate(shown, preview ? shown : previous, timing, size)
        device.present([batch(0, screen, screen.adapter.draw, frame, assets)], 0, now)
      }
    }
  })
}

export function composed<S extends Scene.Any, I extends S, E, R, P, H, N, F>(
  screen: Renderer.Stage<S, I, E, R, P, H, N, F>, start: Start<Scene.Props<I["spec"]>>, canvas: HTMLCanvasElement, options: Options
) {
  return Effect.gen(function*() {
    const clock = Tick.driver(screen.game.definition.initial.spec.clock, options)
    const binding = screen.bind?.()
    const game = binding?.game ?? screen.game
    const session = "checkpoint" in start
      ? yield* Session.restore(game, start.checkpoint, options)
      : yield* Session.open(game, start.props, options)
    let current = yield* session.read(s => s).pipe(Effect.orDie)
    let previous = current

    // Layout maps each registered name to a panel typed for that scene's spec.
    const panel = (instance: Session.Instance<S>): Renderer.ScenePanel<S["spec"], S, H, N> =>
      screen.views[instance.name as keyof typeof screen.views] as Renderer.ScenePanel<S["spec"], S, H, N>
    type L = Scene.InputLayout<S["spec"]>
    type A = Scene.Intent<S["spec"]>
    type T = Scene.Transition<S>
    // Conditional children need no up-front registry. An inactive panel can
    // still be configured before its scene enters the tree for the first time.
    const mappings = new Map<S, ReturnType<typeof profiles<L, A, Command<A, T>, T>>>()
    function mappingFor(scene: S) {
      const existing = mappings.get(scene)
      if (existing) return existing
      if (!Object.hasOwn(screen.views, scene.spec.name)) throw new TypeError("Missing view for " + scene.spec.name)
      const view = screen.views[scene.spec.name as keyof typeof screen.views] as Renderer.ScenePanel<S["spec"], S, H, N>
      const install = (next: Input.Controller<L, Command<A, T>>) => {
        if (current.current.status === "active" && current.current.scene === scene) controls.bind(next)
      }
      const mapping = profiles<L, A, Command<A, T>, T>(
        (scene.spec.input ?? {}) as L, view, options.inputCapacity ?? 256, install,
        action => ({ action }), transition => ({ transition })
      )
      mappings.set(scene, mapping)
      return mapping
    }
    const idle = Input.controller({} as L, {})
    const foreground = () => current.current.status === "active" ? mappingFor(current.current.scene as S).controller : idle
    const controls = yield* Effect.acquireRelease(
      Effect.sync(() => devices(canvas, foreground(), () => {
        clock.reset()
        session[Trace].probe?.idle()
        previous = current
      })),
      surface => Effect.sync(() => {
        for (const mapping of mappings.values()) mapping.close()
        surface.dispose()
      })
    )
    function input<U extends S>(scene: U) {
      const mapping = mappingFor(scene)
      return mapping.settings as Settings<Scene.InputLayout<U["spec"]>, Scene.Intent<U["spec"]> | Scene.Intent<Extract<S, Scene.Tree>["spec"]>, T>
    }
    const tick = Effect.gen(function*() {
      const sample = yield* controls.sample
      const focus = current.current
      for (const command of sample.commands) {
        if ("action" in command) {
          let target: Session.Instance<S> | undefined = focus
          while (target && !target.scene.spec.actions?.some(a => a.tag === command.action._tag)) {
            const parentId: number | undefined = target.parentId
            target = current.scenes.find(entry => entry.id === parentId)
          }
          if (target) yield* session.send(target.scene as S, command.action, { instance: target.id })
        } else yield* session.transition(command.transition)
      }
      const result = yield* session.step({ [focus.name]: sample.input } as Session.Inputs<S>)
      previous = current
      current = result.state
      if (focus.id !== current.current.id || focus.status !== current.current.status) controls.bind(foreground())
    })
    const { read, changes, events, send, transition, checkpoint } = session
    return {
      clock, tick, session, controls, handle: { read, changes, events, send, transition, checkpoint, input, [Trace]: session[Trace] },
      draw(device: Renderer.Device<N>, timing: Timing, now: number, size: Renderer.Size, preview?: Sample) {
        const batches: Renderer.Batch<N>[] = []
        // A historical view may only borrow resources from instances still owned by the host.
        const shown = preview && preview.scenes.every(p => current.scenes.some(s => s.id === p.id)) ? preview : current
        for (const entry of shown.scenes as readonly Session.Instance<S>[]) {
          if (entry.status === "sleeping") continue
          const prior = previous.scenes.find(s => s.id === entry.id)
          const from = !preview && entry.status === "active" && prior?.status === "active" ? prior.state : entry.state
          const frame = interpolate<S["spec"]>(entry.state, from, timing, size)
          batches.push(batch(entry.id, panel(entry), screen.adapter.draw, frame, binding?.assets.get(entry.id)))
        }
        device.present(batches, shown.current.id, now)
      }
    }
  })
}
