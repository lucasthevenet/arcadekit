import { Vec2 } from "arcadekit/math"
import { movementSound } from "./sounds.ts"

// The SVG fills its viewBox at every breakpoint. Keep pointer and keyboard edits in world units.
export function mapInput(
  svg: SVGSVGElement, current: () => Vec2.Vec2, draw: (p: Vec2.Vec2) => void
) {
  const bounds = svg.viewBox.baseVal
  function move(next: Vec2.Vec2) {
    const before = current()
    draw(next)
    const { x, y } = current()
    if (x !== before.x || y !== before.y) movementSound(1 - y / bounds.height)
  }
  function point(event: PointerEvent) {
    const { left, top, width, height } = svg.getBoundingClientRect()
    move(Vec2.make(
      Math.round((event.clientX - left) / width * bounds.width), Math.round((event.clientY - top) / height * bounds.height)
    ))
  }
  svg.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0) return
    svg.setPointerCapture(event.pointerId)
    point(event)
  })
  svg.addEventListener("pointermove", event => {
    if (event.isPrimary && svg.hasPointerCapture(event.pointerId)) point(event)
  })
  svg.addEventListener("keydown", event => {
    const { x, y } = current()
    const step = event.shiftKey ? 1 : 5
    switch (event.key) {
      case "ArrowLeft": move(Vec2.make(x - step, y)); break
      case "ArrowRight": move(Vec2.make(x + step, y)); break
      case "ArrowUp": move(Vec2.make(x, y - step)); break
      case "ArrowDown": move(Vec2.make(x, y + step)); break
      default: return
    }
    event.preventDefault()
  })
}
