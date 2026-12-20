import * as Option from "effect/Option"
import { openMatch } from "../internal/match.js"
import { bind } from "./layout.js"
import { batch, interpolate } from "./drawing.js"
import * as Effect from "effect/Effect"
import * as Session from "../Session.js"
import * as Input from "../Input.js"
import type * as Scene from "../Scene.js"
import * as Tick from "../Tick.js"
import type * as Renderer from "./Renderer.js"
import { attach, devices, live } from "./devices.js"
import { instanceInputs, type Samples } from "../internal/inputs.js"
import { Trace, type Sample } from "../internal/trace.js"

type Options = Tick.Options & Session.Options
export type Start<Props> = { readonly props: Props } | { readonly checkpoint: string }
type Timing = ReturnType<ReturnType<typeof Tick.driver>["advance"]>

function profiles<D extends Scene.Spec>(view: Renderer.Controls<D>, state: Scene.State<D>) {
  return typeof view.profiles === "function" ? view.profiles(state) : view.profiles ?? []
}

export function single<D extends Scene.Spec, E, R, H, N, F>(
  screen: Renderer.Screen<D, E, R, H, N, F>, start: Start<Scene.Props<D>>, canvas: HTMLCanvasElement, options: Options
) {
  return Effect.gen(function*() {
    const clock = Tick.driver(screen.scene.spec.clock, options)
    const assets = screen.load ? yield* screen.load : undefined
    const session = ("checkpoint" in start
      ? yield* Session.restore<Scene.Scene<D>>(screen.scene as Scene.Scene<D> & Scene.Runnable<Scene.Scene<D>>, start.checkpoint, options)
      : yield* Session.open<Scene.Scene<D>>(screen.scene as Scene.Scene<D> & Scene.Runnable<Scene.Scene<D>>, start.props, options)) as Session.Session<D>
    let current = yield* session.read(s => s).pipe(Effect.orDie)
    let previous = current
    const controls = yield* attach<Scene.InputLayout<D>, Scene.Intent<D>>(
      canvas, (screen.scene.spec.input ?? Input.empty) as Scene.InputLayout<D>, profiles(screen, current), options.inputCapacity ?? 256, () => {
        clock.reset()
        session[Trace].probe?.idle()
        previous = current
      }, session.players.length
    )
    const tick = Effect.gen(function*() {
      controls.select(profiles(screen, current))
      const samples = yield* controls.sample
      for (const [slot, sample] of samples.entries()) {
        for (const command of sample.commands) {
          if (screen.scene.spec.messages?.some(type => type.tag === command._tag && type.source === "player")) {
            yield* session.players[slot]!.send(command as never)
          } else yield* session.send(command)
        }
      }
      const result = yield* session.step(samples.map(({ input }) => ({ input: input as Scene.Controls<D>, commands: [] })))
      previous = current
      current = result.state
    })
    const { scene, player, read, changes, events, send, checkpoint } = session
    return {
      clock, tick, session, controls,
      handle: { scene, player, players: session.players, read, changes, events, send, checkpoint, [Trace]: session[Trace] },
      draw: Effect.fnUntraced(function*(device: Renderer.Device<N>, timing: Timing, now: number, size: Renderer.Size, preview?: Sample) {
        const shown = preview ? preview.scenes[0]!.state as Scene.State<D> : current
        const frame = interpolate(shown, preview ? shown : previous, timing, size)
        device.present([batch(0, screen, screen.adapter.draw, frame, assets)], 0, now)
      })
    }
  })
}

export function composed<S extends Scene.Any, I extends S, E, R, P, H, N, F>(
  screen: Renderer.Stage<S, I, E, R, P, H, N, F>, start: Start<Scene.Props<I["spec"]>>, canvas: HTMLCanvasElement,
  options: Options, size: () => Renderer.Size
) {
  return Effect.gen(function*() {
    const clock = Tick.driver(screen.scene.spec.clock, options)
    const binding = bind(screen, size)
    const session = yield* openMatch<S, I, E, R, P>(screen.scene, start, options, binding.prepare)
    let current = yield* session.read(s => s).pipe(Effect.orDie)
    let previous = current

    type L = Scene.InputLayout<S["spec"]>
    type A = Scene.Intent<S["spec"]>
    const bus = Option.getOrElse(yield* Effect.serviceOption(Input.Devices), () => live(canvas.ownerDocument.defaultView!))
    function foreground() {
      const focus = current.current
      return focus.status === "active" ? profiles<S["spec"]>(binding.profile(focus.id), focus.state) : []
    }
    function create() {
      const focus = current.current
      return Input.controllers<L, A>((focus.scene.spec.input ?? Input.empty) as L, foreground(), {
        players: focus.state.players.length, inputCapacity: options.inputCapacity ?? 256
      })
    }
    const controls = yield* Effect.acquireRelease(
      Effect.sync(() => devices(canvas, create(), () => {
        clock.reset()
        session[Trace].probe?.idle()
        previous = current
      }, bus)),
      surface => Effect.sync(surface.dispose)
    )
    const tick = Effect.gen(function*() {
      controls.select(foreground())
      const samples = yield* controls.sample
      const focus = current.current
      for (const [slot, sample] of samples.entries()) for (const message of sample.commands) {
        let target: Session.Instance<S> | undefined = focus
        while (target && !target.scene.spec.messages?.some(a => a.tag === message._tag)) {
          const parentId: number | undefined = target.parentId
          target = current.scenes.find(entry => entry.id === parentId)
        }
        if (!target) throw new TypeError("Unknown profile command " + message._tag)
        if (target.scene.spec.messages?.find(m => m.tag === message._tag)?.source === "player") {
          yield* session.player(target.scene as S, { instance: target.id, slot }).send(message as never)
        } else yield* session.send(target.scene as S, message, { instance: target.id })
      }
      const inputs: Samples = { [instanceInputs]: new Map([[focus.id, samples.map(({ input }) => ({ input, commands: [] }))]]) }
      const result = yield* session.step(inputs as Session.Inputs<S>)
      previous = current
      current = result.state
      if (focus.id !== current.current.id || focus.status !== current.current.status) controls.bind(create())
    })
    const { read, changes, events, send, checkpoint } = session
    return {
      clock, tick, session, controls, handle: { read, changes, events, send, checkpoint, [Trace]: session[Trace] },
      draw: Effect.fnUntraced(function*(device: Renderer.Device<N>, timing: Timing, now: number, size: Renderer.Size, preview?: Sample) {
        const batches: Renderer.Batch<N>[] = []
        // A historical view may only borrow resources from instances still owned by the host.
        const shown = preview && preview.scenes.every(p => current.scenes.some(s => s.id === p.id)) ? preview : current
        yield* binding.paint(shown.scenes as readonly Session.Instance<S>[], batches, !!preview, entry => {
          const prior = previous.scenes.find(s => s.id === entry.id)
          const from = !preview && entry.status === "active" && prior?.status === "active" ? prior.state : entry.state
          return interpolate<S["spec"]>(entry.state, from, timing, size)
        })
        if (!preview) controls.select(foreground())
        device.present(batches, shown.current.id, now)
      })
    }
  })
}
