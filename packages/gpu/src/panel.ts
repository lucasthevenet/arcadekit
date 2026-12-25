import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as RcRef from "effect/RcRef"
import type * as Scope from "effect/Scope"
import { Renderer, Retained } from "arcadekit/browser"
import type { Builder, Settings } from "./Gpu.js"
import type { Data, Draw, Moment, Node, Size } from "./types.js"
import { cast, type PictureNode } from "./declare.js"
import { type Card, getReady, type Shared, sharing } from "./device.js"
import { Frame } from "./frame.js"
import { linear, type Values } from "./kinds.js"
import { type Plan, planOf } from "./plan.js"
import { stopwatch } from "./stopwatch.js"

/** What stands behind a `Shot` and a `Node`. */
interface ShotNode { readonly plan: Plan; readonly give: (at: Moment) => Data<unknown> }
interface ShownNode { readonly key: string; readonly shot: ShotNode }
/** A logical size, and the pixel ratio of the display once a panel fills its element. */
interface Extent { readonly size: Size; readonly display?: number }

/** The pictures of one scene, by the keys of their nodes. */
function layer(card: Card) {
  const held = new Map<string, { readonly plan: Plan; readonly frame: Frame }>()
  return {
    /** Returns whether something was let go of. */
    keep(nodes: readonly ShownNode[]) {
      const drawn = new Map(nodes.map(node => [node.key, node.shot.plan]))
      const twice = nodes.find((node, i) => nodes.findIndex(one => one.key === node.key) < i)
      if (twice) throw new TypeError(`Two nodes have the key ${JSON.stringify(twice.key)}`)
      let gone = false
      for (const [key, { plan, frame }] of held) {
        if (drawn.get(key) === plan) continue
        held.delete(key)
        frame.destroy()
        gone = true
      }
      return gone
    },
    prepare(nodes: readonly ShownNode[], screen: Size) {
      return nodes.map(({ key, shot: { plan, give } }) => {
        const ready = card.plans.get(plan)
        if (!ready) {
          throw new TypeError(`The picture of ${JSON.stringify(key)} was loaded in a scope that has closed, or by another renderer`)
        }
        let one = held.get(key)
        if (!one) held.set(key, one = { plan, frame: new Frame(card, plan, ready) })
        one.frame.prepare(cast<Values>(give({ screen })), screen)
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
function surface(card: Card, canvas: HTMLCanvasElement, context: GPUCanvasContext, background: number) {
  const { store, format, encoded } = card, { device } = store
  const watch = stopwatch(device), layers = Retained.layers<ShownNode, ReturnType<typeof layer>>(() => layer(card))
  const [r, g, b] = linear(background)
  context.configure({ device, format, viewFormats: [encoded], alphaMode: "opaque" })
  /** What the canvas shows. */
  let shown: readonly (readonly [Frame, number])[] | undefined

  function compose(frames: readonly Frame[], [width, height]: Size) {
    const next = frames.map(frame => [frame, frame.shown.changed] as const), other = canvas.width !== width || canvas.height !== height
    if (!other && shown?.length === next.length && shown.every(([frame, changed], i) => frame === next[i]![0] && changed === next[i]![1])) return
    if (other) {
      canvas.width = width
      canvas.height = height
    }
    const view = context.getCurrentTexture().createView({ format: encoded })
    const pass = store.encoder.beginRenderPass({
      label: "canvas", colorAttachments: [{ view, clearValue: [r, g, b, 1], loadOp: "clear", storeOp: "store" }]
    })
    for (const { shown, hard } of frames) store.copy(pass, encoded, shown.view, hard || same(shown.size, [width, height]) ? "hard" : "soft")
    pass.end()
    shown = next
  }

  function paint(batches: readonly Renderer.Batch<ShownNode>[], size: Size) {
    const frames: Frame[] = []
    let gone = false
    layers.sync(batches, (layer, { nodes }) => { gone = layer.keep(nodes) || gone })
    layers.sync(batches, (layer, { nodes }) => { frames.push(...layer.prepare(nodes, size)) })
    const makes = frames.flatMap(frame => frame.makes), culls = frames.flatMap(frame => frame.culls)
    if (makes.length || culls.length) {
      const pass = store.encoder.beginComputePass({ label: "rows" })
      for (const make of makes) make.dispatch(pass)
      pass.setPipeline(card.cull.pipeline)
      for (const cull of culls) cull.dispatch(pass)
      pass.end()
    }
    for (const frame of frames) frame.paint()
    compose(frames, size)
    for (const frame of frames) frame.rest()
    card.rest(gone ? 0 : undefined)
  }

  return {
    card,
    present(batches: readonly Renderer.Batch<ShownNode>[], size: Size) {
      try { paint(batches, size) } catch (cause) {
        // Another panel would send off this half of a picture along with its own.
        store.cancel()
        throw cause
      }
      if (store.busy) watch.time(() => store.submit())
      else store.submit()
    },
    cost: watch.cost,
    destroy() {
      layers.clear()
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
  let current: ReturnType<typeof surface> | undefined
  function physical({ limits }: GPUDevice, { size: [width, height], display }: Extent): Size {
    let ratio = Renderer.pixelRatio(settings, display)
    const most = limits.maxTextureDimension2D
    // A page can grow an element past what a graphics card can paint. It then gets fewer pixels and the game goes on.
    if (display !== undefined) ratio = Math.min(ratio, most / Math.max(width, height))
    const size = [Math.max(1, Math.round(width * ratio)), Math.max(1, Math.round(height * ratio))] as const
    if (Math.max(...size) > most) throw new RangeError(`The panel is ${size[0]} by ${size[1]} pixels, and this graphics card paints ${most}`)
    return size
  }
  return {
    present(batches: readonly Renderer.Batch<ShownNode>[], extent: Extent) {
      const { card, failure } = shared
      if (failure) throw failure.cause
      if (current && current.card !== card) {
        current.destroy()
        current = undefined
      }
      // After a loss the game goes on, and the panel shows it again as soon as there is another device.
      if (!card) return
      current ??= surface(card, canvas, context, settings.background ?? 0)
      current.present(batches, physical(card.store.device, extent))
    },
    gpuCost: () => current?.cost(),
    destroy() { current?.destroy() }
  }
}

const fail = (cause: unknown) => new Renderer.Unavailable({ backend: "gpu", cause })
const attempt = <A>(evaluate: () => A) => Effect.try({ try: evaluate, catch: fail })

export function builder(settings: Settings): Builder {
  const device = Effect.mapError(RcRef.get(sharing(settings.onError ?? (error => console.error(error)))), fail)
  const draw = { show: (key: string, shot: ShotNode): ShownNode => ({ key, shot }) }

  const open = (canvas: HTMLCanvasElement, initial: Size, fade: number): Effect.Effect<Renderer.Device<ShownNode>, Renderer.Unavailable, Scope.Scope> =>
    Effect.gen(function*() {
      yield* attempt(() => Renderer.pixelRatio(settings))
      if (fade > 0) return yield* fail(new Error("Crossfades require the Canvas 2D adapter"))
      const shared = yield* device
      const { present, gpuCost } = yield* Effect.acquireRelease(attempt(() => panel(shared, canvas, settings)), panel => Effect.sync(panel.destroy))
      let extent: Extent = { size: initial }
      return {
        present: batches => present(batches, extent),
        resize: (size, display) => { extent = { size, display } },
        gpuCost
      }
    })

  const load = (picture: PictureNode) => Effect.gen(function*() {
    const plan = yield* attempt(() => planOf(picture))
    const shared = yield* device
    yield* Effect.acquireRelease(Effect.sync(() => shared.plans.add(plan)), () => Effect.sync(() => {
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
    return { with: (give: ShotNode["give"]): ShotNode => ({ plan, give }) }
  })

  return { ...Renderer.define<Draw, Node, Renderer.Unavailable>({ draw: cast(draw), open: cast(open) }), load: cast(load) }
}
