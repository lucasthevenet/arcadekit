/**
 * The DOM side of a host: keyboard, pointer and wheel observations from one element, for the samplers of the local
 * tier.
 *
 * A pointer belongs to what it goes down on, until it lifts: to a picture, which is a surface that a view draws, or to
 * the page. The game hears only the first kind. A click belongs to whoever had its pointer, so nothing is pressed by both.
 *
 * Every seat reads the same surface. Which seat an action belongs to is a binding, not an event, so nothing here
 * knows about seats.
 */
import type { Pointer, Receiver } from "../input/Devices.js"
import { picture } from "../internal/canvas.js"
import { elementOf, isField, islandOf } from "../internal/page/elements.js"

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
  /** Whether a pointer belongs to a control that is drawn on this picture. Then nothing else hears of it. */
  readonly point?: (picture: HTMLElement | null, sample: Pointer) => boolean
  /** Whether the page has the keys of `UI.Keys`. Without them, the browser uses its own on the element of a control. */
  readonly keyed?: () => boolean
  /** Whether a menu has the keys of the controls. Those that do not write leave a field of it then. */
  readonly menu?: () => boolean
  readonly clear?: () => void
  /** A button of a mouse that went down, on a picture or, except for the main one, anywhere. Says whether a seat waited for it. */
  readonly pressed?: (button: number) => boolean
  /** Whether a seat drives an action with this button of a mouse. */
  readonly clicks?: (button: number) => boolean
  /** Hears every click, and whether it was on a picture or on something that the browser itself uses. */
  readonly clicked?: (used: boolean) => void
  /** Whether a wheel is turned over a control. Where it is and how far it turns are parts of the size of the picture. */
  readonly wheel?: (picture: HTMLElement, at: { readonly x: number; readonly y: number }, by: { readonly x: number; readonly y: number }) => boolean
}

/** Text typed into a field of the page belongs to the field. A release still arrives, so no key sticks. */
const typing = (target: EventTarget | null) =>
  target instanceof Element && target.closest("input, textarea, select, [contenteditable]") !== null

const control = (target: EventTarget | null) =>
  target instanceof Element ? target.closest("button, summary, a[href]") : null

const turns: ReadonlySet<string> = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"])
/** What the browser itself does something with when it is clicked. */
const uses = (target: EventTarget | null) =>
  target instanceof Element && target.closest("a[href], button, input, label, select, summary, textarea, [contenteditable]") !== null
/** Whether the browser does something to this control with this key. */
const presses = (target: Element, key: string) =>
  target.tagName === "INPUT" ? turns.has(key) : key === "Enter" || (key === " " && target.tagName !== "A")

/** The keys that a field of one line has no use for. */
const leaves: ReadonlySet<string> = new Set(["ArrowUp", "ArrowDown", "Escape"])

/** Whether something in here scrolls that far down or to the right, from an element up. */
function scrollsIn(target: Element, end: Element, x: number, y: number) {
  const more = (at: number, room: number, all: number, by: number) => by > 0 ? at + room < all - 1 : by < 0 && at > 0
  for (let at: Element | null = target; at; at = at === end ? null : at.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(at), open = (overflow: string) => overflow === "auto" || overflow === "scroll"
    if (open(overflowY) && more(at.scrollTop, at.clientHeight, at.scrollHeight, y)) return true
    if (open(overflowX) && more(at.scrollLeft, at.clientWidth, at.scrollWidth, x)) return true
  }
  return false
}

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
    owners.clear()
    resting.clear()
    each(reader => reader.clear())
    seats.clear?.()
  }

  const key = (event: KeyboardEvent, down: boolean) => {
    const own = elementOf(event.target), writes = isField(own)
    // A menu is left with the keys that it has, also from a field in it. Enter in a field is told to its control.
    const out = writes && leaves.has(event.key) && !event.shiftKey && seats.keyed?.() === true && seats.menu?.() === true
    if (down && (event.isComposing || event.defaultPrevented || (writes ? !out : !own && typing(event.target)))) return
    // The keys of a control are those that its player bound, so the browser does not use it with others. Some browsers
    // click a button when Space is let go.
    const keyed = own !== null && seats.keyed?.() === true
    if (keyed && !writes && presses(own, event.key)) event.preventDefault()
    if (!inside() || event.ctrlKey || event.metaKey || event.altKey) return
    if (down) {
      if (event.code === "Tab") clicked = null
      const waiting = seats.waiting()
      const focused = own ?? control(event.target)
      if (!waiting && !keyed && focused !== null && focused !== clicked && presses(focused, event.key)) return
      if (waiting || (swallow ? swallow.has(event.code) : seats.drives(event.code))) event.preventDefault()
    }
    if (!down || !event.repeat) each(reader => reader.key(event.code, down)) // The kernel owns repeats.
  }
  /** The picture an event landed on, inside this mounted element. */
  const pictureAt = (target: EventTarget | null) => {
    const found = target instanceof Element ? target.closest<HTMLElement>("[data-arcadekit-surface]") : null
    return found !== null && element.contains(found) ? found : null
  }
  /**
   * Who has each pointer that went down here: a picture, or `null` for the page. It stays so until the pointer lifts,
   * wherever it goes, so a drag that ends outside the game still ends.
   */
  const owners = new Map<number, HTMLElement | null>()
  /** Whether the last pointer that lifted belonged to a picture. A click comes right after it. */
  let lifted = false
  /** Whether the page hears a click right now that belongs to a picture, such as the element around it does. */
  let taken = false
  /** The button of the mouse that a seat waited for, until the next one goes down. */
  let answer: number | undefined
  /** The last event of each pointer that is down or rests here, which says where it is until it moves again. */
  const resting = new Map<number, PointerEvent>()
  const painted = (event: PointerEvent, on: HTMLElement | null) => {
    if (on === null) return undefined
    const rect = on.getBoundingClientRect()
    if (!rect.width || !rect.height) return undefined
    const { left, top, size, outer } = picture(on)
    if (!(size[0] > 0 && size[1] > 0)) return undefined
    return {
      x: ((event.clientX - rect.left) / rect.width * outer[0] - left) / size[0],
      y: ((event.clientY - rect.top) / rect.height * outer[1] - top) / size[1]
    }
  }
  const deviceOf = ({ pointerType }: PointerEvent): Pointer["device"] =>
    pointerType === "mouse" ? "mouse" : pointerType === "pen" ? "pen" : "touch"
  const send = (event: PointerEvent, type: Pointer["type"], over: HTMLElement | null, dx: number, dy: number) => {
    const rect = element.getBoundingClientRect(), on = painted(event, over)
    const sample: Pointer = {
      id: event.pointerId,
      type,
      device: deviceOf(event),
      buttons: event.buttons,
      x: rect.width ? (event.clientX - rect.left) / rect.width : 0.5,
      y: rect.height ? (event.clientY - rect.top) / rect.height : 0.5,
      dx,
      dy,
      ...(on && { on })
    }
    if (seats.point?.(over, sample)) {
      // A finger on a control is no finger to the game, and a mouse only moves over it.
      if (sample.device === "touch") return
      if (type !== "cancel") return each(reader => reader.pointer({ ...sample, type: "move", buttons: 0 }))
    }
    if (type === "down" && sample.device !== "touch") press(event.button)
    each(reader => reader.pointer(sample))
  }
  const press = (button: number) => {
    if (seats.pressed?.(button)) answer = button
  }
  const pointer = (event: PointerEvent) => {
    const { pointerId: id } = event
    const type = event.type === "pointerdown"
      ? "down"
      : event.type === "pointermove" ? "move" : event.type === "pointerup" ? "up" : "cancel"
    if (type === "up") lifted = !!owners.get(id)
    // A mouse can lift where nobody hears of it, such as over a menu of the browser. Then its next move says so.
    if (type === "move" && event.buttons === 0) owners.delete(id)
    if (type === "down") {
      if (!inside()) return
      answer = undefined
      owners.set(id, pictureAt(event.target))
      // The main button has to reach what cancels, and no other one does anything to HTML.
      if (owners.get(id) === null && event.button > 0) press(event.button)
    } else if (!owners.has(id) && (!inside() || type === "up" || event.buttons !== 0)) return // It went down elsewhere.
    const owner = owners.get(id)
    if (type === "up" || type === "cancel") owners.delete(id)
    if (owner === null) return void resting.delete(id)
    // Any number of pointers can be down, but only the last one that moved rests.
    for (const [other, last] of resting) if (other === id || last.buttons === 0) resting.delete(other)
    // A finger that lifts is nowhere, while a mouse stays where its button was let go.
    if (type !== "cancel" && !(type === "up" && deviceOf(event) === "touch")) resting.set(id, event)
    send(event, type, owner ?? pictureAt(event.target), event.movementX, event.movementY)
  }

  doc.addEventListener("pointerdown", event => { clicked = control(event.target) }, { signal, capture: true })
  doc.addEventListener("keydown", event => key(event, true), { signal })
  doc.addEventListener("keyup", event => key(event, false), { signal })
  for (const name of ["pointerdown", "pointermove", "pointerup", "pointercancel"] as const) {
    element.addEventListener(name, pointer as EventListener, { signal })
  }
  element.addEventListener("pointerleave", event => {
    const { pointerId } = event as PointerEvent
    if (!owners.has(pointerId)) seats.point?.(null, { id: pointerId, type: "cancel", device: "mouse", buttons: 0, x: 0, y: 0 })
  }, { signal })
  for (const name of ["pointermove", "pointerup", "pointercancel"] as const) {
    win.addEventListener(name, event => {
      if (owners.has(event.pointerId) && !event.composedPath().includes(element)) pointer(event)
    }, { signal })
  }
  // The views hear a click at this element, and the window hears it before them.
  win.addEventListener("click", ({ detail, target }) => {
    if (!(target instanceof Element) || !element.contains(target)) return
    // A drag that ends beside its picture clicks what is around both. A click without a pointer has no `detail`.
    taken = !islandOf(target) && (pictureAt(target) !== null || detail > 0 && lifted)
    // Everything has heard it by then, also where something stops it on its way.
    if (taken) setTimeout(() => { taken = false })
  }, { signal, capture: true })
  element.addEventListener("click", ({ target }) => seats.clicked?.(pictureAt(target) !== null || uses(target)), { signal })
  // The browser opens a menu, scrolls or leaves the page with these buttons, unless the game has them.
  for (const name of ["mousedown", "mouseup", "auxclick", "contextmenu"] as const) {
    element.addEventListener(name, event => {
      const { button, target } = event as MouseEvent
      if (button > 0 && (button === answer || pictureAt(target) && seats.clicks?.(button))) event.preventDefault()
    }, { signal })
  }
  element.addEventListener("wheel", event => {
    const { target, clientX, clientY, deltaX, deltaY, deltaMode } = event as WheelEvent
    const over = pictureAt(target), island = islandOf(target)
    if (!inside() || !over) return
    // HTML of the page scrolls by itself for as long as it can.
    if (island && scrollsIn(target as Element, island, deltaX, deltaY)) return
    const { left, top, width, height } = over.getBoundingClientRect()
    // Some browsers count lines or pages.
    const step = deltaMode === 1 ? 20 : deltaMode === 2 ? height : 1
    const by = { x: deltaX * step / width, y: deltaY * step / height }
    if (width > 0 && height > 0 && seats.wheel?.(over, { x: (clientX - left) / width, y: (clientY - top) / height }, by)) {
      // The page around the game stays where it is.
      return event.preventDefault()
    }
    each(reader => reader.wheel(deltaX, deltaY))
  }, { signal, passive: false })
  win.addEventListener("blur", clear, { signal })
  doc.addEventListener("visibilitychange", clear, { signal })

  return {
    /** Register a receiver until the returned function is called. */
    listen(reader: Receiver) {
      readers.add(reader)
      return () => void readers.delete(reader)
    },
    /** Say again where every pointer is, after a canvas changed its size under them. */
    refresh() {
      const root = element.getRootNode() as Document | ShadowRoot
      for (const event of resting.values()) {
        send(event, "move", owners.get(event.pointerId) ?? pictureAt(root.elementFromPoint(event.clientX, event.clientY)), 0, 0)
      }
    },
    taken: () => taken,
    clear,
    close: () => listeners.abort()
  }
}
