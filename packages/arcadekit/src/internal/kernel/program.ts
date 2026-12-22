/**
 * The tick of the scene design as a pure function: admit, route, round 0, more rounds, commit. Both tiers run it.
 *
 * It is a port of `design/rendering-api/model/kernel.ts`, and the conformance suite in `test/scene-kernel.test.ts`
 * runs the same 49 checks against both, so the semantics cannot drift.
 */
import { neutral } from "../../input/frame.js"
import { route, strongest } from "./routing.js"
import {
  byText, type Child, draw, type Fact, type Frame, hash, type Input, type Live, MaxRounds, type Model,
  type Node, type Note, type Probe, type Record_, type State, type Timer, type Transition, type Turn
} from "./records.js"

interface Mail {
  readonly to: Live
  readonly label: string
  readonly run: NonNullable<Record_["step"]>
  readonly from: string | null
  readonly body: unknown
}

interface Draft {
  readonly model: unknown
  readonly timers: readonly Timer[]
  readonly mail: readonly Mail[]
  readonly facts: readonly Fact[]
}

const DraftOf = Symbol.for("arcadekit/kernel/Draft")
const draftOf = (value: unknown) => (value as { readonly [DraftOf]?: Draft } | null)?.[DraftOf]

/** Read one player message out of a frame. Anything else in `messages` belongs to another reader. */
const noteOf = (message: unknown): Note | undefined => {
  if (message === null || typeof message !== "object") return undefined
  const { to, tag } = message as Partial<Note>
  return typeof to === "string" && typeof tag === "string" ? message as Note : undefined
}

function select(
  scene: Record_, model: unknown, props: Model, key: string | null, roster: readonly string[], parent: string
) {
  const children = (scene.children?.({ model, props, key, roster }) ?? [])
    .filter((child): child is Child => child !== false)
    .map(child => ({
      ...child,
      path: `${parent}/${child.scene.name}${child.key === undefined ? "" : `:${child.key}`}`
    }))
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

export interface ProgramOptions {
  readonly tier?: "simulation" | "local"
  /** Action ids no scene may capture. They reach every scene that lists them. */
  readonly globals?: readonly string[]
  /** Seconds a tick stands for, as `$.dt`. */
  readonly dt?: number
  /** The root's props. No parent selects the root, so whoever opens the program supplies them. */
  readonly props?: Model
}

export function program(
  root: Record_, { tier = "simulation", globals = [], dt = 1 / 60, props: given = {} }: ProgramOptions = {}
) {
  /**
   * Find the logic of every node again by asking each parent what it selects. No registry is needed.
   *
   * `restore` runs before a node is read, which is how a checkpoint decodes each model with the scene it belongs to.
   */
  function revive(state: State, restore?: (scene: Record_, node: Node) => Node): readonly Live[] {
    const order: Live[] = []
    const wake = (child: Child & { readonly path: string }, parent?: Live) => {
      const saved = state.nodes[order.length]
      const { scene, props = {}, path } = child
      if (saved?.path !== path) throw new Error(`InvalidCheckpoint: expected ${path}, found ${saved?.path}`)
      const node = restore ? restore(scene, saved) : saved
      const live: Live = {
        node, scene, props, parent, owner: scene.owned ? node.key : parent?.owner ?? null, children: []
      }
      order.push(live)
      parent?.children.push(live)
      for (const next of select(scene, node.model, props, node.key, state.roster, path)) wake(next, live)
    }
    wake({ scene: root, path: root.name, props: given })
    const orphan = state.nodes[order.length]
    if (orphan) throw new Error(`InvalidCheckpoint: nothing selects ${orphan.path}`)
    return order
  }

  /** Keep, mount and unmount from the root down. `changed` names the seat that last changed a node's model this tick. */
  function commit(
    at: Pick<State, "tick" | "seed" | "roster" | "spent">,
    before: ReadonlyMap<string, Live>,
    desk: ReadonlyMap<Live, Pick<Node, "model" | "timers" | "random">>,
    changed: ReadonlyMap<Live, string>
  ): State {
    const nodes: Node[] = []
    const visit = (child: Child & { readonly path: string }, parent?: {
      readonly live: Live | undefined
      readonly opener: string | null
      readonly owner: string | null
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
          key, props, random: () => {
            const [value, next] = draw(random)
            random = next
            return value
          }
        }) ?? {}
        node = { path, key, mounted: at.tick, opener, model, timers: [], random }
      }
      nodes.push(node)
      for (const next of select(scene, node.model, props, key, at.roster, path)) {
        visit(next, { live, opener: node.opener, owner })
      }
    }
    visit({ scene: root, path: root.name, props: given })
    return { ...at, nodes }
  }

  function tick(state: State, input: Input, probe: Probe = {}): State {
    const { roster, frames, confirmed = [], authority } = input
    const order = revive(state), now = state.tick + 1
    const { hears, spent } = route(order, state.spent, input, globals)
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
    /** A read goes through the target's `shares`, which is the only public projection of its model and props. */
    const read = (target: Live) => {
      const model = settled.get(target)
      return target.scene.shares ? target.scene.shares({ model, props: target.props }) : model
    }

    const value = (live: Live, action: string) => strongest(hears, input, live, action)

    function run(live: Live, label: string, handler: Record_["step"], given: {
      readonly cause?: string | null
      readonly player?: string
      readonly from?: string | null
      readonly body?: unknown
    } = {}) {
      if (!handler) return
      const own = desk.get(live)!
      const { cause = null, player = null, from = null, body = null } = given
      const start: Draft = { model: own.model, timers: own.timers, mail: [], facts: [] }
      let latest = start
      const transition = (draft: Draft): Transition => {
        const next = (change: Partial<Draft>) => transition(latest = { ...draft, ...change })
        const without = (key: string) => draft.timers.filter(timer => timer.key !== key)
        const made: Transition & { readonly [DraftOf]: Draft } = {
          [DraftOf]: draft,
          model: draft.model,
          set: model => next({ model }),
          evolve: patch => {
            const fields = Object.entries(patch).map(([field, change]) => {
              const previous = (draft.model as Readonly<Record<string, unknown>>)[field]
              return [field, typeof change === "function" ? (change as (value: unknown) => unknown)(previous) : change]
            })
            return next({ model: { ...draft.model as object, ...Object.fromEntries(fields) } })
          },
          emit: (tag, body = null) => {
            const name = live.scene.name, on = `${name}.${tag}`
            const mail = order.flatMap((to): Mail[] => {
              const run = to.scene.on?.[on]
              const hears = run && to.scene.uses?.includes(name) && lookup(to, name).includes(live)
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
          after: (key, ticks, tag, body) => next({
            timers: [...without(key), { key, due: now + Math.max(1, ticks), tag, ...(body !== undefined && { body }) }]
              .sort((a, b) => byText(a.key, b.key))
          }),
          cancel: key => next({ timers: without(key) })
        }
        return made
      }
      const returned = handler({
        ...transition(start), key: live.node.key, props: live.props, tick: now, dt, body, from, player,
        input: action => value(live, action),
        get: (scene, key) => {
          const target = lookup(live, scene).find(it => key === undefined || it.node.key === key)
          return target && read(target)
        },
        all: scene => new Map(lookup(live, scene).map(it => [it.node.key, read(it)])),
        random: () => {
          const [value, next] = draw(own.random)
          own.random = next
          return value
        }
      } satisfies Turn)
      const end = draftOf(returned) ?? { ...start, model: returned }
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
        run(live, due.tag, scene.update?.[due.tag], { body: due.body ?? null })
      }
      for (const player of roster) {
        for (const message of frames[player]?.messages ?? []) {
          const note = noteOf(message)
          if (note === undefined || note.to !== node.path) continue
          const mine = scene.submits?.includes(note.tag) === true
          const official = player === authority && scene.authorized?.includes(note.tag) === true
          const admitted = (mine || official) && (live.owner === null || live.owner === player)
          if (admitted) run(live, note.tag, scene.update?.[note.tag], { cause: player, player, body: note.body ?? null })
        }
      }
      const handled = new Set<string>()
      for (const player of roster) {
        for (const action of scene.input ?? []) {
          const button = frames[player]?.actions[action]
          if (typeof button !== "object" || !button.pressed || handled.has(action) || !hears(live, player, action)) {
            continue
          }
          handled.add(action) // One press per action per tick, the lowest slot first.
          run(live, action, scene.press?.[action], { cause: player, player })
        }
      }
      run(live, "step", scene.step)
    }

    const visited = probe.reverse ? order.toReversed() : order
    const events: Fact[] = []
    /** Between rounds: reads move forward, and what was sent becomes the next inbox. */
    function turn() {
      settled = new Map(order.map(live => [live, desk.get(live)!.model]))
      const inbox = ordered(outbox)
      events.push(...ordered(facts).map(({ sender: _sender, ...fact }) => fact))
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
    for (const event of events) probe.emitted?.(event)
    return next
  }

  return {
    root,
    start: (roster: readonly string[], seed = 1): State =>
      commit({ tick: 0, seed, roster, spent: {} }, new Map(), new Map(), new Map()),
    tick,
    /** Every node of a committed state, in tree order, with its logic and place. */
    nodes: revive,
    /** The name every path starts with. */
    name: root.name,
    /** What `$.input` reads at one node, through the routing a tick of this input would use. */
    reading(state: State, input: Input, path: string): Readonly<Record<string, number>> {
      const order = revive(state), { hears } = route(order, state.spent, input, globals)
      const live = order.find(at => at.node.path === path)
      if (!live) return {}
      return Object.fromEntries((live.scene.input ?? []).map(action =>
        [action, strongest(hears, input, live, action)]))
    },
    /** What a node lets a session inside it have of one player's raw frame: the first of the two routing passes. */
    pass(state: State, input: Input, path: string, player: string): Frame {
      const order = revive(state), { hears } = route(order, state.spent, input, globals)
      const session = order.find(live => live.node.path === path)
      const { actions, groups, messages } = input.frames[player] ?? neutral
      const open = (action: string) => session !== undefined && hears(session, player, action)
      return {
        actions: Object.fromEntries(Object.entries(actions).filter(([action]) => open(action))),
        groups: groups.map(group => group.filter(open)).filter(group => group.length > 1),
        messages
      }
    }
  }
}

export type Program = ReturnType<typeof program>
