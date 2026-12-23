/**
 * A small model of the tick as a pure function: admit, route, round 0, more rounds, commit. Both tiers run it.
 * It imports nothing from the package, so that a mistake in the shipped kernel cannot hide in it.
 */
export type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json }
export type Model = Readonly<Record<string, Json>>

// What enters a tick --------------------------------------------------------------------------------------------------

/** `pressed` is the edge found when the device was sampled. A tap shorter than a tick is pressed and not held. */
export interface Button { readonly held: boolean; readonly pressed: boolean }
/** What a player did with one action: where an axis stands, a button, or the data of every choice made. */
export type Entry = number | Button | readonly Json[]
/**
 * A message from outside the tick, addressed by path: what a view or an Effect tells its own local scene, and what a
 * session's authority tells a scene of the simulation.
 */
export interface Note { readonly to: string; readonly tag: string; readonly body?: Json }
export interface Frame {
  readonly actions: Readonly<Record<string, Entry>>
  /** Press groups: for each physical button that went down and drives several actions, those actions. */
  readonly groups: readonly (readonly string[])[]
  readonly notes: readonly Note[]
}
export interface Fact { readonly scene: string; readonly key: string | null; readonly tag: string; readonly body: Json }
export interface Input {
  /** Members in slot order. */
  readonly roster: readonly string[]
  readonly frames: Readonly<Record<string, Frame>>
  /** Local tier only: what the scenes of a session emitted in ticks it has just confirmed. */
  readonly confirmed?: readonly Fact[]
  /** The member whose notes a simulation takes. Nobody by default. */
  readonly authority?: string
}
export const neutral: Frame = { actions: {}, groups: [], notes: [] }
export const isButton = (entry: Entry | undefined): entry is Button => typeof entry === "object" && "held" in entry

// What an author writes -----------------------------------------------------------------------------------------------

export interface Transition {
  readonly model: Model
  readonly evolve: (patch: Model) => Transition
  readonly emit: (tag: string, body?: Json) => Transition
  readonly send: (scene: string, tag: string, body?: Json, key?: string) => Transition
  readonly after: (key: string, ticks: number, tag: string) => Transition
  readonly cancel: (key: string) => Transition
}
export interface Turn extends Transition {
  readonly key: string | null
  readonly props: Model
  readonly tick: number
  readonly body: Json
  /** The key of the scene that emitted the message being handled. */
  readonly from: string | null
  /** Who pressed or chose. */
  readonly player: string | null
  readonly input: (action: string) => number
  /** Other scenes as they were when this round began. */
  readonly get: (scene: string, key?: string) => Model | undefined
  readonly all: (scene: string) => ReadonlyMap<string | null, Model>
  readonly random: () => number
}
export type Handler = ($: Turn) => Transition | Model
type Handlers = Readonly<Record<string, Handler>>

export interface Scene {
  readonly name: string
  /** The key is a player, who owns this scene and its subtree. */
  readonly owned?: true
  /** Local tier only. Without it the scene belongs to the seat that opened it. */
  readonly owner?: "shared"
  readonly uses?: readonly string[]
  readonly input?: readonly string[]
  readonly captures?: "all" | readonly string[]
  /** How this scene reads the data of each choice in `input`. A choice whose data it throws on is dropped. */
  readonly choices?: Readonly<Record<string, (data: Json) => Json>>
  /** Tags of the messages only the session's authority may send. */
  readonly authorized?: readonly string[]
  readonly init?: ($: Pick<Turn, "key" | "props" | "random">) => Model
  readonly children?: (at: {
    readonly model: Model; readonly props: Model; readonly roster: readonly string[]
  }) => readonly (Child | false)[]
  /** By the tag of a message. */
  readonly update?: Handlers
  /** By the action a player pressed or chose. */
  readonly press?: Handlers
  /** By "Scene.Message", for what another scene emitted. */
  readonly on?: Handlers
  readonly step?: Handler
}
export interface Child { readonly scene: Scene; readonly key?: string; readonly props?: Model }

// What a commit holds. All of it is plain data, and all of it is the checkpoint. --------------------------------------

export interface Timer { readonly key: string; readonly due: number; readonly tag: string }
export interface Node {
  readonly path: string
  readonly key: string | null
  /** Mount serial: the tick whose commit created the node. */
  readonly mounted: number
  /** The seat that opened a local scene. Always null in a simulation. */
  readonly opener: string | null
  readonly model: Model
  readonly timers: readonly Timer[]
  readonly random: number
}
export interface State {
  readonly tick: number
  readonly seed: number
  readonly roster: readonly string[]
  /** Tree order: a parent, then its children in the order it selects them. */
  readonly nodes: readonly Node[]
  /** Per player, held buttons whose press went to a captor through another action. Blocked until released. */
  readonly spent: Readonly<Record<string, readonly string[]>>
}

/** What a test may watch or disturb. */
export interface Probe {
  /** Visit scenes in reverse. The result must not change. */
  readonly reverse?: boolean
  readonly mail?: (round: number, from: string, to: string, tag: string) => void
  /** What scenes emitted in the committed tick, by round, then by the emitter's place in the tree. */
  readonly emitted?: (fact: Fact) => void
}

/** A committed node joined with what can be derived again: its logic, props, owner and place in the tree. */
interface Live {
  readonly node: Node
  readonly scene: Scene
  readonly props: Model
  readonly parent: Live | undefined
  readonly owner: string | null
  readonly children: Live[]
}

const MaxRounds = 64
const byText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0
const attempt = <A>(read: () => A): A | undefined => { try { return read() } catch { return undefined } }
const inside = (live: Live | undefined, top: Live): boolean =>
  live !== undefined && (live === top || inside(live.parent, top))

function select(scene: Scene, model: Model, props: Model, roster: readonly string[], parent: string) {
  const children = (scene.children?.({ model, props, roster }) ?? []).filter(child => child !== false)
    .map(child => ({ ...child, path: `${parent}/${child.scene.name}${child.key === undefined ? "" : `:${child.key}`}` }))
  const twice = children.find((child, i) => children.findIndex(other => other.path === child.path) !== i)
  if (twice) throw new Error(`${twice.path} is selected twice`)
  return children
}

/** The reader's children, then each ancestor's children, nearest first, then the root. The reader is never an answer. */
function lookup(reader: Live, name: string): readonly Live[] {
  for (let at: Live | undefined = reader; at; at = at.parent) {
    const found = at.children.filter(live => live !== reader && live.scene.name === name)
    if (found.length > 0) return found
    if (!at.parent && at !== reader && at.scene.name === name) return [at]
  }
  return []
}

// Routing -------------------------------------------------------------------------------------------------------------

/** Decide once per tick, from the last commit, who receives which action of which player. */
function route(order: readonly Live[], spent: State["spent"], { roster, frames }: Input, globals: readonly string[]) {
  const listens = ({ owner, node: { opener } }: Live, player: string) =>
    (owner === null || owner === player) && (opener === null || opener === player)
  const withholds = ({ owner, scene: { captures } }: Live, player: string, action: string) =>
    (owner === null || owner === player) && !globals.includes(action) &&
    (captures === "all" || captures?.includes(action) === true)
  /**
   * From the outside in. Among the captors no other captor contains, unowned beats player-owned, then the most recent
   * mount wins, then the later in tree order. The captors inside that one compete again by the same rule, so a player's
   * panel keeps its own player inside a race-wide dialog, and the dialog still beats a panel outside it.
   */
  const front = (captors: readonly Live[]): Live | undefined => {
    const outer = captors.filter(live => !captors.some(other => other !== live && inside(live, other)))
    const winner = outer.reduce<Live | undefined>((best, next) => {
      if (!best) return next
      if ((best.owner === null) !== (next.owner === null)) return best.owner === null ? best : next
      return best.node.mounted > next.node.mounted ? best : next
    }, undefined)
    if (winner === undefined) return undefined
    const nested = captors.filter(live => live !== winner && inside(live, winner))
    return nested.length > 0 ? front(nested) : winner
  }
  const captor = (player: string, action: string) => front(order.filter(live => withholds(live, player, action)))

  const blocked = new Map(roster.map(player => {
    const { actions, groups } = frames[player] ?? neutral
    const isHeld = (action: string) => { const entry = actions[action]; return isButton(entry) && entry.held }
    const now = new Set(spent[player]?.filter(isHeld))
    for (const action of groups.flat()) now.delete(action) // A new press is decided afresh.
    for (const group of groups) {
      // The press belongs to the front captor that receives one of its actions. The rest of the group is blocked.
      const winner = front(order.filter(live => group.some(action => captor(player, action) === live &&
        order.some(to => to.scene.input?.includes(action) && inside(to, live) && listens(to, player)))))
      if (winner) for (const action of group) {
        if (!globals.includes(action) && captor(player, action) !== winner) now.add(action)
      }
    }
    return [player, { now, later: [...now].filter(isHeld).sort(byText) }] as const
  }))
  return {
    listens,
    hears(live: Live, player: string, action: string) {
      if (!listens(live, player) || blocked.get(player)?.now.has(action)) return false
      const winner = captor(player, action)
      return winner === undefined || inside(live, winner)
    },
    spent: Object.fromEntries([...blocked].flatMap(([player, { later }]) => later.length > 0 ? [[player, later]] : []))
  }
}

// Transitions ---------------------------------------------------------------------------------------------------------

interface Mail {
  readonly to: Live
  readonly label: string
  readonly run: Handler
  readonly from: string | null
  readonly body: Json
}
interface Draft {
  readonly model: Model
  readonly timers: readonly Timer[]
  readonly mail: readonly Mail[]
  readonly facts: readonly Fact[]
}
const DraftOf = Symbol("Draft")
const draftOf = (value: Transition | Model) => (value as { readonly [DraftOf]?: Draft })[DraftOf]

/** A 32-bit stream per node. Its whole state is one number in the checkpoint. */
function draw(state: number): readonly [value: number, next: number] {
  const next = (state + 0x6d2b79f5) >>> 0
  let t = Math.imul(next ^ (next >>> 15), 1 | next)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return [((t ^ (t >>> 14)) >>> 0) / 2 ** 32, next]
}
const hash = (text: string) => [...text].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261)

// Programs ------------------------------------------------------------------------------------------------------------

export function program(root: Scene, { tier = "simulation", globals = [] }: {
  readonly tier?: "simulation" | "local"
  readonly globals?: readonly string[]
} = {}) {
  /** Find the logic of every node again by asking each parent what it selects. No registry is needed. */
  function revive(state: State): readonly Live[] {
    const order: Live[] = []
    const wake = (child: Child & { readonly path: string }, parent?: Live) => {
      const node = state.nodes[order.length], { scene, props = {}, path } = child
      if (node?.path !== path) throw new Error(`InvalidCheckpoint: expected ${path}, found ${node?.path}`)
      const live: Live = { node, scene, props, parent, owner: scene.owned ? node.key : parent?.owner ?? null, children: [] }
      order.push(live)
      parent?.children.push(live)
      for (const next of select(scene, node.model, props, state.roster, path)) wake(next, live)
    }
    wake({ scene: root, path: root.name })
    const orphan = state.nodes[order.length]
    if (orphan) throw new Error(`InvalidCheckpoint: nothing selects ${orphan.path}`)
    return order
  }

  /** Keep, mount and unmount from the root down. `changed` names the seat that last changed a node's model this tick. */
  function commit(
    at: Pick<State, "tick" | "seed" | "roster" | "spent">, before: ReadonlyMap<string, Live>,
    desk: ReadonlyMap<Live, Pick<Node, "model" | "timers" | "random">>, changed: ReadonlyMap<Live, string>
  ): State {
    const nodes: Node[] = []
    const visit = (child: Child & { readonly path: string }, parent?: {
      readonly live: Live | undefined; readonly opener: string | null; readonly owner: string | null
    }) => {
      const { path, scene, key = null, props = {} } = child
      const found = before.get(path), live = found?.scene === scene ? found : undefined
      const owner = scene.owned ? key : parent?.owner ?? null
      let node: Node
      if (live) node = { ...live.node, ...desk.get(live)! }
      else {
        const opener = tier === "simulation" || owner !== null || scene.owner === "shared" || !parent ? null
          : (parent.live && changed.get(parent.live)) ?? parent.opener
        let random = hash(`${at.seed}/${path}/${at.tick}`)
        const model = scene.init?.({
          key, props, random: () => { const [value, next] = draw(random); random = next; return value }
        }) ?? {}
        node = { path, key, mounted: at.tick, opener, model, timers: [], random }
      }
      nodes.push(node)
      for (const next of select(scene, node.model, props, at.roster, path)) visit(next, { live, opener: node.opener, owner })
    }
    visit({ scene: root, path: root.name })
    return { ...at, nodes }
  }

  function tick(state: State, input: Input, probe: Probe = {}): State {
    const { roster, frames, confirmed = [], authority } = input
    const order = revive(state), now = state.tick + 1
    const { hears, listens, spent } = route(order, state.spent, input, globals)
    const desk = new Map(order.map(live => {
      const { model, timers, random } = live.node
      return [live, { model, timers, random }]
    }))
    const changed = new Map<Live, string>()
    /** What reads see. Replaced only between rounds. */
    let settled = new Map(order.map(live => [live, live.node.model]))
    let outbox: (Mail & { readonly sender: Live; readonly cause: string | null })[] = []
    let facts: (Fact & { readonly sender: Live })[] = []
    /** By the sender's place in the tree. The sort is stable, so what one sender did stays in call order. */
    const ordered = <A extends { readonly sender: Live }>(sent: readonly A[]) =>
      sent.toSorted((a, b) => order.indexOf(a.sender) - order.indexOf(b.sender))

    const value = (live: Live, action: string) => roster.reduce((best, player) => {
      const raw = hears(live, player, action) ? frames[player]?.actions[action] ?? 0 : 0
      const own = typeof raw === "number" ? raw : isButton(raw) ? Number(raw.held || raw.pressed) : 0
      return Math.abs(own) > Math.abs(best) ? own : best
    }, 0)

    function run(live: Live, label: string, handler: Handler | undefined, given: {
      readonly cause?: string | null; readonly player?: string; readonly from?: string | null; readonly body?: Json
    } = {}) {
      if (!handler) return
      const own = desk.get(live)!, { cause = null, player = null, from = null, body = null } = given
      const start: Draft = { model: own.model, timers: own.timers, mail: [], facts: [] }
      let latest = start
      const transition = (draft: Draft): Transition => {
        const next = (change: Partial<Draft>) => transition(latest = { ...draft, ...change })
        const without = (key: string) => draft.timers.filter(timer => timer.key !== key)
        const made: Transition & { readonly [DraftOf]: Draft } = {
          [DraftOf]: draft,
          model: draft.model,
          evolve: patch => next({ model: { ...draft.model, ...patch } }),
          emit: (tag, body = null) => {
            const name = live.scene.name, on = `${name}.${tag}`
            const mail = order.flatMap((to): Mail[] => {
              const run = to.scene.on?.[on], hears = run && to.scene.uses?.includes(name) && lookup(to, name).includes(live)
              return hears ? [{ to, label: on, run, from: live.node.key, body }] : []
            })
            return next({
              facts: [...draft.facts, { scene: name, key: live.node.key, tag, body }],
              mail: [...draft.mail, ...mail]
            })
          },
          send: (scene, tag, body = null, key) => {
            const to = lookup(live, scene).find(it => key === undefined || it.node.key === key)
            const run = to?.scene.update?.[tag]
            return next(to && run ? { mail: [...draft.mail, { to, label: tag, run, from: null, body }] } : {})
          },
          after: (key, ticks, tag) => next({
            timers: [...without(key), { key, due: now + Math.max(1, ticks), tag }].sort((a, b) => byText(a.key, b.key))
          }),
          cancel: key => next({ timers: without(key) })
        }
        return made
      }
      const returned = handler({
        ...transition(start), key: live.node.key, props: live.props, tick: now, body, from, player,
        input: action => value(live, action),
        get: (scene, key) => {
          const target = lookup(live, scene).find(it => key === undefined || it.node.key === key)
          return target && settled.get(target)
        },
        all: scene => new Map(lookup(live, scene).map(it => [it.node.key, settled.get(it)!])),
        random: () => { const [value, next] = draw(own.random); own.random = next; return value }
      })
      const end = draftOf(returned) ?? { ...start, model: returned as Model }
      if (latest !== start && end !== latest) throw new Error(`${live.scene.name}.${label} discarded a transition`)
      if (cause !== null && end.model !== own.model) changed.set(live, cause)
      own.model = end.model
      own.timers = end.timers
      outbox.push(...end.mail.map(mail => ({ ...mail, sender: live, cause })))
      facts.push(...end.facts.map(fact => ({ ...fact, sender: live })))
    }

    /** What reaches a scene from outside the tick, and its step. */
    function first(live: Live) {
      const { scene, node } = live
      for (const { scene: name, key, tag, body } of confirmed) {
        run(live, `${name}.${tag}`, scene.on?.[`${name}.${tag}`], { from: key, body })
      }
      for (const { key } of node.timers.filter(timer => timer.due <= now)) {
        const own = desk.get(live)!, due = own.timers.find(timer => timer.key === key && timer.due <= now)
        if (!due) continue // An earlier handler of this tick cancelled or replaced it.
        own.timers = own.timers.filter(timer => timer !== due)
        run(live, due.tag, scene.update?.[due.tag])
      }
      for (const player of roster) for (const { to, tag, body = null } of frames[player]?.notes ?? []) {
        // A simulation is told things by its authority alone. Whatever a player does there is input.
        const admitted = tier === "local" ? listens(live, player)
          : player === authority && scene.authorized?.includes(tag) && (live.owner === null || live.owner === player)
        if (to === node.path && admitted) run(live, tag, scene.update?.[tag], { cause: player, body })
      }
      const handled = new Set<string>()
      for (const player of roster) for (const action of scene.input ?? []) {
        const entry = frames[player]?.actions[action], read = scene.choices?.[action]
        if (entry === undefined || !hears(live, player, action)) continue
        if (read) {
          // Every choice of a tick is heard, in the order it was made.
          for (const data of typeof entry === "object" && !isButton(entry) ? entry : []) {
            const body = attempt(() => read(data))
            if (body !== undefined) run(live, action, scene.press?.[action], { cause: player, player, body })
          }
        } else if (isButton(entry) && entry.pressed && !handled.has(action)) {
          handled.add(action) // One press per action per tick, the lowest slot first.
          run(live, action, scene.press?.[action], { cause: player, player })
        }
      }
      run(live, "step", scene.step)
    }

    const visited = probe.reverse ? order.toReversed() : order
    const emitted: Fact[] = []
    /** Between rounds: reads move forward, and what was sent becomes the next inbox. */
    function turn() {
      settled = new Map(order.map(live => [live, desk.get(live)!.model]))
      const inbox = ordered(outbox)
      emitted.push(...ordered(facts).map(({ sender: _, ...fact }) => fact))
      outbox = []
      facts = []
      return inbox
    }
    for (const live of visited) first(live)
    for (let round = 1, inbox = turn(); inbox.length > 0; round++, inbox = turn()) {
      if (round > MaxRounds) throw new Error(`TickFailed: scenes still answer each other after ${MaxRounds} rounds`)
      for (const { sender, to, label } of inbox) probe.mail?.(round, sender.node.path, to.node.path, label)
      for (const live of visited) for (const mail of inbox) if (mail.to === live) run(live, mail.label, mail.run, mail)
    }
    const before = new Map(order.map(live => [live.node.path, live]))
    const next = commit({ tick: now, seed: state.seed, roster, spent }, before, desk, changed)
    for (const fact of emitted) probe.emitted?.(fact)
    return next
  }

  return {
    start: (roster: readonly string[], seed = 1): State =>
      commit({ tick: 0, seed, roster, spent: {} }, new Map(), new Map(), new Map()),
    tick,
    /**
     * What a node lets a session inside it have of one player's raw frame: the first of the two routing passes. The
     * notes of a raw frame are addressed to this tree, so none of them goes along.
     */
    pass(state: State, input: Input, path: string, player: string): Frame {
      const order = revive(state), { hears } = route(order, state.spent, input, globals)
      const session = order.find(live => live.node.path === path)
      const { actions, groups } = input.frames[player] ?? neutral
      const open = (action: string) => session !== undefined && hears(session, player, action)
      return {
        actions: Object.fromEntries(Object.entries(actions).filter(([action]) => open(action))),
        groups: groups.map(group => group.filter(open)).filter(group => group.length > 1),
        notes: []
      }
    }
  }
}
export type Program = ReturnType<typeof program>
