/**
 * The tick of DESIGN.md as a pure function: route, deliver, step, settle, commit.
 * No types from `api/`: this file checks semantics, not signatures.
 */
export type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json }
export type Fields = Readonly<Record<string, Json>>
export type Frame = Readonly<Record<string, number | { readonly held: boolean; readonly pressed: boolean }>>
/** One frame per player, in slot order. */
export type Frames = Readonly<Record<string, Frame>>

export interface Rules {
  readonly name: string
  /** The key is a player, who owns this scene and everything inside it. */
  readonly owned?: true
  readonly input?: readonly string[]
  readonly init: (key: string) => Fields
  readonly children?: (model: Fields, players: readonly string[]) => readonly Child[]
  readonly captures?: true | readonly string[]
  readonly press?: Readonly<Record<string, ($: Turn) => void>>
  readonly step?: ($: Turn) => void
  readonly update?: Readonly<Record<string, ($: Turn, message: Fields) => void>>
  readonly on?: Readonly<Record<string, Readonly<Record<string, ($: Turn, event: Fields, from: string) => void>>>>
}
export interface Child { readonly rules: Rules; readonly key: string }
export const of = (rules: Rules, key = ""): Child => ({ rules, key })

/** A committed instance. The tree of these is the whole checkpoint. */
export interface Node { readonly name: string; readonly key: string; readonly model: Fields; readonly children: readonly Node[] }

export interface Turn {
  readonly key: string
  readonly model: Fields
  readonly input: (control: string) => number
  readonly read: (name: string, key?: string) => Fields | undefined
  readonly set: (patch: Fields) => void
  readonly emit: (tag: string, event?: Fields) => void
  readonly send: (to: string, tag: string, message?: Fields) => void
}

/** A live instance during one tick. `model` moves; `before` is what everyone else reads. */
interface Live extends Child { readonly parent: Live | undefined; readonly owner: string | undefined; readonly before: Fields; model: Fields; readonly kids: Live[] }
type Mail = { readonly depth: number; readonly from: Live; readonly tag: string; readonly body: Fields; readonly to: string | undefined }

const globals = new Set(["pause", "screenshot"])
const MaxDepth = 64

function wake(child: Child, node: Node, players: readonly string[], parent?: Live): Live {
  const live: Live = { ...child, parent, owner: child.rules.owned ? child.key : parent?.owner, before: node.model, model: node.model, kids: [] }
  const declared = child.rules.children?.(node.model, players) ?? []
  node.children.forEach((kid, i) => live.kids.push(wake(declared[i]!, kid, players, live)))
  return live
}
const preorder = (live: Live): Live[] => [live, ...live.kids.flatMap(preorder)]
const within = (live: Live | undefined, top: Live): boolean => live !== undefined && (live === top || within(live.parent, top))

/** Own children, then the children of each ancestor going up, then the root. The first level with an instance wins. */
export function resolve(from: Live, name: string): readonly Live[] {
  for (let at: Live | undefined = from; at; at = at.parent) {
    const found = at.kids.filter(kid => kid.rules.name === name)
    if (found.length) return found
    if (!at.parent && at.rules.name === name) return [at]
  }
  return []
}

/** The one scene that captures this control from this player, or undefined when everybody may see it. */
export function captor(order: readonly Live[], player: string, control: string) {
  if (globals.has(control)) return undefined
  return order.findLast(({ rules, owner }) => (owner === undefined || owner === player) &&
    (rules.captures === true || rules.captures?.includes(control)))
}

function birth({ rules, key }: Child, players: readonly string[]): Node {
  const model = rules.init(key)
  return { name: rules.name, key, model, children: (rules.children?.(model, players) ?? []).map(child => birth(child, players)) }
}
function commit(live: Live, players: readonly string[]): Node {
  const children = (live.rules.children?.(live.model, players) ?? []).map(child => {
    const kept = live.kids.find(kid => kid.rules === child.rules && kid.key === child.key)
    return kept ? commit(kept, players) : birth(child, players)
  })
  return { name: live.rules.name, key: live.key, model: live.model, children }
}

export function machine(root: Rules, players: readonly string[], log: (line: string) => void = () => {}) {
  function tick(state: Node, frames: Frames): Node {
    const top = wake(of(root, state.key), state, players)
    const order = preorder(top)
    const mail: Mail[] = []

    // 1. Route: a pure function of the last commit and this tick's frames.
    const visible = (live: Live, player: string, control: string) => {
      const winner = captor(order, player, control)
      return (live.owner === undefined || live.owner === player) && (!winner || within(live, winner))
    }
    const sample = (live: Live, control: string) => players.reduce((best, player) => {
      const raw = visible(live, player, control) ? frames[player]?.[control] : undefined
      const value = raw === undefined ? 0 : typeof raw === "number" ? raw : Number(raw.held)
      return Math.abs(value) > Math.abs(best) ? value : best
    }, 0)

    function run(live: Live, depth: number, handler: ($: Turn) => void) {
      handler({
        key: live.key,
        get model() { return live.model },
        input: control => sample(live, control),
        read: (name, key) => resolve(live, name).find(it => key === undefined || it.key === key)?.before,
        set: patch => { live.model = { ...live.model, ...patch } },
        emit: (tag, body = {}) => { mail.push({ depth, from: live, tag, body, to: undefined }) },
        send: (to, tag, body = {}) => { mail.push({ depth, from: live, tag, body, to }) }
      })
    }

    // 2. Deliver presses: scenes in tree order, controls in declaration order, players in slot order.
    for (const live of order) for (const control of live.rules.input ?? []) for (const player of players) {
      const raw = frames[player]?.[control]
      const handler = live.rules.press?.[control]
      if (handler && typeof raw === "object" && raw.pressed && visible(live, player, control)) run(live, 0, handler)
    }

    // 3. Step every scene once, in tree order.
    for (const live of order) if (live.rules.step) run(live, 0, live.rules.step)

    // 4. Settle: first in, first out, until nobody has anything left to say.
    for (let next = mail.shift(); next; next = mail.shift()) {
      const { depth, from, tag, body, to } = next
      if (depth > MaxDepth) throw new Error(`Message loop at ${from.rules.name}.${tag}`)
      const heard = to === undefined
        ? order.filter(live => live.rules.on?.[from.rules.name]?.[tag] && resolve(live, from.rules.name).includes(from))
        : resolve(from, to)
      for (const live of heard) {
        log(`${from.rules.name}${from.key && `(${from.key})`} ${to === undefined ? "emits" : "sends"} ${tag} to ${live.rules.name}`)
        run(live, depth + 1, $ => to === undefined
          ? live.rules.on![from.rules.name]![tag]!($, body, from.key)
          : live.rules.update![tag]!($, body))
      }
    }

    // 5. Commit: children follow from the new models.
    return commit(top, players)
  }
  return { start: () => birth(of(root), players), tick }
}

/** What the local tree lets through to the simulation. Locals run first and are never rolled back. */
export function filter(local: Rules, state: Node, players: readonly string[], raw: Frames): Frames {
  const order = preorder(wake(of(local), state, players))
  return Object.fromEntries(Object.entries(raw).map(([player, frame]) =>
    [player, Object.fromEntries(Object.entries(frame).filter(([control]) => !captor(order, player, control)))]))
}
