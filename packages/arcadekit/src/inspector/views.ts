/**
 * The tree, world and activity panels of the inspector.
 *
 * Values are read as own data properties only: a model's getters never run, and nothing is stringified whole.
 */
import * as Redacted from "effect/Redacted"
import type { Shown } from "./source.js"
import { icon } from "./icons.js"
import type { Entry, Item } from "./tracking.js"

export type Tab = "scenes" | "activity" | "world"

/** What the panel hands each draw: the nodes of the selected tick and how to reach the one before it. */
export interface Frame {
  readonly tick: number
  readonly nodes: readonly Shown[]
  /** The model one tick earlier, by `at` and path, for the fields that changed. */
  readonly before: ReadonlyMap<string, unknown>
  readonly entries: readonly Entry[]
}

const record = (value: unknown): value is object =>
  typeof value === "object" && value !== null && !Redacted.isRedacted(value)

function field(value: unknown, key: string): unknown {
  if (!record(value)) return
  const descriptor = Object.getOwnPropertyDescriptor(value, key)
  return descriptor && "value" in descriptor ? descriptor.value : undefined
}

function format(value: unknown): string {
  if (Redacted.isRedacted(value)) return "<redacted>"
  if (typeof value === "string") return JSON.stringify(value.length > 160 ? value.slice(0, 160) + "…" : value)
  if (typeof value === "function") return "ƒ"
  return String(value)
}

export const keyOf = (node: Pick<Shown, "at" | "path">) => node.at + "|" + node.path

export function views(doc: Document, render: () => void, select: (tick: number) => void) {
  const content = doc.getElementById("content")!
  const query = doc.querySelector<HTMLInputElement>("#query")!
  const kind = doc.querySelector<HTMLSelectElement>("#kind")!
  let chosen: string | undefined
  let worldOf: string | undefined
  let entityIndex: number | undefined
  let selected: string | undefined
  let limit = 80
  const toggled = new Set<string>()
  // A draw replaces the control under a press, and a control replaced before the release never clicks. Chrome does not
  // match `:active` from a script, so the press is followed by its own events.
  let pressed = false
  for (const start of ["pointerdown", "keydown"]) content.addEventListener(start, () => { pressed = true })
  for (const end of ["pointerup", "pointercancel", "contextmenu", "keyup", "blur"]) {
    doc.defaultView!.addEventListener(end, () => { pressed = false })
  }

  function node<K extends keyof HTMLElementTagNameMap>(tag: K, style: string, ...children: (Node | string)[]) {
    const element = doc.createElement(tag)
    element.className = style
    element.append(...children)
    return element
  }

  function button(key: string, style: string, click: () => void, ...children: (Node | string)[]) {
    const element = node("button", style, ...children)
    element.dataset.key = key
    element.onclick = click
    return element
  }

  const empty = (title: string, hint: string) =>
    node("div", "empty", node("strong", "", title), node("p", "", hint))

  // Read only own data properties. Never run a model's getters or stringify an entire subtree.
  function tree(name: string, value: unknown, prior?: unknown, open = false, path = "", depth = 0): HTMLElement {
    const key = path + "/" + encodeURIComponent(name)
    const label = node("span", "key", name)
    if (!record(value)) {
      const leaf = node("div", "leaf", label)
      const changed = !Object.is(value, prior) && prior !== undefined && !record(prior)
      if (changed) leaf.append(node("del", "", format(prior)), node("span", "arrow", "→"))
      leaf.append(node("code", changed ? "changed" : typeof value, format(value)))
      return leaf
    }
    const keys = Object.keys(value)
    const count = String(keys.length)
    const expanded = toggled.has(key) !== open && keys.length > 0 && depth < 14
    const chevron = node("span", "arrow")
    chevron.innerHTML = icon("chevron")
    const row = button(key, "branch", () => {
      if (toggled.has(key)) toggled.delete(key)
      else toggled.add(key)
      render()
    }, chevron, label, node("span", "arity", Array.isArray(value) ? "[" + count + "]" : "{" + count + "}"))
    row.setAttribute("aria-expanded", String(expanded))
    row.disabled = !keys.length || depth >= 14
    const group = node("div", depth ? "nested" : "group", row)
    if (!expanded) return group
    const body = node("div", "children")
    for (const property of keys.slice(0, 100)) {
      body.append(tree(property, field(value, property), field(prior, property), false, key, depth + 1))
    }
    if (keys.length > 100) body.append(node("div", "muted", String(keys.length - 100) + " more fields in checkpoint"))
    group.append(body)
    return group
  }

  /** The node list, and the one node the other tabs read. */
  function stack(frame: Frame): Shown | undefined {
    if (!frame.nodes.some(it => keyOf(it) === chosen)) chosen = undefined
    const current = frame.nodes.find(it => keyOf(it) === chosen) ?? frame.nodes[0]
    const list = node("div", "stack")
    for (const it of frame.nodes) {
      const key = keyOf(it)
      const row = button("node" + key, "scene", () => {
        chosen = key
        render()
      }, node("span", "lamp " + (it.tier === "local" ? "" : "active"), ""), node("strong", "", it.name),
      node("span", "muted", it.key === null ? it.path : ":" + it.key),
      node("span", "status", it.link ? it.link.status : it.tier),
      node("span", "muted", "t " + it.mounted))
      row.setAttribute("aria-pressed", String(current !== undefined && keyOf(current) === key))
      row.title = it.path
      list.append(row)
    }
    content.append(list)
    return current
  }

  function world(current: Shown) {
    const inspect = current.plan?.["~arcadekit/World"].inspect
    if (!inspect || current.world === undefined) {
      content.append(empty("No ECS world", "Select a scene with a world to inspect entities and systems."))
      return
    }
    if (worldOf !== keyOf(current)) {
      worldOf = keyOf(current)
      entityIndex = undefined
    }
    const seen = inspect(current.world, entityIndex)
    const { entity, size, components, relations, resources, plan } = seen
    const step = (title: "previous" | "next") => {
      const index = seen[title]
      const control = button(title, "icon", () => {
        entityIndex = index!
        render()
      })
      control.innerHTML = icon(title)
      control.setAttribute("aria-label", (title === "next" ? "Next" : "Previous") + " entity")
      control.disabled = index === undefined
      return control
    }
    const jump = node("input", "entity")
    jump.type = "number"
    jump.min = "0"
    jump.placeholder = "–"
    jump.setAttribute("aria-label", "Entity index")
    jump.value = String(entityIndex ?? entity?.index ?? "")
    jump.onfocus = () => jump.select()
    jump.onchange = () => {
      const target = jump.valueAsNumber
      entityIndex = Number.isSafeInteger(target) && target >= 0 ? target : undefined
      render()
    }
    jump.onkeydown = event => { if (event.key === "Enter") jump.blur() }
    content.append(node("div", "entities", node("strong", "", "Entity #"), jump,
      node("span", "muted", entity ? "gen " + entity.generation : "not live"),
      node("span", "total", String(size) + " live"), step("previous"), step("next")))
    if (entity) {
      for (const [name, fields] of Object.entries(components)) content.append(tree(name, fields, undefined, true, "component"))
      if (Object.keys(relations).length) content.append(tree("Relations", relations, undefined, true))
    }
    if (Object.keys(resources).length) content.append(tree("Resources", resources, undefined, true))
    if (plan.length) {
      const steps = Object.fromEntries(plan.map(({ name, phase, every, reads, writes, changes }) => [name, {
        phase, ...every > 1 && { every },
        ...reads.length > 0 && { reads: reads.join(", ") }, ...writes.length > 0 && { writes: writes.join(", ") },
        ...changes.length > 0 && { changes: changes.join(", ") }
      }]))
      content.append(tree("Plan", steps, undefined, true))
    }
  }

  function scene(frame: Frame, current: Shown) {
    content.append(tree("Model", current.model, frame.before.get(keyOf(current)), true))
    if (Object.keys(current.props).length) content.append(tree("Props", current.props))
    if (current.timers.length) {
      content.append(tree("Timers", Object.fromEntries(current.timers.map(t => [t.key, t.tag + " at " + t.due]))))
    }
    if (current.link) content.append(tree("Link", current.link))
    content.append(tree("Random state", current.random))
  }

  function activity(frame: Frame) {
    const search = query.value.trim().toLowerCase()
    let shown = 0
    let any = false
    for (let i = frame.entries.length - 1; i >= 0; i--) {
      const entry = frame.entries[i]!
      for (const [j, item] of entry.rows.entries()) {
        any = true
        if (kind.value && item.kind !== kind.value) continue
        if (search && !(item.name + " " + item.scene).toLowerCase().includes(search)) continue
        if (shown++ === limit) {
          content.append(button("more", "more", () => {
            limit += 80
            render()
          }, "Show older activity"))
          return
        }
        const key = item.tick + "-" + j
        const control = button(key, "log", () => {
          selected = selected === key ? undefined : key
          select(item.tick)
        }, node("span", "muted", "t " + item.tick), node("span", "badge " + item.kind, item.kind),
        node("strong", "", item.name), node("span", "muted", item.scene))
        control.setAttribute("aria-expanded", String(key === selected))
        content.append(control)
        if (key === selected) content.append(tree(item.kind, item.value, undefined, true, "log"))
      }
    }
    if (!shown) {
      content.append(any
        ? empty("No matching activity", "Change the filter to see other input, messages or transitions.")
        : empty("No activity yet", "Input, messages and transitions will appear here."))
    }
  }

  function draw(tab: Tab, frame: Frame) {
    const top = content.scrollTop
    const focus = (doc.activeElement as HTMLElement | null)?.dataset.key
    content.replaceChildren()
    try {
      if (tab === "activity") activity(frame)
      else {
        const current = stack(frame)
        if (!current) content.append(empty("No nodes", "The tree has not committed a tick yet."))
        else if (tab === "world") world(current)
        else scene(frame, current)
      }
    } catch {
      content.replaceChildren(empty("Cannot display this value", "Try another tick or export a checkpoint."))
    }
    if (focus) {
      const target = [...content.querySelectorAll("button")].find(el => el.dataset.key === focus)
      target?.focus({ preventScroll: true })
    }
    content.scrollTop = top
  }

  /** The item rows of one entry, for the timeline marks. */
  const marker = (rows: readonly Item[]) => rows.at(-1)?.kind

  return {
    draw,
    marker,
    /** The node the other panels read, so the collision overlay follows the selection. */
    get chosen() { return chosen },
    reset() {
      selected = undefined
      limit = 80
      content.scrollTop = 0
    },
    get active() {
      return pressed || doc.activeElement?.className === "entity"
    }
  }
}
