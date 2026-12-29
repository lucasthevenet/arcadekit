/**
 * An element of the page for each control of a surface, for whoever does not see the canvas or does not use a pointer. A
 * screen reader reads and uses them, and Tab goes through them. They lie where the controls are and are not visible, and
 * a pointer goes through them. They have no state: each drawing writes what the controls say, and what is done with one
 * of them is told to `Hands`.
 *
 * Two kinds are seen and take a pointer, because the browser does better there than a drawing: what a player writes in, and
 * HTML of the page. Where a canvas can draw them they are in it, at their place among the controls. Everywhere else they lie
 * over it, with holes where another control covers them.
 */
import type { Live } from "../node/tree.js"
import { inside } from "../node/routing.js"
import type { Held } from "../canvas.js"
import type { Hands } from "./hands.js"
import { holdMark } from "./holding.js"
import { type Island, meet, type Rect, type Settled } from "./layout.js"

const mark = "data-arcadekit-control"
const nearest = (target: EventTarget | null) => target instanceof Element ? target.closest<HTMLElement>(`[${mark}]`) : null
const isIsland = (element: Element | null) => element?.getAttribute(mark) === "html"
/** The element of a control that this one is, or is in. What is in HTML of the page belongs to the page. */
export const elementOf = (target: EventTarget | null) => {
  const found = nearest(target)
  return isIsland(found) ? null : found
}
/** Whether a player writes in this one. */
export const isField = (element: Element | null) => element?.getAttribute(mark) === "textbox"
/** The control whose HTML this is in. */
export const islandOf = (target: EventTarget | null) => {
  const found = nearest(target)
  return isIsland(found) ? found : null
}

/** Shows HTML in an element for as long as its control is there. */
export type Mounts = (into: HTMLElement, island: Island) => Mounted
interface Mounted {
  readonly show: () => void
  readonly close: () => void
}

interface Entry {
  readonly element: HTMLElement
  readonly island: Mounted | undefined
  /** What was written, by attribute. What the page wrote itself stays. */
  readonly said: Map<string, string>
  /** What it was made as. A control that becomes something else gets another element. */
  readonly tag: string
}

/** The tag of what a control is, or nothing for one that is only a look. */
function tagOf({ role, level, name }: Settled, modal: boolean): string | undefined {
  switch (role) {
    case "button": return "button"
    case "slider":
    case "textbox": return "input"
    case "html": return "div"
    case "heading": return `h${level ?? 1}`
    case "group": return name || modal ? "div" : undefined
    case "text":
    case "image":
    case "progressbar": return "span"
    case "none": return undefined
    default: {
      const unknown: never = role
      throw new TypeError(`Unknown role ${String(unknown)}`)
    }
  }
}
/** What is in one of these is a part of its look, and its name says it already. */
const whole: ReadonlySet<Settled["role"]> = new Set(["button", "slider", "image", "progressbar", "textbox", "html"])

const percent = (part: number, all: number) => `${all > 0 ? Math.round(part / all * 1e5) / 1e3 : 0}%`

/** What is left of an element without these parts of the surface, or nothing when it keeps all of itself. */
function without({ rect }: Settled, holes: readonly Rect[]): string {
  if (holes.length === 0) return ""
  const at = (x: number, y: number) => `${percent(x - rect.x, rect.width)} ${percent(y - rect.y, rect.height)}`
  const box = ({ x, y, width, height }: Rect) => [at(x, y), at(x + width, y), at(x + width, y + height), at(x, y + height), at(x, y)]
  // Between two parts the line goes back to where it began, so nothing lies between them.
  return `;clip-path:polygon(evenodd, ${[...box(rect), ...holes.flatMap(hole => [...box(hole), at(rect.x, rect.y)])].join(", ")})`
}

export function elements(over: HTMLElement, box: HTMLElement, hands: Hands, mounts: Mounts) {
  const entries = new Map<Live, Entry>(), nodes = new WeakMap<Element, Live>()
  const doc = over.ownerDocument, listeners = new AbortController(), { signal } = listeners
  let syncing = false, composing: EventTarget | null = null, last: Live | undefined, placed = ""
  /** What takes a pointer where a control covers one of the elements that are in a canvas. */
  const shields: HTMLElement[] = []
  const nodeAt = (target: EventTarget | null) => {
    const element = elementOf(target)
    return element ? nodes.get(element) : undefined
  }
  const active = () => (box.getRootNode() as Document | ShadowRoot).activeElement

  over.addEventListener("click", event => {
    const node = nodeAt(event.target)
    if (node) hands.use(node, event.timeStamp)
  }, { signal })
  over.addEventListener("input", event => {
    const node = nodeAt(event.target)
    if (!node || !(event.target instanceof HTMLInputElement)) return
    if (isField(event.target)) return hands.write(node, event.target.value)
    hands.set(node, event.target.valueAsNumber)
    // What the control says next is written, also when that is what it said before.
    entries.get(node)?.said.delete("value")
  }, { signal })
  over.addEventListener("keydown", event => {
    // Enter that ends what an input method composes is not meant for the field.
    if (event.key !== "Enter" || event.isComposing || event.repeat || !isField(elementOf(event.target))) return
    hands.press(nodeAt(event.target)!, event.timeStamp)
  }, { signal })
  over.addEventListener("compositionstart", ({ target }) => { composing = target }, { signal })
  over.addEventListener("compositionend", () => { composing = null }, { signal })
  over.addEventListener("focusin", event => {
    const node = nodeAt(event.target)
    if (node && node !== hands.focused) hands.reach(node)
  }, { signal })
  over.addEventListener("focusout", ({ relatedTarget }) => {
    // Another window has the focus for now, and this one gets it back.
    if (syncing || relatedTarget === null && !doc.hasFocus()) return
    if (!elementOf(relatedTarget)) hands.leave()
  }, { signal })

  /** Say what the state of a field says, unless it has not heard yet what is written there. */
  function fill(element: HTMLInputElement, node: Live, text: string) {
    if (element.value === text || composing === element || hands.busy(node)) return
    const { selectionStart, selectionEnd } = element, writing = element === active() && selectionStart !== null
    element.value = text
    // The caret goes to the end when a value is set.
    if (writing) element.setSelectionRange(selectionStart, selectionEnd)
  }

  function write({ element, said }: Entry, one: Settled, size: readonly [number, number], modal: boolean, front: number, holes: readonly Rect[], held: Held | undefined) {
    const say = (name: string, value: string | undefined) => {
      if (said.get(name) === value) return
      if (value === undefined) {
        said.delete(name)
        element.removeAttribute(name)
      } else {
        said.set(name, value)
        element.setAttribute(name, value)
      }
    }
    const { role, name, rect, field, island } = one, text = (field ?? island)?.text
    const place = whole.has(role) || role === "text" || role === "heading"
      ? `left:${percent(rect.x, size[0])};top:${percent(rect.y, size[1])};width:${percent(rect.width, size[0])};height:${percent(rect.height, size[1])}`
      // The place of an element is that in the surface, so what others are in is as large as that.
      : "inset:0"
    // The browser would scroll what is `hidden` to the element that gets its focus, and the control is what scrolls.
    // A finger that explores the screen finds nothing that is scrolled out of sight.
    const cut = one.scrolled && one.seen
    const clip = !cut ? "" : `;clip-path:inset(${[
      percent(cut.y, size[1]), percent(size[0] - cut.x - cut.width, size[0]),
      percent(size[1] - cut.y - cut.height, size[1]), percent(cut.x, size[0])
    ].join(" ")})`
    const base = `all:initial;position:absolute;box-sizing:border-box;${place}`
    if (text) {
      const inner = field
        ? `;padding:${field.padding.y[0]}px ${field.padding.x[1]}px ${field.padding.y[1]}px ${field.padding.x[0]}px;caret-color:${text.color}`
        : ";display:block;overflow:auto;overscroll-behavior:contain;user-select:text"
      const looks = `;font:${text.font};color:${text.color}${inner};pointer-events:${one.disabled ? "none" : "auto"}`
      say("drawable", held && "")
      const { zoom, size: { width, height }, opacity } = one
      // It has its size in the units of its own picture, and is then as large as the camera shows it.
      const scaled = zoom.x === 1 && zoom.y === 1 ? "" : `;width:${width}px;height:${height}px;transform:scale(${zoom.x},${zoom.y});transform-origin:0 0`
      // In a canvas the renderer does all else, with the element as it is by itself.
      say("style", held
        ? `all:initial;position:absolute;box-sizing:border-box;left:0;top:0;width:${width}px;height:${height}px${looks}`
        : `${base}${scaled};z-index:${front}${looks}${opacity === 1 ? "" : `;opacity:${opacity}`}${without(one, holes)}`)
    } else {
      // What is in a group can be seen, and the group itself draws nothing.
      const hidden = role === "group" ? "" : ";opacity:0"
      say("style", `${base};pointer-events:none;overflow:clip;white-space:pre${hidden}${clip}`)
    }
    const usable = one.acts !== undefined || hands.scrolling.has(one.node)
    say("tabindex", !usable ? undefined : hands.scope && !inside(one.node, hands.scope) ? "-1" : "0")
    if (one.acts) say("disabled", one.disabled ? "" : undefined)
    say(holdMark, hands.mark(one))
    // What the modal node is in cannot be left out with everything else that is not in it.
    say("inert", hands.inert(one.node) && !inside(hands.modal!, one.node) ? "" : undefined)
    if (island) return
    if (role === "text" || role === "heading") {
      if (said.get("text") !== name) {
        said.set("text", name)
        element.textContent = name
      }
      say("aria-live", one.live ? "polite" : undefined)
      return
    }
    say("aria-label", name || undefined)
    say("aria-modal", modal ? "true" : undefined)
    if (role === "button") return say("type", "button")
    if (field) {
      const { type, placeholder, maxLength, autocomplete } = field
      say("type", type)
      say("aria-placeholder", placeholder || undefined)
      say("maxlength", maxLength === undefined ? undefined : String(maxLength))
      say("autocomplete", autocomplete ?? "off")
      return fill(element as HTMLInputElement, one.node, String(one.value))
    }
    if (role !== "slider") say("role", role === "group" ? modal ? "dialog" : "group" : role === "image" ? "img" : role)
    if (role === "progressbar") {
      say("aria-valuemin", "0")
      say("aria-valuemax", String(one.range?.max ?? 1))
      say("aria-valuenow", String(one.value))
    }
    if (role === "slider") {
      const { min, max, step } = one.range!
      say("type", "range")
      say("min", String(min))
      say("max", String(max))
      say("step", step === undefined ? "any" : String(step))
      const value = String(one.value)
      if (said.get("value") !== value) {
        said.set("value", value)
        ;(element as HTMLInputElement).value = value
      }
    }
  }

  /** Tell the canvas where its elements are, from back to front, and what covers them. A click does not see what is drawn. */
  function place(records: readonly Settled[], { canvas, across, down }: Held, moved: boolean) {
    const under: Rect[] = [], all: { readonly on: HTMLElement | undefined; readonly id: number; readonly rect: Rect; readonly zoom: Settled["zoom"]; readonly seen: Rect | undefined }[] = []
    for (const one of records) {
      const { node, rect, zoom, seen } = one, part = seen && meet(seen, rect), there = part && part.width > 0 && part.height > 0 ? part : undefined
      if (one.field || one.island) {
        const on = entries.get(node)?.element
        if (!on) continue
        all.push({ on, id: node.id, rect, zoom, seen: there })
        if (there) under.push(there)
      } else if (seen && (one.solid || one.acts)) {
        const covers = under.some(rect => {
          const both = meet(rect, seen)
          return both !== undefined && both.width > 0 && both.height > 0
        })
        if (covers) all.push({ on: undefined, id: 0, rect: seen, zoom: { x: 1, y: 1 }, seen })
      }
    }
    const now = JSON.stringify([across, down, all.map(({ on: _, ...where }) => where)])
    if (now === placed && !moved) return
    placed = now
    let used = 0
    for (const { on, rect, zoom, seen } of all) {
      const at = { e: rect.x * across, f: rect.y * down }
      if (!on) {
        const shield = shields[used++] ??= shielding()
        canvas.updateElementGeometry(shield, { canvasTransform: { a: rect.width * across, d: rect.height * down, ...at } })
      } else if (!seen) canvas.clearElementGeometry(on)
      else {
        const canvasClip = { x: (seen.x - rect.x) / zoom.x, y: (seen.y - rect.y) / zoom.y, width: seen.width / zoom.x, height: seen.height / zoom.y }
        canvas.updateElementGeometry(on, { canvasTransform: { a: across * zoom.x, d: down * zoom.y, ...at }, canvasClip })
      }
    }
    for (const shield of shields.splice(used)) shield.remove()
  }
  function shielding() {
    const shield = doc.createElement("span")
    shield.setAttribute("drawable", "")
    shield.setAttribute("aria-hidden", "true")
    shield.style.cssText = "all:initial;position:absolute;left:0;top:0;width:1px;height:1px;pointer-events:auto"
    over.append(shield)
    return shield
  }

  /** Let the focus of the browser follow that of the page, and take it from nothing that is not ours. */
  function follow(had: boolean) {
    const now = active(), want = hands.focused && entries.get(hands.focused)?.element, moved = last !== hands.focused
    last = hands.focused
    // With Tab the focus goes to a control and not to the surface, which would hold it on the way back.
    box.tabIndex = want ? -1 : 0
    // It stays in HTML of the page until a player moves it with the keys of the controls.
    if (!moved && islandOf(now)) return
    if (want) {
      // A field that lost it does not take it back by itself, because that opens the keyboard of a phone.
      if (isField(want) && !moved && !had) return
      const nobody = now === null || now === doc.body
      if (now !== want && (had || now === box || elementOf(now) || nobody && hands.used)) want.focus({ preventScroll: true })
    } else if (had && !hands.focused) box.focus({ preventScroll: true })
  }

  return {
    element: (node: Live) => entries.get(node)?.element,
    /** Write what the controls of the surface are now. */
    sync(records: readonly Settled[], size: readonly [number, number], held?: Held) {
      let moved = false
      const solid = records.flatMap((one, front) => (one.solid || one.acts) && one.seen ? [{ front, seen: one.seen }] : [])
      const fronts = new Map(records.map((one, front) => [one.node, front]))
      const had = over.contains(active()), all = records.toSorted((a, b) => a.order - b.order)
      const gone = new Set(entries.keys()), next = new Map<Element, number>()
      const top = all.find(({ node, role }) => role === "group" && hands.modal && inside(node, hands.modal))
      syncing = true
      const wanted: { readonly one: Settled; readonly tag: string; readonly parent: Live | undefined }[] = []
      /** What the element of something in a control goes into. `null` when it gets none. */
      const holding = new Map<Live, Live | undefined | null>()
      for (const one of all) {
        const tag = tagOf(one, one === top), parent = one.within && holding.get(one.within)
        holding.set(one.node, parent === null || whole.has(one.role) ? null : tag === undefined ? parent : one.node)
        if (tag === undefined || parent === null) continue
        wanted.push({ one, tag, parent })
        gone.delete(one.node)
      }
      for (const { one, tag } of wanted) if (entries.has(one.node) && entries.get(one.node)!.tag !== tag) gone.add(one.node)
      for (const node of gone) {
        const { element, island } = entries.get(node)!
        island?.close()
        element.remove()
        entries.delete(node)
      }
      for (const { one, tag, parent } of wanted) {
        let entry = entries.get(one.node)
        if (!entry) {
          const element = doc.createElement(tag)
          element.setAttribute(mark, one.field ? "textbox" : one.island ? "html" : "")
          entry = { element, said: new Map(), tag, island: one.island && mounts(element, one.island) }
          nodes.set(entry.element, one.node)
          entries.set(one.node, entry)
        }
        const front = fronts.get(one.node)!
        // A click goes to an element also where something is drawn over it, so there it has a hole.
        const holes = !held && (one.field || one.island)
          ? solid.flatMap(other => other.front > front && one.seen && meet(one.seen, other.seen) || []).filter(({ width, height }) => width > 0 && height > 0) : []
        write(entry, one, size, one === top, front, holes, held)
        entry.island?.show()
        const into = parent ? entries.get(parent)!.element : over, at = next.get(into) ?? 0
        if (into.children[at] !== entry.element) {
          into.insertBefore(entry.element, into.children[at] ?? null)
          moved = true
        }
        next.set(into, at + 1)
      }
      if (held) place(records, held, moved)
      syncing = false
      follow(had)
    },
    close() {
      listeners.abort()
      for (const { island } of entries.values()) island?.close()
    }
  }
}
