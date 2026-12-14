import * as Effect from "effect/Effect"
import * as Game from "../Game.js"
import type * as Scene from "../Scene.js"
import * as Tick from "../Tick.js"
import type * as Renderer from "./Renderer.js"
import { keyboard } from "./keyboard.js"
import { Trace, type Sample } from "../internal/trace.js"

type Options = Tick.Options & Game.Options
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
      ? yield* Game.restore(screen.game, start.checkpoint, options)
      : yield* Game.open(screen.game, start.props, options)
    let current = yield* session.read(s => s).pipe(Effect.orDie)
    let previous = current
    const keys = yield* Effect.acquireRelease(
      Effect.sync(() => keyboard<D>(canvas, screen, options.inputCapacity ?? 256, () => {
        clock.reset()
        previous = current
      })),
      keys => Effect.sync(keys.dispose)
    )
    const tick = Effect.gen(function*() {
      if (keys.overflow) return yield* Effect.fail(new Game.InputFull())
      for (const key of keys.pending.splice(0)) if ("action" in key) yield* session.send(key.action)
      const result = yield* session.step(keys.sample())
      previous = current
      current = result.state
    })
    const { scene, read, changes, events, send, checkpoint } = session
    return {
      clock, tick, session, keys, handle: { scene, read, changes, events, send, checkpoint, [Trace]: session[Trace] },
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
      ? yield* Game.restore(game, start.checkpoint, options)
      : yield* Game.open(game, start.props, options)
    let current = yield* session.read(s => s).pipe(Effect.orDie)
    let previous = current

    // Layout maps each registered name to a panel typed for that scene's spec.
    const panel = (instance: Game.Instance<S>): Renderer.ScenePanel<S["spec"], S, H, N> =>
      screen.views[instance.name as keyof typeof screen.views] as Renderer.ScenePanel<S["spec"], S, H, N>
    const controls = () => current.current.status === "active" ? panel(current.current) : {}
    const keys = yield* Effect.acquireRelease(
      Effect.sync(() => keyboard<S["spec"], Scene.Transition<S>>(canvas, controls(), options.inputCapacity ?? 256, () => {
        clock.reset()
        previous = current
      })),
      keys => Effect.sync(keys.dispose)
    )
    const tick = Effect.gen(function*() {
      if (keys.overflow) return yield* Effect.fail(new Game.InputFull())
      const focus = current.current
      for (const key of keys.pending.splice(0)) {
        if ("action" in key) yield* session.send(focus.scene as S, key.action)
        else yield* session.transition(key.transition)
      }
      const result = yield* session.step({ [focus.name]: keys.sample() } as Game.Inputs<S>)
      previous = current
      current = result.state
      if (focus.id !== current.current.id || focus.status !== current.current.status) keys.bind(controls())
    })
    const { read, changes, events, send, transition, checkpoint } = session
    return {
      clock, tick, session, keys, handle: { read, changes, events, send, transition, checkpoint, [Trace]: session[Trace] },
      draw(device: Renderer.Device<N>, timing: Timing, now: number, size: Renderer.Size, preview?: Sample) {
        const batches: Renderer.Batch<N>[] = []
        // A historical view may only borrow resources from instances still owned by the host.
        const shown = preview && preview.scenes.every(p => current.scenes.some(s => s.id === p.id)) ? preview : current
        for (const entry of shown.scenes as readonly Game.Instance<S>[]) {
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
