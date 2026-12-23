/**
 * The DOM side of a host: keyboard, pointer and wheel observations from one element, for the samplers of the local
 * tier.
 *
 * Every seat reads the same surface. Which seat an action belongs to is a binding, not an event, so nothing here
 * knows about seats.
 */
import type { Pointer, Receiver } from "../input/Devices.js"

export interface Options {
  /** Keys arrive wherever the focus is. Pass an element to take them only while it holds the focus. */
  readonly focused?: boolean
  /**
   * The key codes the browser may not act on, such as an arrow that would scroll the page. Defaults to the keys a
   * seat drives an action with, whatever the player bound them to. A button reached with the keyboard still keeps
   * Space and Enter.
   */
  readonly swallow?: readonly string[]
}

/** What the seats behind a surface do with the keyboard. */
export interface Seats {
  /** Whether a seat drives an action with this key. */
  readonly drives: (code: string) => boolean
  /** Whether a seat waits for a binding, which the next key answers whatever holds the focus. */
  readonly waiting: () => boolean
}

/** Text typed into a field of the page belongs to the field. A release still arrives, so no key sticks. */
const typing = (target: EventTarget | null) =>
  target instanceof Element && target.closest("input, textarea, select, [contenteditable]") !== null

const control = (target: EventTarget | null) =>
  target instanceof Element ? target.closest("button, summary, a[href]") : null

/** Whether the browser presses this control with this key. */
const presses = (target: Element, key: string) => key === "Enter" || (key === " " && target.tagName !== "A")

/** The targets of a surface. A test replaces them; a browser passes its element. */
export interface Target {
  readonly element: Element
  readonly win: Window
}

/**
 * Listen on one element and hand every observation to whatever receivers are registered at the time. Closing the
 * returned function detaches every listener.
 */
export function surface({ element, win }: Target, seats: Seats, options: Options = {}) {
  const readers = new Set<Receiver>()
  const doc = element.ownerDocument
  const swallow = options.swallow && new Set(options.swallow)
  const listeners = new AbortController()
  const signal = listeners.signal
  /** The control a pointer pressed last. A click leaves the focus on it, and its player means the game with Space. */
  let clicked: Element | null = null
  const each = (run: (reader: Receiver) => void) => {
    for (const reader of readers) run(reader)
  }
  const inside = () => options.focused !== true || element.contains(doc.activeElement) || doc.activeElement === element
  const clear = () => {
    grabbed.clear()
    each(reader => reader.clear())
  }

  const key = (event: KeyboardEvent, down: boolean) => {
    if (down && (event.isComposing || event.defaultPrevented || typing(event.target))) return
    if (!inside() || event.ctrlKey || event.metaKey || event.altKey) return
    if (down) {
      if (event.code === "Tab") clicked = null
      const waiting = seats.waiting()
      const focused = control(event.target)
      if (!waiting && focused !== null && focused !== clicked && presses(focused, event.key)) return
      if (waiting || (swallow ? swallow.has(event.code) : seats.drives(event.code))) event.preventDefault()
    }
    if (!down || !event.repeat) each(reader => reader.key(event.code, down)) // The kernel owns repeats.
  }
  /** The canvas an event landed on, inside this mounted element. */
  const canvasAt = (target: EventTarget | null) => {
    const canvas = target instanceof Element ? target.closest("canvas") : null
    return canvas !== null && element.contains(canvas) ? canvas : null
  }
  /**
   * The pointers that went down here, with the canvas each one went down on. Until it lifts, a pointer keeps that
   * canvas and is heard wherever it goes, so a drag that ends outside the game still ends.
   */
  const grabbed = new Map<number, HTMLCanvasElement | null>()
  const painted = (event: PointerEvent) => {
    const canvas = grabbed.has(event.pointerId) ? grabbed.get(event.pointerId)! : canvasAt(event.target)
    if (canvas === null) return undefined
    const rect = canvas.getBoundingClientRect()
    if (!rect.width || !rect.height) return undefined
    return {
      x: (event.clientX - rect.left) / rect.width,
      y: (event.clientY - rect.top) / rect.height
    }
  }
  const pointer = (event: PointerEvent) => {
    if (event.type === "pointerdown") {
      if (!inside()) return
      if (!grabbed.has(event.pointerId)) grabbed.set(event.pointerId, canvasAt(event.target))
    } else if (!grabbed.has(event.pointerId) && !inside()) return
    const rect = element.getBoundingClientRect()
    const on = painted(event)
    const type = event.type === "pointerdown"
      ? "down"
      : event.type === "pointermove" ? "move" : event.type === "pointerup" ? "up" : "cancel"
    if (type === "up" || type === "cancel") grabbed.delete(event.pointerId)
    const device = event.pointerType === "mouse" ? "mouse" : event.pointerType === "pen" ? "pen" : "touch"
    const sample: Pointer = {
      id: event.pointerId,
      type,
      device,
      buttons: event.buttons,
      x: rect.width ? (event.clientX - rect.left) / rect.width : 0.5,
      y: rect.height ? (event.clientY - rect.top) / rect.height : 0.5,
      dx: event.movementX,
      dy: event.movementY,
      ...(on && { on })
    }
    each(reader => reader.pointer(sample))
  }

  doc.addEventListener("pointerdown", event => { clicked = control(event.target) }, { signal, capture: true })
  doc.addEventListener("keydown", event => key(event, true), { signal })
  doc.addEventListener("keyup", event => key(event, false), { signal })
  for (const name of ["pointerdown", "pointermove", "pointerup", "pointercancel"] as const) {
    element.addEventListener(name, pointer as EventListener, { signal })
  }
  for (const name of ["pointermove", "pointerup", "pointercancel"] as const) {
    win.addEventListener(name, event => {
      if (grabbed.has(event.pointerId) && !event.composedPath().includes(element)) pointer(event)
    }, { signal })
  }
  element.addEventListener("wheel", event => {
    if (inside()) each(reader => reader.wheel((event as WheelEvent).deltaX, (event as WheelEvent).deltaY))
  }, { signal, passive: true })
  win.addEventListener("blur", clear, { signal })
  doc.addEventListener("visibilitychange", clear, { signal })

  return {
    /** Register a receiver until the returned function is called. */
    listen(reader: Receiver) {
      readers.add(reader)
      return () => void readers.delete(reader)
    },
    clear,
    close: () => listeners.abort()
  }
}
