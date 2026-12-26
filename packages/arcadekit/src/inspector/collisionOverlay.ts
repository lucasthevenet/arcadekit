/**
 * The collision overlay of the inspector: one transparent canvas over the game's own, drawn from the solvers of
 * the selected tick. A failing projection hides the layer and never stops the host.
 */
import type { View } from "../internal/node/tree.js"
import { lines, type Options, type Point } from "./Collisions.js"

export interface Selected {
  readonly tick: number
  /** The page as it is now, and each session as it was at this tick. */
  readonly games: readonly View<unknown>[]
}

export function overlay(doc: Document, options: Options, selected: () => Selected) {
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
      const { games, tick } = selected()
      const solvers = games.flatMap(lines)
      const surface = options.surface()
      const rect = surface?.canvas.getBoundingClientRect()
      if (solvers.length === 0 || !surface || !rect?.width || !rect.height) {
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
      for (const { dimension, vertices } of solvers) {
        const vertex = (i: number) =>
          project({
            x: vertices[i]!, y: vertices[i + 1]!, z: dimension === 3 ? vertices[i + 2]! : 0, tick, size, dimension
          })
        for (let i = 0; i < vertices.length; i += dimension * 2) {
          const a = vertex(i), b = vertex(i + dimension)
          if (!a || !b) continue
          ctx.moveTo(a.x, a.y)
          ctx.lineTo(b.x, b.y)
        }
      }
      ctx.strokeStyle = options.color ?? "#65ffcf"
      ctx.lineWidth = 1.4 * size[0] / rect.width
      ctx.stroke()
      layer.hidden = false
      error = false
    } catch {
      // A projection of the game's own making, or an engine that is gone, must never stop the host.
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
