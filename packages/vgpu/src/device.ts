import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import * as V from "vgpu"
import { Renderer, Retained } from "arcadekit/browser"
import type { Settings } from "./Vgpu.js"
import type { Node } from "./nodes.js"
import { quads } from "./quads.js"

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

type Custom = Extract<Node, { _tag: "Effect" | "Draw" }>
interface Program {
  readonly source: V.ShaderSource | V.DrawOptions
  readonly blend?: V.BlendPreset
  readonly pipeline: V.Effect | V.Draw
}

function create(gpu: V.Gpu, node: Custom): Program {
  if (node._tag === "Draw") return { source: node.options, pipeline: V.draw(gpu, node.options) }
  return {
    source: node.shader, blend: node.blend,
    pipeline: V.effect(gpu, node.shader, { label: node.key, blend: node.blend })
  }
}

/** Custom shader bindings belong to one key in one scene. Quad data can span adjacent scenes. */
function panel(gpu: V.Gpu, pool: ReturnType<typeof quads>) {
  const programs = new Map<string, Program>()
  return {
    paint(nodes: readonly Node[], pass: V.FramePass) {
      const seen = new Set<string>()
      for (const node of nodes) {
        if (seen.has(node.key)) throw new TypeError(`Duplicate render key ${node.key}`)
        seen.add(node.key)
        let program = programs.get(node.key)
        if (program && !(node._tag === "Effect" && program.source === node.shader && program.blend === node.blend ||
          node._tag === "Draw" && program.source === node.options)) {
          programs.delete(node.key)
          program.pipeline.dispose()
          program = undefined
        }
        if (node._tag !== "Draw" && node._tag !== "Effect") {
          pool.push(pass, node)
          continue
        }
        pool.flush(pass)
        if (!program) {
          program = create(gpu, node)
          programs.set(node.key, program)
        }
        program.pipeline.set(node.set)
        pass.draw(program.pipeline, node._tag === "Draw" ? node.call : undefined)
      }
      for (const [key, program] of programs) {
        if (seen.has(key)) continue
        programs.delete(key)
        program.pipeline.dispose()
      }
    },
    destroy() {
      for (const program of programs.values()) program.pipeline.dispose()
      programs.clear()
    }
  }
}

function surface(gpu: V.Gpu, canvas: HTMLCanvasElement, initial: Renderer.Size, settings: Settings) {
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
  const pool = quads(gpu, settings.scaleMode ?? "linear", colorSpace ?? "srgb")
  const layers = Retained.layers<Node, ReturnType<typeof panel>>(() => panel(gpu, pool))
  let made = initial
  return {
    lost: gpu.lost,
    present(batches: readonly Renderer.Batch<Node>[], extent: Extent) {
      const { size } = extent
      const next = ratioOf(gpu, extent, settings)
      if (ratio !== next || made !== size) {
        ratio = next
        made = size
        target.resize(physical(size))
      }
      settings.beforeRender?.(gpu, target)
      pool.begin(size, batches)
      V.frame(gpu, frame => {
        frame.pass(target, pass => {
          layers.sync(batches, (layer, { nodes }) => layer.paint(nodes, pass))
          pool.flush(pass)
        })
        // Queue the single upload before vgpu submits the frame.
        pool.end()
      })
    },
    destroy() {
      try {
        layers.clear()
        pool.destroy()
      } finally {
        gpu.dispose()
      }
    }
  }
}

export function open(
  canvas: HTMLCanvasElement, size: Renderer.Size, fade: number, settings: Settings
): Effect.Effect<Renderer.Device<Node>, Renderer.Unavailable, Scope.Scope> {
  const fail = (cause: unknown) => new Renderer.Unavailable({ backend: "vgpu", cause })
  try { Renderer.pixelRatio(settings) } catch (cause) { return Effect.fail(fail(cause)) }
  if (fade > 0) return Effect.fail(fail("Crossfades require the Canvas 2D adapter"))
  return Effect.gen(function*() {
    let current: ReturnType<typeof surface> | undefined
    let extent: Extent = { size }
    let failure: Renderer.Unavailable | undefined
    const connect = Effect.tryPromise({
      try: async () => {
        const gpu = await V.init(settings.init)
        try {
          if (settings.onError) gpu.onError(settings.onError)
          current = surface(gpu, canvas, extent.size, settings)
        } catch (cause) {
          gpu.dispose()
          throw cause
        }
      },
      catch: fail
    })
    const release = Effect.sync(() => {
      const prior = current
      current = undefined
      prior?.destroy()
    })
    yield* Effect.acquireRelease(connect, () => release)
    // WebGPU needs a new device on loss. Keep the simulation and its CPU asset leases alive.
    yield* Effect.forkScoped(Effect.forever(Effect.gen(function*() {
      yield* Effect.promise(() => current!.lost)
      yield* release
      yield* Effect.uninterruptible(connect)
    })).pipe(Effect.catch(error => Effect.sync(() => { failure = error }))), { startImmediately: true })
    const device: Renderer.Device<Node> = {
      present(batches) {
        if (failure) throw failure
        current?.present(batches, extent)
      },
      resize(size, display) { extent = { size, display } }
    }
    return device
  })
}
