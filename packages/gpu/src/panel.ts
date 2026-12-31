import * as Context from "effect/Context"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as RcRef from "effect/RcRef"
import * as Scope from "effect/Scope"
import { Node3D } from "arcadekit"
import { Draw2D, type Pictures, Renderer } from "arcadekit/browser"
import type { Configured, Settings } from "./Gpu.js"
import type { Size } from "./types.js"
import { cast, type PictureNode } from "./declare.js"
import { type Card, getReady, type Shared, sharing } from "./device.js"
import { plane } from "./flat.js"
import { Frame } from "./frame.js"
import { linear, rgb } from "./kinds.js"
import { type Gathered, gathering, type Shown, type Said } from "./nodes.js"
import { type Plan, planOf } from "./plan.js"
import { Plane } from "./quads.js"
import { stopwatch } from "./stopwatch.js"

/** What paints the nodes of this package. The program provides it, as `Gpu.layer`. */
export class Gpu3D extends Context.Service<Gpu3D, Renderer.Drawer<Said, Node3D.Pose>>()("@arcadekit/gpu/Gpu3D") {}

/** A logical size, and the pixel ratio of the display once a surface fills its element. */
interface Extent { readonly size: Size; readonly display?: number }

/** The pictures of one canvas, by the keys of the nodes that show them. */
function pictures(card: Card) {
  const held = new Map<string, { readonly plan: Plan; readonly frame: Frame }>()
  return {
    /** Returns whether something was let go of. */
    keep(shown: readonly Shown[]) {
      const drawn = new Map(shown.map(({ key, plan }) => [key, plan]))
      let gone = false
      for (const [key, { plan, frame }] of held) {
        if (drawn.get(key) === plan) continue
        held.delete(key)
        frame.destroy()
        gone = true
      }
      return gone
    },
    prepare(shown: readonly Shown[], screen: Size) {
      return shown.map(({ key, plan, data }) => {
        const ready = card.plans.get(plan)
        if (!ready) throw new TypeError("A picture that is shown was loaded in a scope that has closed, or by another renderer")
        let one = held.get(key)
        if (!one) held.set(key, one = { plan, frame: new Frame(card, plan, ready) })
        one.frame.prepare(data, screen)
        return one.frame
      })
    },
    destroy() {
      for (const { frame } of held.values()) frame.destroy()
      held.clear()
    }
  }
}

/** A canvas on one card. After a loss there is another one. */
function surface(card: Card, canvas: HTMLCanvasElement, context: GPUCanvasContext, { background = 0, pixels = false }: Settings, typefaces: Pictures.Typefaces) {
  const { store, format, encoded, squares } = card, { device } = store
  const watch = stopwatch(device), held = pictures(card)
  const clear = background === "transparent", behind = clear ? 0 : background
  /** Only for a canvas on which nodes have drawn shapes. */
  let flat: Plane | undefined
  context.configure({ device, format, viewFormats: [encoded], alphaMode: clear ? "premultiplied" : "opaque" })
  let shown: readonly (readonly [Frame, number])[] | undefined

  /** Returns whether a picture of the world is another one than before. */
  function compose(frames: readonly Frame[], [width, height]: Size, drawn: boolean) {
    const next = frames.map(frame => [frame, frame.shown.changed] as const)
    const still = shown?.length === next.length && shown.every(([frame, changed], i) => frame === next[i]![0] && changed === next[i]![1])
    const other = canvas.width !== width || canvas.height !== height
    if (!other && !drawn && still) return false
    if (other) {
      canvas.width = width
      canvas.height = height
    }
    const texture = context.getCurrentTexture()
    const open = (as: GPUTextureFormat, [r, g, b]: readonly [number, number, number], loadOp: GPULoadOp) => store.encoder.beginRenderPass({
      label: "canvas", colorAttachments: [{ view: texture.createView({ format: as }), clearValue: [r, g, b, clear ? 0 : 1], loadOp, storeOp: "store" }]
    })
    const pictures = frames.length > 0 || !flat?.any
    if (pictures) {
      const pass = open(encoded, linear(behind), "clear")
      for (const { shown, hard } of frames) store.copy(pass, encoded, shown.view, hard || same(shown.size, [width, height]) ? "hard" : "soft")
      pass.end()
    }
    // The light of a world adds up as light. Shapes blend as on every other canvas of the page, so they see it as it is stored.
    if (flat?.any) {
      const n = rgb(behind), pass = open(format, [(n >> 16) / 255, (n >> 8 & 255) / 255, (n & 255) / 255], pictures ? "load" : "clear")
      flat.draw(pass)
      pass.end()
    }
    shown = next
    return !still
  }

  function paint({ pictures, shapes }: Gathered, size: Size, logical: Size, ratio: number) {
    const gone = held.keep(pictures), frames = held.prepare(pictures, size)
    if (shapes.length) flat ??= new Plane(store, squares, pixels, typefaces)
    const drawn = flat?.prepare(shapes, logical, size, ratio) ?? false
    const makes = frames.flatMap(frame => frame.makes), culls = frames.flatMap(frame => frame.culls)
    if (makes.length || culls.length) {
      const pass = store.encoder.beginComputePass({ label: "rows" })
      for (const make of makes) make.dispatch(pass)
      pass.setPipeline(card.cull.pipeline)
      for (const cull of culls) cull.dispatch(pass)
      pass.end()
    }
    for (const frame of frames) frame.paint()
    const other = compose(frames, size, drawn)
    for (const frame of frames) frame.rest()
    flat?.rest()
    card.rest(gone ? 0 : undefined)
    // A score that changes over a world that stands still says nothing about what the world costs.
    return other || drawn && !frames.length
  }

  return {
    card,
    /** Returns whether what it cost tells how fast this canvas is. */
    present(gathered: Gathered, size: Size, logical: Size, ratio: number) {
      let tells: boolean
      try { tells = paint(gathered, size, logical, ratio) } catch (cause) {
        // Another canvas would send off this half of a picture along with its own.
        store.cancel()
        throw cause
      }
      if (tells) watch.time(() => store.submit())
      else store.submit()
      return tells
    },
    cost: watch.cost,
    destroy() {
      held.destroy()
      flat?.destroy()
      card.rest(0)
      store.submit()
      watch.destroy()
      context.unconfigure()
    }
  }
}
const same = (a: Size, b: Size) => a[0] === b[0] && a[1] === b[1]

/** A canvas on whatever card there is. */
function panel(shared: Shared, canvas: HTMLCanvasElement, settings: Settings) {
  const context = canvas.getContext("webgpu")
  if (!(context instanceof GPUCanvasContext)) throw new Error("The canvas cannot be painted with WebGPU")
  const gather = gathering(shared.plans)
  let current: ReturnType<typeof surface> | undefined
  function physical({ limits }: GPUDevice, { size: [width, height], display }: Extent) {
    let ratio = Renderer.pixelRatio(settings, display)
    const most = limits.maxTextureDimension2D
    // A page can grow an element past what a graphics card can paint. It then gets fewer pixels and the game goes on.
    if (display !== undefined) ratio = Math.min(ratio, most / Math.max(width, height))
    const size = [Math.max(1, Math.round(width * ratio)), Math.max(1, Math.round(height * ratio))] as const
    if (Math.max(...size) > most) throw new RangeError(`The canvas is ${size[0]} by ${size[1]} pixels, and this graphics card paints ${most}`)
    return { size, ratio }
  }
  return {
    present(nodes: readonly Said[], extent: Extent) {
      const { card, failure } = shared
      if (failure) throw failure.cause
      if (current && current.card !== card) {
        current.destroy()
        current = undefined
      }
      // After a loss the game goes on, and the canvas shows it again as soon as there is another device.
      if (!card) return
      current ??= surface(card, canvas, context, settings, shared.typefaces)
      const started = performance.now()
      const { size, ratio } = physical(card.store.device, extent)
      if (!current.present(gather(nodes), size, extent.size, ratio)) return
      settings.sample?.(Math.max(performance.now() - started, current.cost() ?? 0))
    },
    /** A surface whose card is lost stays until the next picture, and what it cost says nothing about the next card. */
    gpuCost: () => current?.card === shared.card ? current?.cost() : undefined,
    destroy() { current?.destroy() }
  }
}

const fail = (cause: unknown) => new Renderer.Unavailable({ backend: "gpu", cause })
const attempt = <A>(evaluate: () => A) => Effect.try({ try: evaluate, catch: fail })

export function builder(settings: Settings): Configured {
  const device = Effect.mapError(RcRef.get(sharing(settings.onError ?? (error => console.error(error)))), fail)
  const games = new WeakSet<Scope.Scope>()
  const open = (canvas: HTMLCanvasElement, initial: Size, fade: number, game: Scope.Scope): Effect.Effect<Renderer.Device<Said>, Renderer.Unavailable, Scope.Scope> =>
    Effect.gen(function*() {
      yield* attempt(() => Renderer.pixelRatio(settings))
      if (fade > 0) return yield* fail(new Error("Crossfades require Canvas.layer"))
      const shared = yield* device
      // The next canvas of the game goes on with it, also when this one is gone by then.
      if (!games.has(game)) {
        games.add(game)
        yield* Scope.provide(device, game)
      }
      const { present, gpuCost } = yield* Effect.acquireRelease(attempt(() => panel(shared, canvas, settings)), panel => Effect.sync(panel.destroy))
      let extent: Extent = { size: initial }
      return {
        present: nodes => present(nodes, extent),
        resize: (size, display) => { extent = { size, display } },
        gpuCost
      }
    })

  const load = (picture: PictureNode) => Effect.gen(function*() {
    const plan = yield* attempt(() => planOf(picture))
    const shared = yield* device
    yield* Effect.addFinalizer(() => Effect.sync(() => {
      shared.plans.delete(plan)
      shared.card?.plans.delete(plan)
    }))
    let card: Card
    do {
      card = yield* Effect.mapError(Deferred.await(shared.next), fail)
      const on = card
      yield* Effect.tryPromise({ try: () => getReady(on, plan), catch: fail })
      // It may have been lost in the meantime.
    } while (shared.card !== card)
    // Only now, or the next device would fail on a picture that this one has refused.
    shared.plans.add(plan)
    return plan
  })

  const place = (_: string, pose: Node3D.Pose, nodes: readonly Said[]): Said => ({ _tag: "Placed", pose, nodes })
  const space = Layer.succeed(Gpu3D, {
    open,
    stage: {
      space: Node3D.space, place,
      // `Gpu.look` names its eye and the picture says what that eye sees, so no node of this package is a camera or a layer.
      camera: (_, __, ___, nodes) => nodes,
      layer: (key, nodes) => place(key, Node3D.space.identity, nodes)
    }
  })
  return { layer: Layer.merge(space, Layer.succeed(Draw2D.Renderer2D, { ...plane, open, opaque: settings.background !== "transparent" })), load: cast(load) }
}
