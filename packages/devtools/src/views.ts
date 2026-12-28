/**
 * The node, world and activity panels of the inspector.
 *
 * Values are read as own data properties only: a value's getters never run, and nothing is stringified whole.
 */
import * as Redacted from "effect/Redacted"
import type { Session } from "arcadekit"
import { Inspect } from "arcadekit/inspect"
import { icon } from "./icons.js"
import type { Log } from "./logs.js"
import type { Entry, Item } from "./tracking.js"

export type Tab = "nodes" | "activity" | "world"

/** What the panel hands each draw: one part of the game at the selected tick. A part is the page, or a session. */
export interface Frame {
  /** The path of the node that holds the session. The page and a bare session are at the empty path. */
  readonly at: string
  /** Asked for only by a tab that shows nodes, because a commit of the past has to be restored for it. */
  readonly nodes: () => readonly Inspect.Inspected[]
  /** The same node one tick earlier, for the fields that changed. A page does not remember it. */
  readonly before: (node: number) => Inspect.Inspected | undefined
  /** How the session of a node stands with its room. The root of a session answers for all of it. */
  readonly link: (path: string) => Session.Link | undefined
  /** What belongs to the whole part and to no node, shown with the root. */
  readonly whole: Readonly<Record<string, unknown>>
  /** What to know about these nodes before reading them. */
  readonly note: string | undefined
  /** Why there may be no nodes. */
  readonly missing: string
  readonly entries: readonly Entry[]
  readonly logs: () => readonly Log[]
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

/** What was logged, in one line. An object is only opened with its row. */
const lineOf = ({ cause, message }: Log): string =>
  (Array.isArray(message) ? message : [message]).map(part =>
    typeof part === "string" ? part.slice(0, 160) : Array.isArray(part) ? "[…]" : record(part) ? "{…}" : format(part)
  ).join(" ") || cause?.split("\n", 1)[0] || ""

/** One row of the activity tab. */
interface Line {
  readonly key: string
  readonly tick: number
  readonly kind: Item["kind"] | "Log"
  /** What the badge says. */
  readonly label: string
  readonly name: string
  readonly from: string
  readonly value: () => unknown
}

/** The tabs in the content of the window, until the signal says that another panel takes it over. */
export function views(doc: Document, render: () => void, select: (tick: number) => void, signal: AbortSignal) {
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
  for (const start of ["pointerdown", "keydown"]) content.addEventListener(start, () => { pressed = true }, { signal })
  for (const end of ["pointerup", "pointercancel", "contextmenu", "keyup", "blur"]) {
    doc.defaultView!.addEventListener(end, () => { pressed = false }, { signal })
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

  // Read only own data properties. Never run a getter or stringify an entire subtree.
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

  /** The rows of a list of nodes, with what the selected one holds right below its own. */
  function stack(
    { at, link }: Frame, nodes: readonly Inspect.Inspected[], nested: boolean,
    held: (node: Inspect.Inspected) => readonly HTMLElement[]
  ) {
    const keyOf = ({ id }: Inspect.Inspected) => at + "#" + id
    const found = nodes.findIndex(it => keyOf(it) === chosen), current = nodes[Math.max(0, found)]
    const shown = Math.max(limit, found + 1)
    const list = node("div", "stack")
    for (const it of nodes.slice(0, shown)) {
      const key = keyOf(it), names = it.path.split("/"), name = nested ? names.at(-1)! : it.path
      const row = button("node" + key, "node", () => {
        chosen = key
        render()
      }, node("strong", "", it.type), node("span", "muted", name === it.type ? "" : name),
      node("span", "status", link(it.path)?.status ?? ""), node("span", "muted", "#" + it.id))
      row.setAttribute("aria-pressed", String(it === current))
      row.title = it.path
      if (nested) row.style.marginLeft = Math.min(names.length - 1, 8) * 12 + "px"
      list.append(row)
      if (it === current) list.append(node("div", "held", ...held(it)))
    }
    content.append(list)
    if (nodes.length > shown) more("Show more nodes")
  }

  const more = (label: string) => content.append(button("more", "more", () => {
    limit += 80
    render()
  }, label))

  function world(key: string, held: Inspect.Inside): readonly HTMLElement[] {
    if (worldOf !== key) {
      worldOf = key
      entityIndex = undefined
    }
    const seen = Inspect.world(held, entityIndex)
    if (!seen) return []
    const { entity, size, components, relations, resources, systems } = seen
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
    const shown: HTMLElement[] = [node("div", "entities", node("strong", "", "Entity #"), jump,
      node("span", "muted", entity ? "gen " + entity.generation : "not live"),
      node("span", "total", String(size) + " live"), step("previous"), step("next"))]
    if (entity) {
      for (const [name, fields] of Object.entries(components)) shown.push(tree(name, fields, undefined, true, "component"))
      if (Object.keys(relations).length) shown.push(tree("Relations", relations, undefined, true))
    }
    if (Object.keys(resources).length) shown.push(tree("Resources", resources, undefined, true))
    if (systems.length) {
      const plan = Object.fromEntries(systems.map(s => [s.name, s.phase + (s.every > 1 ? " / " + s.every : "")]))
      shown.push(tree("Systems", plan, undefined, true))
    }
    return shown
  }

  /** What a node holds. A state goes by the name the node offers it under. */
  function holds(frame: Frame, it: Inspect.Inspected, root: boolean): readonly HTMLElement[] {
    const { owner, path, pose, props, seat, state } = it, was = frame.before(it.id), link = frame.link(path)
    const shown = state.map(({ name, value }, at) => tree(name, value, was?.state[at]?.value, true))
    if (pose !== undefined) shown.push(tree("Pose", pose, was?.pose, true))
    if (seat) shown.push(tree("Seat", seat, undefined, true))
    if (owner) shown.push(tree("Player", owner, undefined, true))
    if (!record(props) || Object.keys(props).length) shown.push(tree("Props", props))
    if (link) shown.push(tree("Link", link))
    if (root) for (const [name, value] of Object.entries(frame.whole)) shown.push(tree(name, value))
    return shown.length ? shown : [node("p", "muted", it.world ? "Its entities are under World." : "Holds no state.")]
  }

  /** Every row, from the newest tick to the oldest. What a tick logged comes after the rest of it. */
  function* lines({ entries, logs }: Frame): Generator<Line> {
    const happened = new Map(entries.map(({ rows, tick }) => [tick, rows]))
    const logged = new Map<number, Log[]>()
    for (const log of logs()) {
      const { tick = 0 } = log, found = logged.get(tick)
      if (found) found.push(log)
      else logged.set(tick, [log])
    }
    for (const tick of [...new Set([...happened.keys(), ...logged.keys()])].sort((a, b) => b - a)) {
      for (const [j, { from, kind, name, value }] of happened.get(tick)?.entries() ?? []) {
        yield { key: tick + "-" + j, tick, kind, label: kind, name, from, value: () => value }
      }
      for (const log of logged.get(tick) ?? []) {
        const { annotations, cause, id, level, message, node, time } = log
        yield {
          key: "log-" + id, tick, kind: "Log", label: level, name: lineOf(log), from: node?.type ?? "",
          value: () => ({
            message, ...(cause !== undefined && { cause }), ...(Object.keys(annotations).length && { annotations }),
            path: node?.path, time: new Date(time).toISOString()
          })
        }
      }
    }
  }

  function activity(frame: Frame) {
    const search = query.value.trim().toLowerCase()
    let shown = 0
    let any = false
    for (const { from, key, kind: is, label, name, tick, value } of lines(frame)) {
      any = true
      if (kind.value && is !== kind.value) continue
      if (search && !(name + " " + from).toLowerCase().includes(search)) continue
      if (shown++ === limit) return more("Show older activity")
      const control = button(key, "log", () => {
        selected = selected === key ? undefined : key
        select(tick)
      }, node("span", "muted", "t " + tick), node("span", "badge " + is + " " + label, label),
      node("strong", "", name), node("span", "muted", from))
      control.setAttribute("aria-expanded", String(key === selected))
      content.append(control)
      if (key === selected) content.append(tree(is, value(), undefined, true, "log"))
    }
    if (!shown) {
      content.append(any
        ? empty("No matching activity", "Change the filter to see other input, messages, transitions or logs.")
        : empty("No activity yet", "Input, messages, transitions and logs will appear here."))
    }
  }

  function draw(tab: Tab, frame: Frame) {
    const top = content.scrollTop
    const focus = (doc.activeElement as HTMLElement | null)?.dataset.key
    content.replaceChildren()
    try {
      if (tab === "activity") activity(frame)
      else {
        const nodes = frame.nodes(), worlds = nodes.filter(it => it.world), link = frame.link("")
        if (frame.note) content.append(node("p", "muted", frame.note))
        if (!nodes.length) {
          content.append(empty("No nodes", frame.missing))
          if (link) content.append(tree("Link", link, undefined, true))
        } else if (tab === "nodes") stack(frame, nodes, true, it => holds(frame, it, it === nodes[0]))
        else if (worlds.length) stack(frame, worlds, false, it => world(frame.at + "#" + it.id, it.world!))
        else content.append(empty("No ECS world", "No node here holds one."))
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

  /** The kind of the mark that one entry leaves on the timeline. */
  const marker = (rows: readonly Item[]) => rows.at(-1)?.kind

  return {
    draw,
    marker,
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
