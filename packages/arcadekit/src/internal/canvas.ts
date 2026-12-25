/** What a page gives one canvas: where its drawing lies, and how large it is for a panel that fills its element. */
import type { Size } from "../browser/Renderer.js"

const px = (value: string) => Number.parseFloat(value) || 0

/**
 * The part of a canvas that shows its drawing, inside the border and the padding a page gives it, in CSS pixels.
 * `outer` is the size with both. None of them changes with a transform.
 */
export function picture(canvas: HTMLCanvasElement) {
  const style = getComputedStyle(canvas)
  const left = px(style.borderLeftWidth) + px(style.paddingLeft)
  const top = px(style.borderTopWidth) + px(style.paddingTop)
  const across = left + px(style.borderRightWidth) + px(style.paddingRight)
  const down = top + px(style.borderBottomWidth) + px(style.paddingBottom)
  const within = style.boxSizing === "border-box"
  const size: Size = [px(style.width) - (within ? across : 0), px(style.height) - (within ? down : 0)]
  return { left, top, size, outer: [size[0] + across, size[1] + down] as Size }
}

/**
 * Give a canvas the size of the element around it, unless the page gives it another one. What the page wrote for its
 * width, its height and its shape stays.
 */
function stretch(canvas: HTMLCanvasElement) {
  const { style } = canvas
  const asked = getComputedStyle(canvas)
  const inline = asked.display === "inline"
  const given = style.display
  // Without a box, these read as the page wrote them, such as `auto` or `50vh`, and not as what came of it.
  style.display = "none"
  const width = asked.width === "auto", height = asked.height === "auto", shape = asked.aspectRatio !== "auto"
  // An inline canvas stands on a line of text, which leaves a gap under it.
  style.display = inline ? "block" : given
  // The room around a canvas can depend on its drawing buffer, and here the buffer follows that room. So the page lays
  // it out as a canvas nobody has drawn on, whatever its buffer is.
  style.contain = "size"
  style.containIntrinsicSize = "300px 150px"
  if (width && (height || !shape)) style.width = "100%"
  if (height && !shape) style.height = "100%"
  // An element without a height of its own cannot be filled, so there the canvas keeps the shape of that blank one.
  if (!shape) style.aspectRatio = "2"
}

/**
 * Follow the size of a canvas that fills its element. `changed` runs after the page was laid out and before it is
 * painted, so whatever it draws is what the page shows at the new size.
 */
export function fill(canvas: HTMLCanvasElement, changed: () => void) {
  stretch(canvas)
  let size: Size | undefined
  let known = () => {}
  const shown = new Promise<void>(resolve => { known = resolve })
  const measure = () => {
    // A hidden canvas has no size, and nothing is seen of a collapsed one. Both keep the size they had.
    if (canvas.getClientRects().length === 0) return false
    const next = picture(canvas).size
    if (!(next[0] >= 1 && next[1] >= 1) || (next[0] === size?.[0] && next[1] === size[1])) return false
    size = next
    known()
    return true
  }
  measure()
  const observer = new canvas.ownerDocument.defaultView!.ResizeObserver(() => {
    if (measure()) changed()
  })
  observer.observe(canvas)
  return {
    /** The size now, in CSS pixels, or `undefined` while the page has not shown the canvas yet. */
    size: () => size,
    /** Settles once there is a size. */
    shown,
    stop: () => observer.disconnect()
  }
}
