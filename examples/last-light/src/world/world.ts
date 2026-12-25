import { Effect } from "effect"
import { Renderer } from "arcadekit/browser"
import { Quality } from "arcadekit/quality"
import type { Course } from "../road/courses.ts"
import { engine, type Engine } from "./engine.ts"
import { connect, type Toolkit } from "./gpu.ts"
import type { SceneState } from "./scene.ts"

interface Node {
  readonly key: string
  readonly state: SceneState
}

/** The whole vocabulary of this renderer: a view describes one moment of a ride, and the engine draws it. */
const draw = {
  ride: (key: string, state: SceneState): Node => ({ key, state })
}
export type Draw = typeof draw

const unavailable = (cause: unknown) => new Renderer.Unavailable({ backend: "webgpu", cause })
/** Draw no more pixels than a full HD picture has, whatever the size of the window. */
const budget = 1920 * 1080

/**
 * The picture of a ride, on a device of its own.
 *
 * A course is a few hundred megabytes of land, shade and pictures, so it is loaded ahead of the ride by the game and
 * not by the view that shows it. Each course gets a fresh device. Letting go of the old device frees all it held.
 */
export const makeWorld = Effect.gen(function* () {
  let current: { readonly kit: Toolkit; readonly engine: Engine } | undefined
  let failure: Renderer.Unavailable | undefined
  let share = 0
  const contexts = new Map<HTMLCanvasElement, GPUCanvasContext>()
  const quality = Quality.adaptive({ scales: [0.6, 0.7, 0.8, 0.9, 1], window: 24, budgetMs: 21 })
  const scope = yield* Effect.scope

  const drop = Effect.sync(() => {
    const last = current
    current = undefined
    last?.kit.device.destroy()
  })
  yield* Effect.addFinalizer(() => drop)

  const claim = (canvas: HTMLCanvasElement, device: GPUDevice) => {
    const context = canvas.getContext("webgpu")
    if (!context) throw new Error("This canvas already belongs to another renderer")
    context.configure({ device, format: navigator.gpu.getPreferredCanvasFormat(), alphaMode: "opaque" })
    contexts.set(canvas, context)
  }

  function load(course: Course): Effect.Effect<void, Renderer.Unavailable> {
    return Effect.gen(function* () {
      if (current?.engine.course === course) return
      share = 0
      const kit = yield* Effect.tryPromise({ try: connect, catch: unavailable })
      const made = yield* Effect.tryPromise({
        try: () => engine(kit, course, navigator.gpu.getPreferredCanvasFormat(), done => { share = done }),
        catch: unavailable
      }).pipe(Effect.onError(() => Effect.sync(() => kit.device.destroy())))
      yield* drop
      current = { kit, engine: made }
      for (const canvas of contexts.keys()) claim(canvas, kit.device)
      yield* Effect.forkIn(watch(kit, course), scope)
    })
  }

  /** The browser may take a device away at any time. Build the same course again, and let the ride go on. */
  const watch = (kit: Toolkit, course: Course): Effect.Effect<void> =>
    Effect.gen(function* () {
      yield* Effect.promise(() => kit.device.lost)
      if (current?.kit !== kit) return
      current = undefined
      yield* load(course)
    }).pipe(Effect.catch(error => Effect.sync(() => { failure = error })))

  const renderer = Renderer.define<Draw, Node, Renderer.Unavailable>({
    draw,
    open: canvas =>
      Effect.acquireRelease(
        Effect.try({
          try: (): Renderer.Device<Node> => {
            // Before the first course is there, the canvas still belongs to this renderer.
            if (current) claim(canvas, current.kit.device)
            else contexts.set(canvas, canvas.getContext("webgpu")!)
            return {
              present(batches, _foreground, time) {
                if (failure) throw failure
                const state = batches[0]?.nodes[0]?.state
                const context = contexts.get(canvas)
                if (!current || !context || !state || current.engine.course !== state.course) return
                const ratio = Math.min(devicePixelRatio, 2)
                const width = Math.max(2, Math.round(canvas.clientWidth * ratio))
                const height = Math.max(2, Math.round(canvas.clientHeight * ratio))
                if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height })
                const full = Math.min(1, Math.sqrt(budget / (width * height)))
                current.engine.draw(context, state, time / 1000, width, height, full * quality.resolution())
              }
            }
          },
          catch: unavailable
        }),
        () => Effect.sync(() => { contexts.delete(canvas) })
      )
  })

  return { renderer, load, quality, progress: () => share }
})
export type World = Effect.Success<typeof makeWorld>
