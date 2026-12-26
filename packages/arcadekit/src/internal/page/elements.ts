/**
 * An element of the page for each control of a surface, for whoever does not see the canvas or does not use a pointer. A
 * screen reader reads and uses them, and Tab goes through them. They lie where the controls are and are not visible, and
 * a pointer goes through them. They have no state: each drawing writes what the controls say, and what is done with one
 * of them is told to `Hands`.
 */
import type { Live } from "../node/tree.js"
import { inside } from "../node/routing.js"
import type { Hands } from "./hands.js"
import type { Settled } from "./layout.js"

const mark = "data-arcadekit-control"
/** The element of a control that this one is, or is in. */
export const elementOf = (target: EventTarget | null) =>
  target instanceof Element ? target.closest<HTMLElement>(`[${mark}]`) : null

interface Entry {
  readonly element: HTMLElement
  /** What was written, by attribute. What the page wrote itself stays. */
  readonly said: Map<string, string>
  /** What it was made as. A control that becomes something else gets another element. */
  readonly tag: string
}

/** The tag of what a control is, or nothing for one that is only a look. */
function tagOf({ role, level, name }: Settled, modal: boolean): string | undefined {
  switch (role) {
    case "button": return "button"
    case "slider": return "input"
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
const whole: ReadonlySet<Settled["role"]> = new Set(["button", "slider", "image", "progressbar"])

const percent = (part: number, all: number) => `${all > 0 ? Math.round(part / all * 1e5) / 1e3 : 0}%`

export function elements(over: HTMLElement, box: HTMLElement, hands: Hands) {
  const entries = new Map<Live, Entry>(), nodes = new WeakMap<Element, Live>()
  const doc = over.ownerDocument, listeners = new AbortController(), { signal } = listeners
  let syncing = false
  const nodeAt = (target: EventTarget | null) => {
    const element = elementOf(target)
    return element ? nodes.get(element) : undefined
  }
  const active = () => (box.getRootNode() as Document | ShadowRoot).activeElement

  over.addEventListener("click", event => {
    const node = nodeAt(event.target)
    if (node) hands.use(node)
  }, { signal })
  over.addEventListener("input", event => {
    const node = nodeAt(event.target)
    if (!node || !(event.target instanceof HTMLInputElement)) return
    hands.set(node, event.target.valueAsNumber)
    // What the control says next is written, also when that is what it said before.
    entries.get(node)?.said.delete("value")
  }, { signal })
  over.addEventListener("focusin", event => {
    const node = nodeAt(event.target)
    if (node && node !== hands.focused) hands.reach(node)
  }, { signal })
  over.addEventListener("focusout", ({ relatedTarget }) => {
    // Another window has the focus for now, and this one gets it back.
    if (syncing || relatedTarget === null && !doc.hasFocus()) return
    if (!elementOf(relatedTarget)) hands.leave()
  }, { signal })

  function write({ element, said }: Entry, one: Settled, size: readonly [number, number], modal: boolean) {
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
    const { role, name, rect } = one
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
    say("style", `all:initial;pointer-events:none;position:absolute;overflow:clip;white-space:pre;${place}${clip}`)
    const usable = one.acts !== undefined || hands.scrolling.has(one.node)
    say("tabindex", !usable ? undefined : hands.scope && !inside(one.node, hands.scope) ? "-1" : "0")
    if (one.acts) say("disabled", one.disabled ? "" : undefined)
    // What the modal node is in cannot be left out with everything else that is not in it.
    say("inert", hands.inert(one.node) && !inside(hands.modal!, one.node) ? "" : undefined)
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

  /** Let the focus of the browser follow that of the page, and take it from nothing that is not ours. */
  function follow(had: boolean) {
    const now = active(), want = hands.focused && entries.get(hands.focused)?.element
    // With Tab the focus goes to a control and not to the surface, which would hold it on the way back.
    box.tabIndex = want ? -1 : 0
    if (want) {
      const nobody = now === null || now === doc.body
      if (now !== want && (had || now === box || elementOf(now) || nobody && hands.used)) want.focus({ preventScroll: true })
    } else if (had && !hands.focused) box.focus({ preventScroll: true })
  }

  return {
    /** Write what the controls of the surface are now. */
    sync(records: readonly Settled[], size: readonly [number, number]) {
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
        entries.get(node)!.element.remove()
        entries.delete(node)
      }
      for (const { one, tag, parent } of wanted) {
        let entry = entries.get(one.node)
        if (!entry) {
          entry = { element: doc.createElement(tag), said: new Map(), tag }
          entry.element.setAttribute(mark, "")
          nodes.set(entry.element, one.node)
          entries.set(one.node, entry)
        }
        write(entry, one, size, one === top)
        const into = parent ? entries.get(parent)!.element : over, at = next.get(into) ?? 0
        if (into.children[at] !== entry.element) into.insertBefore(entry.element, into.children[at] ?? null)
        next.set(into, at + 1)
      }
      syncing = false
      follow(had)
    },
    close: () => listeners.abort()
  }
}
