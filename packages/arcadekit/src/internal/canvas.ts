/** What a page gives one canvas, or the box around several: where its drawing lies, and how large it is for a panel that fills its element. */
import type { PanelSize, Size } from "../browser/Renderer.js"

const px = (value: string) => Number.parseFloat(value) || 0

/**
 * The part of a canvas that shows its drawing, inside the border and the padding a page gives it, in CSS pixels.
 * `outer` is the size with both. None of them changes with a transform.
 */
export function picture(canvas: HTMLElement) {
  const style = getComputedStyle(canvas)
  const left = px(style.borderLeftWidth) + px(style.paddingLeft)
  const top = px(style.borderTopWidth) + px(style.paddingTop)
  const across = left + px(style.borderRightWidth) + px(style.paddingRight)
  const down = top + px(style.borderBottomWidth) + px(style.paddingBottom)
  const within = style.boxSizing === "border-box"
  const size: Size = [px(style.width) - (within ? across : 0), px(style.height) - (within ? down : 0)]
  return { left, top, size, outer: [size[0] + across, size[1] + down] as Size }
}

/** What the page leaves open about the size of an element. One that is inline gets another display. */
function asked(element: HTMLElement, instead: string) {
  const { style } = element, now = getComputedStyle(element), inline = now.display === "inline", given = style.display
  // Without a box, these read as the page wrote them, such as `auto` or `50vh`, and not as what came of it.
  style.display = "none"
  const width = now.width === "auto", height = now.height === "auto", shape = now.aspectRatio !== "auto"
  style.display = inline ? instead : given
  return { width, height, shape }
}

/**
 * Give a canvas the size of the element around it, unless the page gives it another one. What the page wrote for its
 * width, its height and its shape stays.
 */
function stretch(canvas: HTMLElement) {
  const { style } = canvas
  // An inline canvas stands on a line of text, which leaves a gap under it.
  const { width, height, shape } = asked(canvas, "block")
  // The room around a canvas can depend on its drawing buffer, and here the buffer follows that room. So the page lays
  // it out as a canvas nobody has drawn on, whatever its buffer is.
  style.contain = "size"
  style.containIntrinsicSize = "300px 150px"
  if (width && (height || !shape)) style.width = "100%"
  if (height && !shape) style.height = "100%"
  // A height and a shape give the width, which is so for a canvas and has to be asked for on any other element.
  if (width && !height && shape) {
    style.width = "fit-content"
    style.containIntrinsicSize = "none"
  }
  // An element without a height of its own cannot be filled, so there the canvas keeps the shape of that blank one.
  if (!shape) style.aspectRatio = "2"
}

/**
 * Follow the size of a canvas that fills its element. `changed` runs after the page was laid out and before it is
 * painted, so whatever it draws is what the page shows at the new size.
 */
export function fill(canvas: HTMLElement, changed: () => void) {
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

/** Make an element as large as a canvas of this size would be, also where the page gives it one length or none. */
function natural(element: HTMLElement, [width, height]: Size) {
  const { style } = element, open = asked(element, "inline-block")
  loose(element)
  style.contain = "size"
  if (open.width && open.height) style.width = `${width}px`
  // `auto` keeps the shape of the picture and not that of the border around it.
  if (!open.shape) style.aspectRatio = `auto ${width} / ${height}`
}

/** An element with a shape, or in a grid, is at least as large as what is in it. A canvas is not. */
function loose(element: HTMLElement) {
  const { style } = element, { minHeight, minWidth } = getComputedStyle(element)
  if (minWidth === "auto") style.minWidth = "0"
  if (minHeight === "auto") style.minHeight = "0"
}

/** A canvas that can have elements in it, and draws them itself. Not every browser has it. */
export interface Holding extends HTMLCanvasElement {
  /** Say where an element is on the canvas for a pointer and for a screen reader. It is then before all others that are there. */
  readonly updateElementGeometry: (element: Element, at: {
    /** From the box of the element to CSS pixels of the canvas. */
    readonly canvasTransform: Readonly<Record<"a" | "d" | "e" | "f", number>>
    /** The part of it that takes a pointer, in its own pixels. */
    readonly canvasClip?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
  }) => void
  readonly clearElementGeometry: (element: Element) => void
}
/** Whether the 2D canvas of this browser draws elements that are in it. */
export const drawsElements = () => typeof CanvasRenderingContext2D !== "undefined" &&
  "drawElementImage" in CanvasRenderingContext2D.prototype && "updateElementGeometry" in HTMLCanvasElement.prototype

/** The canvas that elements are in, and how many CSS pixels of it one unit takes. */
export interface Held {
  readonly canvas: Holding
  readonly across: number
  readonly down: number
}

/** Let an element hold canvases, each as large as the room inside it, and one over the other. */
export function hold(box: HTMLElement, size: PanelSize) {
  if (size === "fill") loose(box)
  else natural(box, size)
  const pile = box.ownerDocument.createElement("span")
  pile.style.cssText = "position:relative;display:grid;grid-template:100%/100%;width:100%;height:100%"
  // Round corners cut a canvas, and what is in another element only when it clips.
  if (getComputedStyle(box).overflow === "visible") box.style.overflow = "clip"
  // What stands for the drawing to a screen reader, and what the browser draws over it. A pointer goes through the rest.
  const over = box.ownerDocument.createElement("span")
  over.style.cssText = "position:absolute;z-index:1;left:0;top:0;width:100%;height:100%;transform-origin:0 0;contain:strict;pointer-events:none;user-select:none"
  let held: Held | undefined
  pile.append(over)
  box.append(pile)
  // It is as large as the drawing is in its own units, and is then scaled as a canvas is.
  const room = () => {
    const { width, height } = getComputedStyle(pile)
    return [px(width), px(height)] as const
  }
  let [width, height] = size === "fill" ? [0, 0] : room()
  const fit = () => {
    if (size === "fill" || !(width > 0 && height > 0)) return
    over.style.width = `${size[0]}px`
    over.style.height = `${size[1]}px`
    const across = width / size[0], down = height / size[1]
    if (held) {
      held = { canvas: held.canvas, across, down }
      return held.canvas.updateElementGeometry(over, { canvasTransform: { a: across, d: down, e: 0, f: 0 } })
    }
    over.style.transform = across === 1 && down === 1 ? "" : `scale(${across}, ${down})`
  }
  fit()
  const observer = size === "fill" ? undefined : new box.ownerDocument.defaultView!.ResizeObserver(() => {
    ;[width, height] = room()
    fit()
  })
  observer?.observe(pile)
  return {
    over,
    stop: () => observer?.disconnect(),
    /** The canvas that `over` is in. */
    held: () => held,
    /** Put `over` into a canvas that draws what is in it, at its place among what else is drawn. */
    into(canvas: HTMLCanvasElement) {
      held = { canvas: canvas as Holding, across: 1, down: 1 }
      canvas.setAttribute("content", "drawable")
      over.setAttribute("drawable", "")
      over.style.position = "relative"
      over.style.transform = ""
      canvas.append(over)
      held.canvas.updateElementGeometry(over, { canvasTransform: { a: 1, d: 1, e: 0, f: 0 } })
      fit()
    },
    put(front: boolean) {
      const canvas = box.ownerDocument.createElement("canvas")
      canvas.style.cssText = "grid-area:1/1;display:block;width:100%;height:100%"
      pile[front ? "append" : "prepend"](canvas)
      return canvas
    }
  }
}
