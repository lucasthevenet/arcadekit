/** The smallest runtime that has the semantics of DESIGN.md: focus, rounds, reconciliation, checkpoints. */

export type Model = Readonly<Record<string, number | string | boolean | readonly string[]>>
export interface Tagged { readonly tag: string; readonly [field: string]: number | string }
/** A resolved player frame: presses in order and continuous values. Recorded and sent as is. */
export interface Frame { readonly presses: readonly string[]; readonly values: Readonly<Record<string, number>> }
export type Frames = Readonly<Record<string, Frame>>

export interface Turn {
  readonly model: Model
  readonly key: string | undefined
  readonly tick: number
  readonly from: string | undefined
  /** Other scenes as they were when this round began. */
  readonly read: (name: string, key?: string) => Model | undefined
  readonly value: (action: string) => number
  readonly set: (patch: Model) => void
  readonly emit: (event: Tagged) => void
  readonly send: (name: string, message: Tagged, key?: string) => void
}
type Handler = ($: Turn, payload: Tagged) => void

export interface Definition {
  readonly name: string
  readonly init: () => Model
  readonly captures?: "all" | readonly string[]
  readonly children?: (model: Model, roster: readonly string[]) => readonly Selected[]
  /** Keys are "Scene.Event" or an action such as "Helm.boost". */
  readonly on?: Readonly<Record<string, Handler>>
  readonly update?: Readonly<Record<string, Handler>>
  readonly step?: ($: Turn) => void
}
export interface Selected { readonly scene: Definition; readonly key?: string; readonly owner?: string }

export interface Node {
  readonly path: string
  readonly parent: string | undefined
  readonly key: string | undefined
  readonly owner: string | undefined
  /** Position in the order of mounting. The later of two siblings is in front. */
  readonly serial: number
  readonly model: Model
}
/** Everything in here is plain data. It is the checkpoint. */
export interface State {
  readonly tick: number
  readonly serial: number
  readonly roster: readonly string[]
  readonly nodes: readonly Node[]
}
interface Live extends Node { readonly scene: Definition }

const byText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0

/** Find definitions again by asking each committed parent what it selects. No scene registry is needed. */
function resolve(root: Definition, state: State): readonly Live[] {
  const found = new Map<string, Definition>([[root.name, root]])
  const visit = (path: string, scene: Definition) => {
    const node = state.nodes.find(n => n.path === path)!
    for (const child of scene.children?.(node.model, state.roster) ?? []) {
      const at = pathOf(path, child)
      found.set(at, child.scene)
      visit(at, child.scene)
    }
  }
  visit(root.name, root)
  return state.nodes.map(node => ({ ...node, scene: found.get(node.path)! }))
}
const pathOf = (parent: string, child: Selected) =>
  `${parent}/${child.scene.name}${child.key === undefined ? "" : `:${child.key}`}`
const inside = (path: string, ancestor: string) => path === ancestor || path.startsWith(ancestor + "/")

/** Parents before children, older siblings before newer ones. The last scene is the frontmost. */
export function focusOrder<N extends Node>(nodes: readonly N[]): readonly N[] {
  const walk = (parent: string | undefined): readonly N[] => nodes.filter(n => n.parent === parent)
    .sort((a, b) => a.serial - b.serial).flatMap(n => [n, ...walk(n.path)])
  return walk(undefined)
}

/** The frontmost scene that captures this action for this player. */
export function captor(nodes: readonly Live[], player: string, action: string): Live | undefined {
  return focusOrder(nodes).findLast(({ scene: { captures }, owner }) => captures !== undefined &&
    (owner === undefined || owner === player) &&
    (captures === "all" || captures.includes(action) || captures.includes(action.split(".")[0]!)))
}
const hears = (nodes: readonly Live[], node: Node, player: string, action: string) => {
  if (node.owner !== undefined && node.owner !== player) return false
  const winner = captor(nodes, player, action)
  return winner === undefined || inside(node.path, winner.path)
}
export const listeners = (root: Definition, state: State, player: string, action: string) => {
  const nodes = resolve(root, state)
  return nodes.filter(n => hears(nodes, n, player, action)).map(n => n.path)
}

interface Delivery { readonly to: string; readonly handler: string; readonly from: string | undefined; readonly payload: Tagged }
interface Sent extends Delivery { readonly sender: number; readonly sequence: number }

export interface Options {
  /** Visit scenes in reverse. The result must not change. */
  readonly reverse?: boolean
  readonly trace?: (line: string) => void
}
const maxRounds = 64

export function tick(root: Definition, state: State, frames: Frames, options: Options = {}): State {
  const nodes = resolve(root, state)
  const order = nodes.map(n => n.path)
  let committed = new Map(nodes.map(n => [n.path, n.model]))
  const now = state.tick + 1

  /** Own children first, then outward: each ancestor and its children. */
  const lookup = (from: string, name: string, key?: string): Live | undefined => {
    const matches = (n: Live) => n.scene.name === name && (key === undefined || n.key === key)
    for (let at: string | undefined = from; at !== undefined; at = nodes.find(n => n.path === at)!.parent) {
      const found = nodes.find(n => n.path === at && at !== from && matches(n)) ?? nodes.find(n => n.parent === at && matches(n))
      if (found) return found
    }
    return undefined
  }

  let inbox: readonly Delivery[] = []
  for (let round = 0; ; round++) {
    if (round > maxRounds) throw new Error("TickFailed: scenes keep answering each other")
    const next = new Map(committed)
    const outbox: Sent[] = []
    for (const node of options.reverse ? nodes.toReversed() : nodes) {
      const sender = order.indexOf(node.path)
      let sequence = 0
      const turn = (from: string | undefined): Turn => ({
        get model() { return next.get(node.path)! },
        key: node.key, tick: now, from,
        read: (name, key) => {
          const found = lookup(node.path, name, key)
          return found && committed.get(found.path)
        },
        value: action => node.owner !== undefined && hears(nodes, node, node.owner, action)
          ? frames[node.owner]?.values[action] ?? 0 : 0,
        set: patch => { next.set(node.path, { ...next.get(node.path)!, ...patch }) },
        emit: payload => {
          for (const other of nodes) {
            const handler = `${node.scene.name}.${payload.tag}`
            if (other.scene.on?.[handler] && lookup(other.path, node.scene.name, node.key)?.path === node.path) {
              outbox.push({ to: other.path, handler, from: node.key, payload, sender, sequence: sequence++ })
            }
          }
        },
        send: (name, payload, key) => {
          const target = lookup(node.path, name, key)
          if (target) outbox.push({ to: target.path, handler: payload.tag, from: undefined, payload, sender, sequence: sequence++ })
        }
      })
      if (round === 0) {
        for (const player of state.roster) for (const action of frames[player]?.presses ?? []) {
          const react = node.scene.on?.[action]
          if (react && hears(nodes, node, player, action)) react(turn(player), { tag: action })
        }
        node.scene.step?.(turn(undefined))
      }
      for (const { to, handler, from, payload } of inbox) {
        if (to === node.path) (node.scene.on?.[handler] ?? node.scene.update![handler]!)(turn(from), payload)
      }
    }
    committed = next
    // Sorting by sender makes delivery independent of the order in which scenes ran.
    outbox.sort((a, b) => a.sender - b.sender || a.sequence - b.sequence)
    for (const { sender, to, payload } of outbox) options.trace?.(`round ${round + 1}  ${order[sender]} -> ${to}  ${JSON.stringify(payload)}`)
    if (outbox.length === 0) break
    inbox = outbox
  }
  return reconcile(root, { ...state, tick: now, nodes: state.nodes.map(n => ({ ...n, model: committed.get(n.path)! })) })
}

function reconcile(root: Definition, state: State): State {
  let { serial } = state
  const nodes: Node[] = []
  const visit = (path: string, parent: string | undefined, owner: string | undefined, { scene, key }: Selected) => {
    const node = state.nodes.find(n => n.path === path) ??
      { path, parent, key, owner, serial: serial++, model: scene.init() }
    nodes.push(node)
    for (const child of scene.children?.(node.model, state.roster) ?? []) {
      visit(pathOf(path, child), path, child.owner ?? owner, child)
    }
  }
  visit(root.name, undefined, undefined, { scene: root })
  return { ...state, serial, nodes }
}

export const start = (root: Definition, roster: readonly string[]): State =>
  reconcile(root, { tick: 0, serial: 0, roster: roster.toSorted(byText), nodes: [] })
