import { Effect } from "effect"
import type { TypeLambda } from "effect/HKT"
import { Mount, type View } from "effect/ui"
import { Html } from "effect/ui/html"
import type * as Scene from "../Scene.js"
import type * as Input from "../Input.js"
import * as Presentation from "../ui/Presentation.js"
import { attach } from "./devices.js"
import { CanvasUnavailable } from "./Canvas.js"
import { checkSize, type Size } from "./Renderer.js"

export type Screen<L extends Scene.Any, R> = Presentation.Screen<"browser", L, R, Html.Elements>
export type Drawing<D extends Scene.Spec> = (ctx: CanvasRenderingContext2D, frame: Scene.State<D>) => void
export interface Options<A> extends Input.Profile<{}, A> {
  readonly size?: Size
  readonly label?: string
}

interface Viewport extends TypeLambda {
  readonly type: this["Target"] extends infer D extends Scene.Spec ?
    (draw: Drawing<D>, options?: Options<Scene.Intent<D>>) => View.Content<Scene.Intent<D>, Presentation.Frames> : never
}

/**
 * Complete a scene with HTML and a scoped Canvas viewport. Drawing reads the
 * latest committed frame. Simulation time belongs to the session.
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export const scene = Presentation.host<Viewport>()("browser", Html.component, (h, snapshot) =>
  (draw: Drawing<Scene.Spec>, options: Options<unknown> = {}) => {
    const size = options.size ?? [800, 360]
    checkSize(size)
    const Draw = Mount.make("arcadekit/viewport/" + snapshot.id, {}, (canvas: HTMLCanvasElement) =>
      Effect.gen(function*() {
        const frames = yield* Presentation.Frames
        const ctx = canvas.getContext("2d")
        const win = canvas.ownerDocument.defaultView
        if (!ctx || !win) return yield* Effect.die(new CanvasUnavailable())
        const controls = yield* attach(canvas, {}, options, 256, () => {})
        const next = Effect.callback<void>(resume => {
          const id = win.requestAnimationFrame(() => resume(Effect.void))
          return Effect.sync(() => win.cancelAnimationFrame(id))
        })
        return yield* Effect.forever(Effect.gen(function*() {
          const state = frames.read(snapshot.id) as Scene.State<Scene.Spec> | undefined
          if (state && !canvas.ownerDocument.hidden) {
            const sample = yield* controls.sample
            for (const action of sample.commands) frames.send(snapshot.id, action)
            draw(ctx, state)
          }
          yield* next
        }).pipe(Effect.orDie))
      }))
    return h.canvas.attrs({
      width: String(size[0]), height: String(size[1]),
      "aria-label": options.label ?? snapshot.logic.spec.name,
      "data-instance": String(snapshot.id)
    }).onMount(Draw())
  })
