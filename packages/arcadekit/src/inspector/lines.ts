/**
 * The collision overlay of the kernel inspector: one transparent canvas over the game's own, drawn from the worlds of
 * the selected tick. A failing projection hides the layer and never stops the host.
 */
import type { Options, Point } from "./Colliders.js"
import type { Shown } from "./source.js"

/** What the overlay draws over, in logical coordinates. */
export interface Surface {
  readonly canvas: HTMLCanvasElement
  readonly size: readonly [number, number]
}

export interface Selected {
  readonly tick: number
  readonly nodes: readonly Shown[]
}

export function overlay(doc: Document, options: Options, selected: () => Selected | undefined) {
  const layer = doc.createElement("canvas")
  layer.dataset.arcadekitCollisions = ""
  layer.setAttribute("aria-hidden", "true")
  layer.style.cssText = "position:fixed;pointer-events:none;z-index:2147483646;margin:0;padding:0;border:0"
  const project = options.project ?? ((point: Point) => point)
  let enabled = options.visible ?? false
  let shown = false
  let mounted = false
  let error = false

  function paint() {
    if (!mounted) return
    try {
      const found = selected()
      const surface = options.surface()
      const rect = surface?.canvas.getBoundingClientRect()
      if (!found || !surface || !rect?.width || !rect.height) {
        layer.hidden = true
        return
      }
      const ratio = doc.defaultView!.devicePixelRatio || 1
      const width = Math.round(rect.width * ratio)
      const height = Math.round(rect.height * ratio)
      if (layer.width !== width) layer.width = width
      if (layer.height !== height) layer.height = height
      Object.assign(layer.style, {
        left: rect.left + "px", top: rect.top + "px", width: rect.width + "px", height: rect.height + "px"
      })
      const ctx = layer.getContext("2d")!
      const { size } = surface
      ctx.setTransform(width / size[0], 0, 0, height / size[1], 0, 0)
      ctx.clearRect(0, 0, size[0], size[1])
      ctx.beginPath()
      for (const node of found.nodes) {
        const solvers = node.plan?.["~arcadekit/World"].metrics?.(node.world)?.physics ?? []
        for (const solver of solvers) {
          const { dimension } = solver
          const points = solver.lines()
          const vertex = (i: number) =>
            project({
              x: points[i]!, y: points[i + 1]!, z: dimension === 3 ? points[i + 2]! : 0,
              scene: node.name, path: node.path, tick: found.tick, size, dimension
            })
          for (let i = 0; i < points.length; i += dimension * 2) {
            const a = vertex(i), b = vertex(i + dimension)
            if (!a || !b) continue
            ctx.moveTo(a.x, a.y)
            ctx.lineTo(b.x, b.y)
          }
        }
      }
      ctx.strokeStyle = options.color ?? "#65ffcf"
      ctx.lineWidth = 1.4 * size[0] / rect.width
      ctx.stroke()
      layer.hidden = false
      error = false
    } catch {
      // A projection of the game's own making, or a world that is gone, must never stop the host.
      layer.hidden = true
      error = true
    }
  }

  function sync() {
    if (shown && enabled) {
      if (!mounted) {
        doc.body.append(layer)
        mounted = true
      }
      paint()
    } else {
      mounted = false
      layer.remove()
      error = false
    }
  }

  return {
    paint,
    get enabled() { return enabled },
    get error() { return error },
    toggle() {
      enabled = !enabled
      sync()
    },
    show(open: boolean) {
      shown = open
      sync()
    }
  }
}
