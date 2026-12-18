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

function interpolate<D extends Scene.Spec>(
  state: Scene.State<D>, previous: Scene.State<D>, timing: Timing, size: Renderer.Size
): Renderer.Frame<D> {
  const { alpha, dropped, backlog } = timing
  return {
    ...state, size, alpha, dropped, backlog,
    lerp: read => {
      const start = read(previous.model)
      return start + alpha * (read(state.model) - start)
    }
  }
}

function batch<D extends Scene.Spec, H, N>(
  id: number, panel: Renderer.Panel<D, H, N>, draw: H, frame: Renderer.Frame<D>, assets: unknown
): Renderer.Batch<N> {
  const output = panel.view(draw, assets ? Object.assign(frame, { assets }) : frame)
  return { id, nodes: Array.isArray(output) ? output : [output as N] }
}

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
    const mappings = new Map(game.definition.scenes.map(scene => {
      const view = screen.views[scene.spec.name as keyof typeof screen.views] as Renderer.ScenePanel<S["spec"], S, H, N>
      const install = (next: Input.Controller<L, Command<A, T>>) => {
        if (current.current.status === "active" && current.current.scene === scene) controls.bind(next)
      }
      return [scene, profiles<L, A, Command<A, T>, T>(
        (scene.spec.input ?? {}) as L, view, options.inputCapacity ?? 256, install,
        action => ({ action }), transition => ({ transition })
      )]
    }))
    const idle = Input.controller({} as L, {})
    const foreground = () => current.current.status === "active" ? mappings.get(current.current.scene as S)!.controller : idle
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
      const mapping = mappings.get(scene)
      if (!mapping) throw new TypeError("Expected a registered scene")
      return mapping.settings as Settings<Scene.InputLayout<U["spec"]>, Scene.Intent<U["spec"]>, T>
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
