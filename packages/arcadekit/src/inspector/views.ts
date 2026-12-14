import * as Redacted from "effect/Redacted"
import { items, type Entry, type Instance } from "./history.js"
import { icon } from "./shell.js"

export type Tab = "scenes" | "activity" | "world"

function state(instance: Instance) {
  return instance.state as { tick: number; model: unknown; props: unknown; prepared: unknown; randomState: number; world: unknown }
}

function record(value: unknown): value is object {
  return typeof value === "object" && value !== null && !Redacted.isRedacted(value)
}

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

export function views(doc: Document, render: () => void, select: (index: number) => void) {
  const content = doc.getElementById("content")!
  const query = doc.querySelector<HTMLInputElement>("#query")!
  const kind = doc.querySelector<HTMLSelectElement>("#kind")!
  let sceneId: number | undefined
  let worldId: number | undefined
  let entityIndex: number | undefined
  let selected: string | undefined
  let limit = 80
  const toggled = new Set<string>()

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

  function empty(title: string, hint: string) {
    return node("div", "empty", node("strong", "", title), node("p", "", hint))
  }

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
    if (expanded) {
      const body = node("div", "children")
      for (const property of keys.slice(0, 100)) {
        body.append(tree(property, field(value, property), field(prior, property), false, key, depth + 1))
      }
      if (keys.length > 100) body.append(node("div", "muted", String(keys.length - 100) + " more fields in checkpoint"))
      group.append(body)
    }
    return group
  }

  function scenes(entry: Entry, previous: Entry | undefined, tab: Tab) {
    const { sample, commit } = entry
    const { scenes, current } = sample
    if (!scenes.some(s => s.id === sceneId)) sceneId = undefined
    const instance = scenes.find(s => s.id === (sceneId ?? current.id))!
    const data = state(instance)
    const prior = previous?.sample.scenes.find(s => s.id === instance.id)
    const stack = node("div", "stack")
    for (const scene of scenes) {
      const row = button("scene" + scene.id, "scene", () => {
        sceneId = scene.id === current.id ? undefined : scene.id
        render()
      }, node("span", "lamp " + scene.status), node("strong", "", scene.name),
      node("span", "muted", "#" + scene.id), node("span", "status", scene.status),
      node("span", "muted", "t " + scene.state.tick))
      row.setAttribute("aria-pressed", String(instance.id === scene.id))
      if (scene.id === current.id) row.title = "Foreground scene"
      stack.append(row)
    }
    if (sample.pending !== undefined) stack.append(node("div", "pending", "Loading transition #" + sample.pending))
    content.append(stack)
    if (tab === "world") {
      const inspect = instance.scene.spec.world?.["~arcadekit/World"].inspect
      if (!inspect) {
        content.append(empty("No ECS world", "Select a scene with a world to inspect entities and systems."))
        return
      }
      if (worldId !== instance.id) {
        worldId = instance.id
        entityIndex = undefined
      }
      const world = inspect(data.world, entityIndex)
      const { entity, size, components, relations, resources, systems } = world
      const step = (title: "previous" | "next") => {
        const index = world[title]
        const control = button(title, "icon", () => { entityIndex = index!; render() })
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
        for (const [name, fields] of Object.entries(components)) {
          content.append(tree(name, fields, undefined, true, "component"))
        }
        if (Object.keys(relations).length) content.append(tree("Relations", relations, undefined, true))
      }
      if (Object.keys(resources).length) content.append(tree("Resources", resources, undefined, true))
      if (systems.length) {
        const plan = Object.fromEntries(systems.map(s => [s.name, s.phase + (s.every > 1 ? " / " + s.every : "")]))
        content.append(tree("Systems", plan, undefined, true))
      }
      return
    }
    content.append(tree("Model", data.model, prior && state(prior).model, true))
    const input = commit?.frames.find(f => f.slot.id === instance.id)?.frame.input
    if (input && Object.keys(input).length) content.append(tree("Input", input, undefined, true))
    if (instance.scene.spec.props) content.append(tree("Props", data.props))
    if (instance.scene.spec.prepared) content.append(tree("Prepared", data.prepared))
    content.append(tree("Random state", data.randomState))
  }

  function activity(entries: readonly Entry[]) {
    const search = query.value.trim().toLowerCase()
    let shown = 0
    let any = false
    for (let i = entries.length - 1; i >= 1; i--) {
      for (const [j, item] of items(entries[i]!).rows.entries()) {
        any = true
        if (kind.value && item.kind !== kind.value) continue
        if (search && !(item.name + " " + item.scene).toLowerCase().includes(search)) continue
        if (shown++ === limit) {
          content.append(button("more", "more", () => { limit += 80; render() }, "Show older activity"))
          return
        }
        const key = item.tick + "-" + j
        const control = button(key, "log", () => {
          selected = selected === key ? undefined : key
          select(i)
        }, node("span", "muted", "t " + item.tick), node("span", "badge " + item.kind, item.kind),
        node("strong", "", item.name), node("span", "muted", item.scene + (item.id ? " #" + item.id : "")))
        control.setAttribute("aria-expanded", String(key === selected))
        content.append(control)
        if (key === selected) content.append(tree(item.kind, item.value, undefined, true, "log"))
      }
    }
    if (!shown) {
      content.append(any
        ? empty("No matching activity", "Change the filter to see other actions, events or transitions.")
        : empty("No activity yet", "Actions, rejections, events and transitions will appear here."))
    }
  }

  function draw(tab: Tab, entries: readonly Entry[], index: number) {
    const top = content.scrollTop
    const focus = (doc.activeElement as HTMLElement | null)?.dataset.key
    content.replaceChildren()
    try {
      if (tab === "activity") activity(entries)
      else scenes(entries[index]!, entries[index - 1], tab)
    } catch {
      content.replaceChildren(empty("Cannot display this value", "Try another tick or export a checkpoint."))
    }
    if (focus) {
      const target = [...content.querySelectorAll("button")].find(el => el.dataset.key === focus)
      target?.focus({ preventScroll: true })
    }
    content.scrollTop = top
  }
  return {
    draw,
    reset() { selected = undefined; limit = 80; content.scrollTop = 0 },
    get active() { return content.matches(":active") || doc.activeElement?.className === "entity" }
  }
}
