import * as Effect from "effect/Effect"
import * as Game from "../Game.js"
import type * as Scene from "../Scene.js"
import * as Tick from "../Tick.js"
import * as Canvas from "./Canvas.js"
import { crossfade } from "./crossfade.js"
import { keyboard } from "./keyboard.js"

type Options = Tick.Options & Game.Options
type Timing = ReturnType<ReturnType<typeof Tick.driver>["advance"]>

function interpolate<D extends Scene.Spec>(
  state: Scene.State<D>, previous: Scene.State<D>, timing: Timing
): Canvas.Frame<D> {
  const { alpha, dropped, backlog } = timing
  return {
    ...state, alpha, dropped, backlog,
    lerp: read => {
      const start = read(previous.model)
      return start + alpha * (read(state.model) - start)
    }
  }
}

export function single<D extends Scene.Spec, E, R>(
  screen: Canvas.Screen<D, E, R>, props: Scene.Props<D>, canvas: HTMLCanvasElement, options: Options
) {
  return Effect.gen(function*() {
    const clock = Tick.driver(screen.game.scene.spec.clock, options)
    const session = yield* Game.open(screen.game, props, options)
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
      clock, tick, session, keys, handle: { scene, read, changes, events, send, checkpoint },
      draw(ctx: CanvasRenderingContext2D, timing: Timing) {
        Canvas.render(ctx, screen, interpolate(current, previous, timing))
      }
    }
  })
}

export function composed<S extends Scene.Any, I extends S, E, R, P>(
  screen: Canvas.Stage<S, I, E, R, P>, props: Scene.Props<I["spec"]>, canvas: HTMLCanvasElement, options: Options
) {
  return Effect.gen(function*() {
    const clock = Tick.driver(screen.game.definition.initial.spec.clock, options)
    const binding = screen.bind?.()
    const session = yield* Game.open(binding?.game ?? screen.game, props, options)
    let current = yield* session.read(s => s).pipe(Effect.orDie)
    let previous = current

    const fade = crossfade(canvas, screen.crossfadeMs ?? 0)
    let presented = current.current.id

    // Layout maps each registered name to a panel typed for that scene's spec.
    const panel = (instance: Game.Instance<S>): Canvas.ScenePanel<S["spec"], S> =>
      screen.views[instance.name as keyof typeof screen.views] as Canvas.ScenePanel<S["spec"], S>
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
    const { read, changes, events, send, transition } = session
    return {
      clock, tick, session, keys, handle: { read, changes, events, send, transition },
      draw(ctx: CanvasRenderingContext2D, timing: Timing, now: number) {
        if (presented !== current.current.id) fade.capture(now)
        presented = current.current.id
        ctx.clearRect(0, 0, ...screen.size)
        for (const entry of current.scenes) {
          if (entry.status === "sleeping") continue
          const prior = previous.scenes.find(s => s.id === entry.id)
          const from = entry.status === "active" && prior?.status === "active" ? prior.state : entry.state
          const frame = interpolate<S["spec"]>(entry.state, from, timing)
          const values = binding?.assets.get(entry.id)
          Canvas.paint(ctx, panel(entry), values ? Object.assign(frame, { assets: values }) : frame)
        }
        fade.blend(ctx, now)
      }
    }
  })
}
