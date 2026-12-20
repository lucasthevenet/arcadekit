import { sameScene } from "../internal/settings.js"
import { openMatch } from "../internal/match.js"
import { bind } from "./layout.js"
import { batch, interpolate } from "./drawing.js"
import * as Effect from "effect/Effect"
import * as Session from "../Session.js"
import * as Input from "../Input.js"
import type * as Scene from "../Scene.js"
import * as Tick from "../Tick.js"
import type * as Renderer from "./Renderer.js"
import { attach, devices } from "./devices.js"
import { profiles, type Settings } from "./profiles.js"
import { instanceInputs, type Samples } from "../internal/inputs.js"
import { Trace, type Sample } from "../internal/trace.js"

type Options = Tick.Options & Session.Options
export type Start<Props> = { readonly props: Props } | { readonly checkpoint: string }
type Timing = ReturnType<ReturnType<typeof Tick.driver>["advance"]>

export function single<D extends Scene.Spec, E, R, H, N, F>(
  screen: Renderer.Screen<D, E, R, H, N, F>, start: Start<Scene.Props<D>>, canvas: HTMLCanvasElement, options: Options
) {
  return Effect.gen(function*() {
    const clock = Tick.driver(screen.scene.spec.clock, options)
    const assets = screen.load ? yield* screen.load : undefined
    const session = "checkpoint" in start
      ? yield* Session.restore<Scene.Scene<D>>(screen.scene as Scene.Scene<D> & Scene.Runnable<Scene.Scene<D>>, start.checkpoint, options)
      : yield* Session.open<Scene.Scene<D>>(screen.scene as Scene.Scene<D> & Scene.Runnable<Scene.Scene<D>>, start.props, options)
    let current = yield* session.read(s => s).pipe(Effect.orDie)
    let previous = current
    const controls = yield* attach<Scene.InputLayout<D>, Scene.Intent<D>>(
      canvas, (screen.scene.spec.input ?? Input.empty) as Scene.InputLayout<D>, screen, options.inputCapacity ?? 256, () => {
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
    const mappings = new Map<object, ReturnType<typeof profiles<L, A, A>>>()
    function mappingFor(scene: S) {
      const existing = mappings.get(scene.step)
      if (existing) return existing
      const install = (next: Input.Controller<L, A>) => {
        const focus = current.current
        if (focus.status === "active" && sameScene(focus.scene, scene)) installController(next)
      }
      const mapping = profiles<L, A, A>(
        (scene.spec.input ?? Input.empty) as L, {}, options.inputCapacity ?? 256, install, message => message
      )
      mappings.set(scene.step, mapping)
      return mapping
    }
    const idle = Input.controller(Input.empty as L, {})
    function foreground() {
      const focus = current.current
      if (focus.status !== "active") return idle
      const mapping = mappingFor(focus.scene as S)
      mapping.setDefaults(binding.profile(focus.id))
      return mapping.controller
    }
    let installed = foreground()
    function installController(next: Input.Controller<L, A>, reset = false) {
      if (!reset && next === installed) return
      controls.bind(next)
      installed = next
    }
    const controls = yield* Effect.acquireRelease(
      Effect.sync(() => devices(canvas, installed, () => {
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
      return mapping.settings as Settings<Scene.InputLayout<U["spec"]>, Scene.Intent<U["spec"]> | Scene.Intent<Extract<S, Scene.Tree>["spec"]>>
    }
    const tick = Effect.gen(function*() {
      const sample = yield* controls.sample
      const focus = current.current
      for (const message of sample.commands) {
        let target: Session.Instance<S> | undefined = focus
        while (target && !target.scene.spec.messages?.some(a => a.tag === message._tag)) {
          const parentId: number | undefined = target.parentId
          target = current.scenes.find(entry => entry.id === parentId)
        }
        if (target) yield* session.send(target.scene as S, message, { instance: target.id })
      }
      const inputs: Samples = { [instanceInputs]: new Map([[focus.id, sample.input]]) }
      const result = yield* session.step(inputs as Session.Inputs<S>)
      previous = current
      current = result.state
      if (focus.id !== current.current.id || focus.status !== current.current.status) installController(foreground(), true)
    })
    const { read, changes, events, send, checkpoint } = session
    return {
      clock, tick, session, controls, handle: { read, changes, events, send, checkpoint, input, [Trace]: session[Trace] },
      draw: Effect.fnUntraced(function*(device: Renderer.Device<N>, timing: Timing, now: number, size: Renderer.Size, preview?: Sample) {
        const batches: Renderer.Batch<N>[] = []
        // A historical view may only borrow resources from instances still owned by the host.
        const shown = preview && preview.scenes.every(p => current.scenes.some(s => s.id === p.id)) ? preview : current
        yield* binding.paint(shown.scenes as readonly Session.Instance<S>[], batches, !!preview, entry => {
          const prior = previous.scenes.find(s => s.id === entry.id)
          const from = !preview && entry.status === "active" && prior?.status === "active" ? prior.state : entry.state
          return interpolate<S["spec"]>(entry.state, from, timing, size)
        })
        if (!preview) installController(foreground())
        device.present(batches, shown.current.id, now)
      })
    }
  })
}
