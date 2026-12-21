// The semantics of DESIGN.md sections 4 to 6 in the smallest form that runs: front-to-back routing with latches,
// scope resolution, next-tick mail and a tree that is a pure function of (state, frames).

export type Sample = Readonly<Record<string, number | boolean>>
/** One entry per player. An absent action is neutral. */
export type Frames = Readonly<Record<string, Sample>>
type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json }
type Model = Readonly<Record<string, Json>>
interface Mail { readonly to: string; readonly born: number; readonly from: string | null; readonly tag: string; readonly body: Json }

export interface Context {
  readonly model: Model
  readonly key: string | null
  readonly input: Sample
  readonly player: string
  readonly from: string | null
  readonly body: Json
  readonly get: (scene: string, key?: string) => Model | undefined
  readonly emit: (tag: string, body: Json) => void
  readonly send: (scene: string, tag: string, body: Json, key?: string) => void
}
type Handler = ($: Context) => Model
export interface Scene {
  readonly name: string
  readonly uses?: readonly string[]
  readonly input?: readonly string[]
  readonly captures?: "all" | readonly string[]
  readonly init: Model
  readonly children?: (model: Model, players: readonly string[]) => readonly { readonly scene: Scene; readonly key?: string }[]
  readonly press?: Readonly<Record<string, Handler>>
  /** Messages by tag, events by "Scene.Tag". */
  readonly on?: Readonly<Record<string, Handler>>
  readonly step?: Handler
}

export interface Node {
  readonly path: string
  readonly scene: string
  readonly key: string | null
  readonly owner: string | null
  readonly born: number
  readonly model: Model
  /** Per player and button: 0 up, n held for n ticks, -1 held but not ours until released. */
  readonly latches: Readonly<Record<string, number>>
  readonly children: readonly Node[]
}
export interface State { readonly tick: number; readonly players: readonly string[]; readonly root: Node; readonly mail: readonly Mail[] }

const preorder = (node: Node): Node[] => [node, ...node.children.flatMap(preorder)]
/** Later siblings are in front of earlier ones and every child is in front of its parent. */
const frontToBack = (node: Node): Node[] => [...node.children.toReversed().flatMap(frontToBack), node]

export interface Routed { readonly latches: Readonly<Record<string, number>>; readonly input: Sample; readonly presses: readonly (readonly [string, string])[] }
export interface Listener {
  readonly id: string
  readonly owner: string | null
  readonly input: readonly string[]
  readonly handles: readonly string[]
  readonly captures: "all" | readonly string[]
  readonly latches: Readonly<Record<string, number>>
}

/** One pass per player and action. Used unchanged for the local stage and for the simulation stage. */
export function route(listeners: readonly Listener[], frames: Frames, players: readonly string[], globals: readonly string[]) {
  const routed = new Map<string, { latches: Record<string, number>; input: Record<string, number | boolean>; presses: [string, string][] }>()
  for (const l of listeners) routed.set(l.id, { latches: {}, input: {}, presses: [] })
  for (const player of players) for (const action of new Set(listeners.flatMap(l => l.input))) {
    const value = frames[player]?.[action] ?? false
    let open = true
    for (const l of listeners) {
      if (l.owner !== null && l.owner !== player) continue
      const out = routed.get(l.id)!
      if (l.input.includes(action)) {
        if (typeof value === "number") {
          const prior = out.input[action]
          const own = open ? value : 0
          out.input[action] = typeof prior === "number" && Math.abs(prior) >= Math.abs(own) ? prior : own
        } else {
          const id = `${player}/${action}`, before = l.latches[id] ?? 0
          const now = !value ? 0 : !open || before < 0 ? -1 : before + 1
          if (now !== 0) out.latches[id] = now
          out.input[action] = out.input[action] === true || now > 0
          if (now === 1 && l.handles.includes(action)) out.presses.push([player, action])
          if (now > 0 && l.handles.includes(action)) open = false // Handling a press captures the rest of the hold.
        }
      }
      if (l.captures === "all" ? !globals.includes(action) : l.captures.includes(action)) open = false
    }
  }
  return routed
}

const listener = (scene: Scene, node: Node): Listener => ({
  id: node.path, owner: node.owner, input: scene.input ?? [], handles: Object.keys(scene.press ?? {}),
  captures: scene.captures ?? [], latches: node.latches
})

export function program(root: Scene, registry: Readonly<Record<string, Scene>>, globals: readonly string[] = []) {
  function create(scene: Scene, path: string, key: string | null, owner: string | null, state: { tick: number; players: readonly string[] }, held: Frames, prior?: Node, model?: Model): Node {
    const own = model ?? prior?.model ?? scene.init
    // A node born while a button is down did not see its press.
    const stale = Object.fromEntries(state.players.flatMap(p => Object.entries(held[p] ?? {})
      .filter(([a, v]) => v === true && scene.input?.includes(a)).map(([a]) => [`${p}/${a}`, -1] as const)))
    return { path, scene: scene.name, key, owner, born: prior?.born ?? state.tick, model: own, latches: prior ? prior.latches : stale, children: [] }
  }
  function commit(scene: Scene, node: Node, models: ReadonlyMap<string, Pick<Node, "model" | "latches">>, state: { tick: number; players: readonly string[] }, held: Frames): Node {
    const children = (scene.children?.(node.model, state.players) ?? []).map(({ scene: child, key }) => {
      const path = `${node.path}/${child.name}${key === undefined ? "" : `:${key}`}`
      const prior = node.children.find(c => c.path === path), next = models.get(path)
      const made = create(child, path, key ?? null, key !== undefined && state.players.includes(key) ? key : node.owner, state, held, prior, next?.model)
      return commit(child, { ...made, latches: next?.latches ?? made.latches, children: prior?.children ?? [] }, models, state, held)
    })
    return { ...node, children }
  }
  function resolve(state: State, from: Node, name: string): readonly Node[] {
    for (let path = from.path; path !== ""; path = path.slice(0, Math.max(0, path.lastIndexOf("/")))) {
      const at = preorder(state.root).find(n => n.path === path)!
      const found = at.children.filter(c => c.scene === name)
      if (found.length) return found
      if (at.scene === name) return [at]
    }
    return []
  }
  function initial(players: readonly string[]): State {
    const at = { tick: 0, players }
    return { ...at, mail: [], root: commit(root, create(root, root.name, null, null, at, {}), new Map(), at, {}) }
  }
  function tick(state: State, frames: Frames): State {
    const nodes = preorder(state.root)
    const routed = route(frontToBack(state.root).map(n => listener(registry[n.scene]!, n)), frames, state.players, globals)
    const next = new Map<string, Pick<Node, "model" | "latches">>()
    const mail: Mail[] = []
    for (const node of nodes) {
      const scene = registry[node.scene]!, { input, latches, presses } = routed.get(node.path)!
      let model = node.model
      const run = (handler: Handler | undefined, extra: Partial<Context> = {}) => {
        if (!handler) return
        const outgoing: Mail[] = []
        model = handler({
          model, input, key: node.key, player: "", from: null, body: null, ...extra,
          // Other scenes are always read from the previous commit, whatever has already run in this tick.
          get: (name, key) => resolve(state, node, name).find(n => key === undefined || n.key === key)?.model,
          emit(tag, body) {
            for (const n of nodes) {
              if (registry[n.scene]!.uses?.includes(node.scene) && resolve(state, n, node.scene).includes(node)) {
                outgoing.push({ to: n.path, born: n.born, from: node.key, tag: `${node.scene}.${tag}`, body })
              }
            }
          },
          send(name, tag, body, key) {
            const target = resolve(state, node, name).find(n => key === undefined || n.key === key)
            if (target) outgoing.push({ to: target.path, born: target.born, from: node.key, tag, body })
          }
        })
        mail.push(...outgoing)
      }
      for (const m of state.mail) if (m.to === node.path && m.born === node.born) run(scene.on?.[m.tag], { from: m.from, body: m.body })
      for (const [player, action] of presses) run(scene.press?.[action], { player })
      run(scene.step)
      next.set(node.path, { model, latches })
    }
    const at = { tick: state.tick + 1, players: state.players }
    const top = next.get(state.root.path)!
    const tree = commit(root, { ...state.root, ...top }, next, at, frames)
    const alive = new Set(preorder(tree).map(n => `${n.path}@${n.born}`))
    return { ...at, root: tree, mail: mail.filter(m => alive.has(`${m.to}@${m.born}`)) }
  }
  const find = (state: State, path: string) => preorder(state.root).find(n => n.path === path)
  return { initial, tick, find, checkpoint: (state: State) => JSON.stringify(state) }
}
