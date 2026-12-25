import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import * as V from "vgpu"
import { Renderer, Retained } from "arcadekit/browser"
import type { Settings } from "./Vgpu.js"
import type { FrameContext, Node } from "./nodes.js"
import { quads } from "./quads.js"
import { isResource, type Holder, type Store, type Use } from "./resources.js"
import type { Shared, sharing } from "./shared.js"
import { stopwatch } from "./stopwatch.js"

/** What the host asks for: a logical size, and the pixel ratio of the display once a panel fills its element. */
interface Extent {
  readonly size: Renderer.Size
  readonly display?: number
}

function ratioOf(gpu: V.Gpu, { size, display }: Extent, settings: Settings) {
  const ratio = Renderer.pixelRatio(settings, display)
  // A page can grow an element past what the GPU can draw. It then gets fewer pixels and the game goes on.
  return display === undefined ? ratio : Math.min(ratio, gpu.device.limits.maxTextureDimension2D / Math.max(...size))
}

type Custom = Extract<Node, { _tag: "Effect" | "Draw" | "Frame" }>
/** What one key made and uses, until its node goes away. */
interface Slot {
  node: Custom
  readonly held: Holder
  program?: V.Effect | V.Draw
}

/** Whether a node goes on with what its key has. The callback of a frame is new every time, so it says nothing. */
function continues(prior: Custom, node: Node): boolean {
  switch (prior._tag) {
    case "Effect":
      return node._tag === "Effect" && node.shader === prior.shader && node.blend === prior.blend
    case "Draw":
      return node._tag === "Draw" && node.options === prior.options
    case "Frame":
      return node._tag === "Frame"
    default: {
      const never: never = prior
      throw new TypeError(`Unknown node ${JSON.stringify(never)}`)
    }
  }
}

function bindings({ set }: Extract<Custom, { _tag: "Effect" | "Draw" }>, use: Use) {
  const values = Object.entries(typeof set === "function" ? set(use) : set)
  return Object.fromEntries(values.map(([name, value]) => [name, isResource(value) ? use(value) : value]))
}

/** A program, and the hold on a resource, belong to one key in one scene. Quad data can span adjacent scenes. */
function panel(gpu: V.Gpu, resources: Store, pool: ReturnType<typeof quads>) {
  const slots = new Map<string, Slot>()

  function slotOf(node: Custom) {
    let slot = slots.get(node.key)
    if (!slot) {
      slot = { node, held: resources.holder() }
      slots.set(node.key, slot)
    }
    slot.node = node
    return slot
  }

  function retire(key: string, slot: Slot) {
    slots.delete(key)
    slot.program?.dispose()
    slot.held.drop()
  }

  return {
    /** Let go of what is no longer drawn, and run the passes that come before the canvas. */
    prepare(nodes: readonly Node[], context: Omit<FrameContext, "use">) {
      const drawn = new Map<string, Node>()
      for (const node of nodes) {
        if (drawn.has(node.key)) throw new TypeError(`Duplicate render key ${node.key}`)
        drawn.set(node.key, node)
      }
      for (const [key, slot] of slots) {
        const node = drawn.get(key)
        if (!node || !continues(slot.node, node)) retire(key, slot)
      }
      for (const node of nodes) if (node._tag === "Frame") node.run({ ...context, use: slotOf(node).held.use })
    },
    paint(nodes: readonly Node[], pass: V.FramePass) {
      for (const node of nodes) {
        switch (node._tag) {
          case "Rect":
          case "Circle":
          case "Sprite":
          case "Batch":
            pool.push(pass, node)
            break
          case "Effect":
          case "Draw": {
            pool.flush(pass)
            const slot = slotOf(node)
            const program = slot.program ??= node._tag === "Draw"
              ? V.draw(gpu, node.options)
              : V.effect(gpu, node.shader, { label: node.key, blend: node.blend })
            program.set(bindings(node, slot.held.use))
            pass.draw(program, node._tag === "Draw" ? node.call : undefined)
            break
          }
          case "Frame":
            break
          default: {
            const never: never = node
            throw new TypeError(`Unknown node ${JSON.stringify(never)}`)
          }
        }
      }
    },
    destroy() {
      for (const [key, slot] of slots) retire(key, slot)
    }
  }
}

function surface(
  { gpu, resources, surfaces, lost }: Shared, canvas: HTMLCanvasElement, initial: Renderer.Size, settings: Settings
) {
  const { background: color = 0, format, colorSpace, alphaMode } = settings
  // Only a game that asks for alpha and names no background wants to see the page behind the canvas.
  const clear = alphaMode === "premultiplied" && settings.background === undefined ? 0 : 1
  let ratio = Renderer.pixelRatio(settings)
  function physical([width, height]: Renderer.Size): Renderer.Size {
    const size = [Math.max(1, Math.round(width * ratio)), Math.max(1, Math.round(height * ratio))] as const
    if (size.some(n => n > gpu.device.limits.maxTextureDimension2D)) throw new RangeError("WebGPU surface too large")
    return size
  }
  const target = V.surface(gpu, canvas, {
    size: physical(initial), autoResize: false, dpr: ratio, msaa: settings.antialias ?? false,
    clearColor: [((color >>> 16) & 255) / 255, ((color >>> 8) & 255) / 255, (color & 255) / 255, clear],
    ...(format && { format }), ...(colorSpace && { colorSpace }), ...(alphaMode && { alphaMode })
  })
  const pool = quads(gpu, resources, settings.scaleMode ?? "linear", colorSpace ?? "srgb")
  const watch = stopwatch(gpu)
  const layers = Retained.layers<Node, ReturnType<typeof panel>>(() => panel(gpu, resources, pool))
  let made = initial
  const own = {
    lost,
    present(batches: readonly Renderer.Batch<Node>[], extent: Extent) {
      // A lost device takes its surfaces with it. The panel draws again once the next device is here.
      if (target.disposed) return
      const { size } = extent
      const next = ratioOf(gpu, extent, settings)
      if (ratio !== next || made !== size) {
        ratio = next
        made = size
        target.resize(physical(size))
      }
      settings.beforeRender?.(gpu, target)
      pool.begin(size, batches)
      // vgpu refuses a frame inside the callback of another, and a resource may need one of its own while it is made.
      const frame = V.frame(gpu)
      try {
        layers.sync(batches, (layer, { nodes }) => layer.prepare(nodes, { frame, gpu, surface: target }))
        frame.pass(target, pass => {
          layers.sync(batches, (layer, { nodes }) => layer.paint(nodes, pass))
          pool.flush(pass)
        })
        // Queue the single upload before the frame is submitted.
        pool.end()
      } catch (cause) {
        // A callback that has submitted the frame itself left nothing to cancel.
        try { frame.cancel() } catch {}
        throw cause
      }
      watch.time(() => frame.submit())
      resources.sweep()
    },
    gpuCost: () => target.disposed ? undefined : watch.cost(),
    destroy() {
      surfaces.delete(own)
      try {
        layers.clear()
        pool.destroy()
      } finally {
        watch.destroy()
        target.dispose()
      }
    }
  }
  surfaces.add(own)
  return own
}

export function open(
  canvas: HTMLCanvasElement, size: Renderer.Size, fade: number, settings: Settings,
  shared: ReturnType<ReturnType<typeof sharing>>
): Effect.Effect<Renderer.Device<Node>, Renderer.Unavailable, Scope.Scope> {
  const fail = (cause: unknown) => new Renderer.Unavailable({ backend: "vgpu", cause })
  try { Renderer.pixelRatio(settings) } catch (cause) { return Effect.fail(fail(cause)) }
  if (fade > 0) return Effect.fail(fail("Crossfades require the Canvas 2D adapter"))
  return Effect.gen(function*() {
    let current: ReturnType<typeof surface>
    let extent: Extent = { size }
    let failure: { readonly cause: unknown } | undefined
    const connect = Effect.mapError(Effect.flatMap(shared, device => Effect.try({
      try: () => { current = surface(device, canvas, extent.size, settings) },
      catch: cause => cause
    })), fail)
    yield* Effect.acquireRelease(connect, () => Effect.sync(() => current.destroy()))
    // WebGPU needs a new device on loss. Keep the simulation and its CPU asset leases alive.
    yield* Effect.forkScoped(Effect.forever(Effect.gen(function*() {
      yield* Deferred.await(current.lost)
      yield* Effect.uninterruptible(connect)
    })).pipe(Effect.catch(cause => Effect.sync(() => { failure = { cause } }))), { startImmediately: true })
    const device: Renderer.Device<Node> = {
      present(batches) {
        if (failure) throw failure.cause
        current.present(batches, extent)
      },
      resize(size, display) { extent = { size, display } },
      gpuCost: () => current.gpuCost()
    }
    return device
  })
}
