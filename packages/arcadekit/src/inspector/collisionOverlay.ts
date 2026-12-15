import type { Controlled, Host } from "../browser/controls.js"
import type { Sample } from "../internal/trace.js"
import { metrics } from "./recorder.js"
import type { Options } from "./Collisions.js"

export function overlay(host: Controlled[typeof Host], options: Options, selected: () => Sample | undefined) {
  const { canvas } = host
  const doc = canvas.ownerDocument
  const layer = doc.createElement("canvas")
  layer.dataset.arcadekitCollisions = ""
  layer.setAttribute("aria-hidden", "true")
  layer.style.cssText = "position:fixed;pointer-events:none;z-index:2147483646;margin:0;padding:0;border:0"
  const project = options.project ?? (point => point)
  let enabled = options.visible ?? false
  let shown = false
  let detach: (() => void) | undefined
  let error = false

  function paint() {
    try {
      const sample = selected()
      const rect = canvas.getBoundingClientRect()
      if (!sample || host.closed || !rect.width || !rect.height) {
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
      const size = host.size
      ctx.setTransform(width / size[0], 0, 0, height / size[1], 0, 0)
      ctx.clearRect(0, 0, size[0], size[1])
      ctx.beginPath()
      for (const scene of sample.scenes) {
        if (scene.status === "sleeping") continue
        for (const solver of metrics(scene)?.physics ?? []) {
          const { dimension } = solver
          const points = solver.lines()
          const vertex = (i: number) => project({
            x: points[i]!, y: points[i + 1]!, z: dimension === 3 ? points[i + 2]! : 0,
            scene: scene.name, instance: scene.id, tick: sample.tick, size, dimension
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
      // A user projection or retired solver must never stop the browser host.
      layer.hidden = true
      error = true
    }
  }
  function sync() {
    if (shown && enabled && !host.closed) {
      if (!detach) {
        doc.body.append(layer)
        detach = host.afterDraw(paint)
      }
      paint()
    } else {
      detach?.()
      detach = undefined
      layer.remove()
      error = false
    }
  }
  return {
    get enabled() { return enabled },
    get error() { return error },
    toggle() { enabled = !enabled; sync() },
    show(open: boolean) { shown = open; sync() }
  }
}
