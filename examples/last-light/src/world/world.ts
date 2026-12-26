import { Effect } from "effect"
import { Renderer } from "arcadekit/browser"
import type { Course } from "../road/courses.ts"
import { engine, type Engine } from "./engine.ts"
import { connect, type Toolkit } from "./gpu.ts"
import { pixels } from "./pixels.ts"
import type { Moving } from "./scene.ts"

/** The key is that of the view and of the match it shows, so a new ride has a new one. */
interface Node {
  readonly key: string
  readonly state: Moving
}

/** A course that is ready to be drawn, on the device that holds it. */
interface Stage {
  readonly kit: Toolkit
  readonly engine: Engine
}

/** The whole vocabulary of this renderer: a view describes one moment of a ride, and the engine draws it. */
const draw = {
  ride: (key: string, state: Moving): Node => ({ key, state })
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
 * The old course stays in the picture until the first ride on the new one is drawn.
 */
export const makeWorld = Effect.gen(function* () {
  let current: Stage | undefined
  let waiting: Stage | undefined
  let failure: Renderer.Unavailable | undefined
  let share = 0
  const contexts = new Map<HTMLCanvasElement, GPUCanvasContext>()
  const quality = pixels({ scales: [0.6, 0.7, 0.8, 0.9, 1], slow: 22.5, smooth: 18 })
  const scope = yield* Effect.scope

  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      const held = [current, waiting]
      current = waiting = undefined
      for (const stage of held) stage?.kit.device.destroy()
    })
  )

  const claim = (canvas: HTMLCanvasElement, device: GPUDevice) => {
    const context = canvas.getContext("webgpu")
    if (!context) throw new Error("This canvas already belongs to another renderer")
    context.configure({ device, format: navigator.gpu.getPreferredCanvasFormat(), alphaMode: "opaque" })
    contexts.set(canvas, context)
  }

  function load(course: Course): Effect.Effect<void, Renderer.Unavailable> {
    return Effect.gen(function* () {
      if ((waiting ?? current)?.engine.course === course) return
      share = 0
      waiting?.kit.device.destroy()
      waiting = undefined
      if (current?.engine.course === course) return
      const kit = yield* Effect.tryPromise({ try: connect, catch: unavailable })
      const made = yield* Effect.tryPromise({
        try: signal =>
          engine(kit, course, navigator.gpu.getPreferredCanvasFormat(), done => {
            // Nobody waits for this course any more, so its next step need not be made.
            signal.throwIfAborted()
            share = done
          }),
        catch: unavailable
      }).pipe(Effect.onError(() => Effect.sync(() => kit.device.destroy())))
      waiting = { kit, engine: made }
      yield* Effect.forkIn(watch(kit, course), scope)
    })
  }

  /** What draws this course. The first picture of a new course takes the canvases over from the old one. */
  function stage(course: Course) {
    if (waiting?.engine.course === course) {
      const old = current
      current = waiting
      waiting = undefined
      for (const canvas of contexts.keys()) claim(canvas, current.kit.device)
      old?.kit.device.destroy()
    }
    return current?.engine.course === course ? current : undefined
  }

  /** The browser may take a device away at any time. Build the same course again, and let the ride go on. */
  const watch = (kit: Toolkit, course: Course): Effect.Effect<void> =>
    Effect.gen(function* () {
      yield* Effect.promise(() => kit.device.lost)
      if (current?.kit !== kit && waiting?.kit !== kit) return
      if (current?.kit === kit) current = undefined
      else waiting = undefined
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
            let [width, height] = [canvas.width, canvas.height]
            return {
              resize([across, down], ratio) {
                const dense = Math.min(ratio, 2)
                width = Math.max(2, Math.round(across * dense))
                height = Math.max(2, Math.round(down * dense))
              },
              present([node], _foreground, time) {
                if (failure) throw failure
                const shown = node && stage(node.state.course)
                const context = contexts.get(canvas)
                if (!shown || !context) return
                // A new size empties the canvas, so it waits for the picture that fills it.
                if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height })
                const full = Math.min(1, Math.sqrt(budget / (width * height)))
                const state = { ...node.state, ride: node.key }
                shown.engine.draw(context, state, time / 1000, width, height, full * quality.resolution())
              }
            }
          },
          catch: unavailable
        }),
        () => Effect.sync(() => { contexts.delete(canvas) })
      )
  })

  /** Who has fallen in the last picture, and how his body does. */
  const fallen = () => current?.engine.fallen() ?? { player: null, rival: null }
  return { renderer, load, quality, fallen, progress: () => share }
})
export type World = Effect.Success<typeof makeWorld>
