/**
 * The tick of the scene design as a pure function: admit, route, round 0, more rounds, commit. Both tiers run it.
 *
 * It is a port of `design/rendering-api/model/kernel.ts`, and the conformance suite in `test/scene-kernel.test.ts`
 * runs the same 49 checks against both, so the semantics cannot drift.
 */
import { InvariantViolation } from "../errors.js"
import { neutral } from "../../input/frame.js"
import { received, route, strongest } from "./routing.js"
import {
  byText, type Child, draw, type Fact, type Foreign, type Frame, hash, type Input, type Inside, type Link, type Live,
  MaxRounds, type Model, type Node, type Note, type Placement, type Probe, type Record_, type Seat, type Sight,
  type State, type Timer, type Transition, type Turn
} from "./records.js"
import { fromPlayers } from "../../Roster.js"
import { type Ground, grounds, initial, moveWorld, streams, type WorldFrame } from "./world.js"

interface Mail {
  readonly to: Live
  readonly label: string
  readonly run: NonNullable<Record_["step"]>
  readonly from: string | null
  readonly body: unknown
}

interface Posted {
  readonly to: Live
  readonly tag: string
  readonly body: unknown
}

interface Draft {
  readonly model: unknown
  readonly timers: readonly Timer[]
  readonly mail: readonly Mail[]
  readonly facts: readonly Fact[]
  /** Local tier only: Effects and command tickets to start, and messages for a simulation behind a session. */
  readonly effects: readonly unknown[]
  /** Local tier only: feeds to open, or to cancel when the stream is null. */
  readonly feeds: readonly { readonly key: string; readonly stream: unknown | null }[]
  readonly posted: readonly Posted[]
  /** Simulation tier only: edits of this scene's ECS world, applied once the transition is accepted. */
  readonly writes: readonly ((world: never) => undefined)[]
  /** How many transitions this one was built from. The handler keeps one chain, so the last link counts them all. */
  readonly depth: number
}

/** What a view reads when the commit asks it for its children. */
interface Reads {
  readonly get: (scene: string, key?: string) => unknown
  readonly all: (scene: string) => ReadonlyMap<string | null, unknown>
}

const unread: Reads = { get: () => undefined, all: () => new Map() }

/** Where a node sits, as the walkers pass it down. */
interface Place {
  readonly path: string
  readonly view: Sight | undefined
  /** The surface this node is drawn on: the nearest view with a size of its own, at or above it. */
  readonly surface: readonly [number, number] | undefined
  readonly seats: readonly Seat[]
}

/** A renderer panel with a size of its own starts a surface; everything below it is drawn on that one. */
const surfaceOf = (view: Sight | undefined, above: readonly [number, number] | undefined) => view?.size ?? above

const seatsOf = (roster: readonly string[]): readonly Seat[] =>
  roster.map((player, seat) => Object.freeze({ seat, player }))

const DraftOf = Symbol.for("arcadekit/kernel/Draft")
const draftOf = (value: unknown) => (value as { readonly [DraftOf]?: Draft } | null)?.[DraftOf]

/** Read one player message out of a frame. Anything else in `messages` belongs to another reader. */
const noteOf = (message: unknown): Note | undefined => {
  if (message === null || typeof message !== "object") return undefined
  const { to, tag } = message as Partial<Note>
  return typeof to === "string" && typeof tag === "string" ? message as Note : undefined
}

type Picked = Child & { readonly path: string; readonly surface?: readonly [number, number] }

const pathOf = (parent: string, child: Child) =>
  `${parent}/${child.scene.name}${child.key === undefined ? "" : `:${child.key}`}`

function once(children: readonly Picked[]) {
  const twice = children.find((child, i) => children.findIndex(other => other.path === child.path) !== i)
  if (twice) throw new Error(`${twice.path} is selected twice`)
  return children
}

/** What a node is, as far as asking its logic and its view for children goes. */
interface Asked {
  readonly scene: Record_
  readonly model: unknown
  readonly props: Model
  readonly key: string | null
  readonly world?: unknown
}

/** How one walk reaches the views: what each node's view placed, and how each session stands with its room. */
interface Views {
  readonly ask: (node: Asked, at: Place, reads: Reads, links: ReadonlyMap<string, Link>) => Placement | undefined
  readonly link: (path: string) => Link | undefined
}

/**
 * The children of one node: what its logic selects, then what its view places. A view also says which view draws
 * each slot, which is how the tree below the root finds its views without a registry.
 */
function select(
  node: Asked, at: Place, roster: readonly string[], reads: (path: string) => Reads, views: Views,
  ahead?: (named: readonly Picked[]) => void
): readonly Picked[] {
  const { scene, model, props, key } = node
  const named = (scene.children?.({ model, props, key, roster }) ?? []).filter((child): child is Child => child !== false)
  // A logic's own children never depend on the view, so they can be there before the view is asked and reads them.
  if (at.view) ahead?.(named.map(child => ({ ...child, path: pathOf(at.path, child) })))
  // A view may place a child on how a session stands with its room, so the links of this commit come with the reads.
  const links = new Map<string, Link>()
  for (const child of named) {
    if (child.session === undefined || child.name === undefined) continue
    const link = views.link(pathOf(at.path, child))
    if (link) links.set(child.name, link)
  }
  const drawn = views.ask(node, at, reads(at.path), links)
  // A view that opened a surface with `h.viewport` draws its children on that one, not on the surface above it.
  const on = drawn?.surface ?? at.surface
  return once([...named, ...drawn?.placed ?? []].map(child => {
    const view = child.view ?? (child.name === undefined ? undefined : drawn?.drawn.get(child.name))
    const surface = surfaceOf(view, on)
    return { ...child, ...(view && { view }), ...(surface && { surface }), path: pathOf(at.path, child) }
  }))
}

/** Where a node of a session's simulation sits in the local tree. Its root takes the path of the session node. */
const shownAt = (session: string, { under, within }: Foreign) =>
  under === undefined ? session : session + within.slice(within.indexOf("/"))

/**
 * The whole simulation behind one session node, by path, for a view inside it to read. It stands apart from the walk,
 * which reaches a node only after the views above it have been asked.
 */
function arrival(session: Live, seen: Inside): ReadonlyMap<string, Live> {
  const door: Live = { ...session, children: [] }
  const byName = new Map<string, Live>(), byPath = new Map<string, Live>()
  for (const foreign of seen.nodes) {
    const parent = foreign.under === undefined ? door : byName.get(foreign.under)
    if (!parent) continue
    const path = shownAt(session.node.path, foreign)
    const live: Live = {
      node: { ...foreign.node, path }, scene: foreign.scene, props: foreign.props, parent, owner: foreign.owner,
      children: [], remote: { at: session.node.path, within: foreign.within }
    }
    parent.children.push(live)
    byName.set(foreign.within, live)
    byPath.set(path, live)
  }
  return byPath
}

/** The children of a node. A session node stands for the simulation inside it, so its own children answer in its place. */
const under = (live: Live): readonly Live[] =>
  live.children.flatMap(child => child.session === undefined ? [child] : child.children)

/** The reader's children, then each ancestor's children, nearest first, then the root. The reader is never an answer. */
function lookup(reader: Live, name: string): readonly Live[] {
  for (let at: Live | undefined = reader; at; at = at.parent) {
    const found = under(at).filter(live => live !== reader && live.scene.name === name)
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
  /** Local tier only: the view of the root. Every other view is learned from the view above it. */
  readonly view?: Sight
  /** Local tier only: what a session node shows of the simulation inside it, as it stands when asked. */
  readonly inside?: (path: string, plan: unknown) => Inside | undefined
  /** Local tier only: the format 5 checkpoint of the session a node selected, by that node's path. */
  readonly checkpointOf?: (path: string) => string | undefined
  /** Local tier only: how the session a node selected stands with its room, so a view can place a child on it. */
  readonly linkAt?: (path: string) => Link | undefined
}

export function program(root: Record_, {
  tier = "simulation", globals = [], dt = 1 / 60, props: given = {}, view, inside, checkpointOf, linkAt
}: ProgramOptions = {}) {
  const start: Place = { path: root.name, view, surface: view?.size, seats: [] }
  /**
   * What every view placed at the last commit, by node path. Reviving a tree reuses it instead of running the views
   * again: a view may place a child on an action or a link, and asking it twice with different values would mount
   * that child at the commit and lose it on the next tick. It also keeps the views off the hot paths that only need
   * the shape of the tree, such as routing one seat's frame into each session.
   */
  let placements: { readonly of: unknown; readonly at: ReadonlyMap<string, Placement | undefined> } = {
    of: undefined, at: new Map()
  }

  /** What a view may read when the commit asks it for children. `find` names the node that reads for a path. */
  function sight(find: (path: string) => Live | undefined, model: (live: Live) => unknown) {
    const read = (target: Live) => {
      const value = model(target)
      return target.scene.shares ? target.scene.shares({ model: value, props: target.props }) : value
    }
    return (path: string): Reads => {
      const reader = find(path)
      if (!reader) return unread
      return {
        get: (scene, key) => {
          const target = lookup(reader, scene).find(it => key === undefined || it.node.key === key)
          return target && read(target)
        },
        all: scene => new Map(lookup(reader, scene).map(it => [it.node.key, read(it)]))
      }
    }
  }

  const noLinks: ReadonlyMap<string, Link> = new Map()

  /**
   * Ask every view afresh and remember what it placed. A commit does this, because only a commit holds this tick's
   * routed input, worlds and links; `alpha` is 1 there, so `h.lerp` reads the model the commit settled on.
   */
  const asking = (
    record: Map<string, Placement | undefined>, tick: number, routed: (path: string, action: string) => number
  ): Views => ({
    link: path => linkAt?.(path),
    ask: (node, at, reads, links) => {
      if (!at.view) return undefined
      const made = at.view.place({
        model: node.model, props: node.props, key: node.key, tick, seats: at.seats, world: node.world, links,
        ...(at.surface && { surface: at.surface }),
        input: action => routed(at.path, action), get: reads.get, all: reads.all
      })
      record.set(at.path, made)
      return made
    }
  })

  /** Reuse the placements of one commit. A node that commit never asked is asked now, with nothing routed. */
  const reusing = (known: ReadonlyMap<string, Placement | undefined>, tick: number): Views => {
    const fresh = asking(new Map(), tick, () => 0)
    return {
      link: fresh.link,
      ask: (node, at, reads, links) => known.has(at.path) ? known.get(at.path) : fresh.ask(node, at, reads, links)
    }
  }

  /** One walk of the tree. `own` enters a node of this tier, `remote` a simulation node a session shows. */
  interface Visitor<P> {
    readonly own: (child: Picked, at: Place, parent: P | undefined) => { readonly node: Node; readonly next: P } | undefined
    readonly remote: (foreign: Foreign, at: Place, parent: P) => P
    /** Before a node's view is asked: the children its logic selected. */
    readonly ahead?: (named: readonly Picked[], parent: P) => void
    /** Before the views inside a session are asked: everything the session shows. */
    readonly arrive: (seen: Inside, parent: P) => void
  }

  /**
   * Walk from the root down. A session node is followed by the simulation inside it, whose nodes carry the local
   * children their views place, so one tree holds both tiers while only this tier's nodes are this tier's own.
   */
  function walk<P>(
    roster: readonly string[], reads: (path: string) => Reads, views: Views, visitor: Visitor<P>
  ) {
    const step = (child: Picked, at: Place, parent: P | undefined) => {
      const entered = visitor.own(child, at, parent)
      if (!entered) return
      const { node, next } = entered
      if (child.session === undefined) {
        const self = {
          scene: child.scene, model: node.model, props: child.props ?? {}, key: node.key, world: node.world
        }
        for (const picked of select(self, at, roster, reads, views, named => visitor.ahead?.(named, next))) {
          step(picked, { path: picked.path, view: picked.view, surface: picked.surface, seats: at.seats }, next)
        }
        return
      }
      const seen = inside?.(at.path, child.session)
      if (!seen) return
      visitor.arrive(seen, next)
      const seats = seen.seats ?? seatsOf(seen.roster)
      const above = new Map<string, { readonly at: Place; readonly held: P; readonly drawn: Placement | undefined }>()
      for (const foreign of seen.nodes) {
        const up = foreign.under === undefined ? undefined : above.get(foreign.under)
        if (foreign.under !== undefined && up === undefined) continue
        // The session's view draws the simulation's root; deeper nodes are drawn by the view above them.
        const drawing = foreign.under === undefined ? at.view
          : foreign.slot === undefined ? undefined : up!.drawn?.drawn.get(foreign.slot)
        const here: Place = {
          path: shownAt(at.path, foreign),
          view: drawing,
          surface: surfaceOf(drawing, up ? up.drawn?.surface ?? up.at.surface : at.surface),
          seats
        }
        const held = visitor.remote(foreign, here, up?.held ?? next)
        const drawn = views.ask(
          {
            scene: foreign.scene, model: foreign.node.model, props: foreign.props, key: foreign.node.key,
            world: foreign.node.world
          },
          here, reads(here.path), noLinks
        )
        above.set(foreign.within, { at: here, held, drawn })
        const below = drawn?.surface ?? here.surface
        for (const picked of (drawn?.placed ?? []).map(one => ({ ...one, path: pathOf(here.path, one) }))) {
          step(
            picked,
            { path: picked.path, view: picked.view, surface: surfaceOf(picked.view, below), seats },
            held
          )
        }
      }
    }
    step({ scene: root, path: root.name, props: given, ...(view && { view }) }, start, undefined)
  }

  /**
   * Find the logic of every node again by asking each parent what it selects. No registry is needed.
   *
   * `restore` runs before a node is read, which is how a checkpoint decodes each model with the scene it belongs to.
   * A local tree has no checkpoint, so it is revived by path and tolerates a node the tree no longer reaches.
   */
  function revive(state: State, restore?: (scene: Record_, node: Node) => Node): readonly Live[] {
    const order: Live[] = []
    const saved = new Map(state.nodes.map(node => [node.path, node]))
    let taken = 0
    const views = placements.of === state
      ? reusing(placements.at, state.tick)
      : asking(new Map(), state.tick, () => 0)
    const arrived = new Map<string, Live>()
    const find = (path: string) => arrived.get(path) ?? order.find(live => live.node.path === path)
    walk<Live>(state.roster, sight(find, live => live.node.model), views, {
      arrive: (seen, parent) => arrival(parent, seen).forEach((live, path) => arrived.set(path, live)),
      own(child, at, parent) {
        const { scene, props = {}, path } = child
        let own = state.nodes[taken]
        if (tier === "local") {
          own = saved.get(path)
          // Mounted at the coming commit: a node first ticks after the commit that made it.
          if (own === undefined) return undefined
        } else if (own?.path !== path) throw new Error(`InvalidCheckpoint: expected ${path}, found ${own?.path}`)
        taken++
        const node = restore ? restore(scene, own) : own
        const live: Live = {
          node, scene, props, parent, owner: scene.owned ? node.key : parent?.owner ?? null, children: [],
          ...(child.name !== undefined && { slot: child.name }), ...(at.view && { view: at.view }),
          ...(at.seats.length > 0 && { seats: at.seats }),
          ...(child.session !== undefined && { session: child.session })
        }
        order.push(live)
        parent?.children.push(live)
        return { node, next: live }
      },
      remote(foreign, at, parent) {
        const live: Live = {
          node: { ...foreign.node, path: at.path }, scene: foreign.scene, props: foreign.props, parent,
          owner: foreign.owner, children: [], ...(foreign.slot !== undefined && { slot: foreign.slot }),
          ...(at.view && { view: at.view }), seats: at.seats,
          remote: { at: parent.node.path, within: foreign.within }
        }
        order.push(live)
        parent.children.push(live)
        return live
      }
    })
    if (tier !== "local") {
      const orphan = state.nodes[taken]
      if (orphan) throw new Error(`InvalidCheckpoint: nothing selects ${orphan.path}`)
    }
    return order
  }

  /** Hold one node to the rules its scene declared. */
  function judge(scene: Record_, node: Node, props: Model, at: number) {
    if (scene.invariants === undefined) return
    const { model, world } = node
    for (const [rule, holds] of Object.entries(scene.invariants)) {
      if (holds({ model, props, world }) !== true) throw new InvariantViolation({ scene: node.path, tick: at, rule })
    }
  }

  /** What the commit needs of the node above: its last life, the seat that opened it and who owns it. */
  interface Above {
    readonly live: Live | undefined
    /** The node itself, for the views below it to read through: this commit's own when it has no last life. */
    readonly at: Live | undefined
    readonly opener: string | null
    readonly owner: string | null
  }

  /** Keep, mount and unmount from the root down. `changed` names the seat that last changed a node's model this tick. */
  function commit(
    state: Pick<State, "tick" | "seed" | "roster" | "spent">,
    before: ReadonlyMap<string, Live>,
    desk: ReadonlyMap<Live, Pick<Node, "model" | "timers" | "random" | "world">>,
    changed: ReadonlyMap<Live, string>,
    shown: ReadonlyMap<string, Live> = new Map(),
    routed: (path: string, action: string) => number = () => 0
  ): State {
    const nodes: Node[] = []
    const record = new Map<string, Placement | undefined>()
    const views = asking(record, state.tick, routed)
    /** Nodes this commit mounts, made once whether a view above them asks first or the walk reaches them first. */
    const born = new Map<string, { readonly node: Node; readonly next: Above }>()
    /** The simulation behind each session as it stands now, by path. */
    const arrived = new Map<string, Live>()
    const make = (child: Picked, parent: Above | undefined) => {
      const known = born.get(child.path)
      if (known) return known
      const { path, scene, key = null, props = {} } = child
      const found = before.get(path), live = found?.scene === scene ? found : undefined
      const owner = scene.owned ? key : parent?.owner ?? null
      let node: Node
      if (live) node = { ...live.node, ...desk.get(live)! }
      else {
        const opener = tier === "simulation" || owner !== null || scene.owner === "shared" || !parent ? null
          : (parent.live && changed.get(parent.live)) ?? parent.opener
        let random = hash(`${state.seed}/${path}/${state.tick}`)
        const stream = () => {
          const [value, next] = draw(random)
          random = next
          return value
        }
        // `init` is the only place that fills a world from nothing, so it alone receives the writer.
        let model: unknown
        const fill = (world: unknown) => {
          model = scene.init?.({ key, props, random: stream, world }) ?? {}
        }
        let world: unknown
        if (scene.world === undefined) fill(undefined)
        else world = initial(scene.world, writer => void fill(writer))
        node = {
          path, key, mounted: state.tick, opener, model, timers: [], random,
          ...(scene.world !== undefined && { world })
        }
      }
      const at: Live = live ?? {
        node, scene, props, parent: parent?.at, owner, children: [],
        ...(child.session !== undefined && { session: child.session })
      }
      const made = { node, next: { live, at, opener: node.opener, owner } }
      if (live) return made
      born.set(path, made)
      if (parent !== undefined && parent.live === undefined) parent.at?.children.push(at)
      return made
    }
    /**
     * Mount what the logic of a new node selects, all the way down, before its view is asked. The types call those
     * children certain, so a view that reads one in its very first commit must find it.
     */
    const ahead = (named: readonly Picked[], parent: Above) => {
      if (parent.live !== undefined) return
      for (const child of named) {
        const { node, next } = make(child, parent)
        if (child.session !== undefined || next.live !== undefined) continue
        const { scene, props = {} } = child
        const below = scene.children?.({ model: node.model, props, key: node.key, roster: state.roster }) ?? []
        ahead(below.filter((one): one is Child => one !== false).map(one => ({ ...one, path: pathOf(child.path, one) })), next)
      }
    }
    const find = (path: string) => arrived.get(path) ?? born.get(path)?.next.at ?? shown.get(path)
    walk<Above>(state.roster, sight(find, live => desk.get(live)?.model ?? live.node.model), views, {
      own(child, _at, parent) {
        const made = make(child, parent)
        judge(child.scene, made.node, child.props ?? {}, state.tick)
        nodes.push(made.node)
        return made
      },
      ahead,
      arrive: (seen, parent) => {
        if (parent.at) arrival(parent.at, seen).forEach((live, path) => arrived.set(path, live))
      },
      // A simulation node is the session's own; the local tier only hangs the children of its view on it.
      remote: (foreign, at) => ({
        live: before.get(at.path), at: arrived.get(at.path), opener: null, owner: foreign.owner
      })
    })
    const next = { ...state, nodes }
    placements = { of: next, at: record }
    return next
  }

  function tick(state: State, input: Input, probe: Probe = {}): State {
    const { roster, frames, confirmed = [], authority } = input
    const order = revive(state), now = state.tick + 1
    /** This tier's own nodes. A simulation node a session shows is read and addressed here, never run or routed. */
    const here = order.filter(live => live.remote === undefined)
    const { hears, listens, spent } = route(here, state.spent, input, globals)
    const desk = new Map(order.map(live => {
      const { model, timers, random } = live.node
      return [live, { model, timers, random, world: live.node.world }]
    }))
    /** One open ECS transaction per node that declares a world. The commit closes them all. */
    const worlds = new Map<Live, Ground>()
    const ground = (live: Live) => {
      const found = worlds.get(live)
      if (found || live.scene.world === undefined) return found
      const made = grounds(live.scene.world, live.node.world)
      worlds.set(live, made)
      return made
    }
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
      const soil = ground(live)
      const start: Draft = {
        model: own.model, timers: own.timers, mail: [], facts: [], effects: [], feeds: [], posted: [], writes: [],
        depth: 0
      }
      /** Every transition the handler built, so one it branched off and threw away cannot pass unnoticed. */
      let built = 0
      const transition = (draft: Draft): Transition => {
        const next = (change: Partial<Draft>) => {
          built++
          return transition({ ...draft, ...change, depth: draft.depth + 1 })
        }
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
            const mail = here.flatMap((to): Mail[] => {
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
            if (to?.remote !== undefined) return next({ posted: [...draft.posted, { to, tag, body }] })
            const run = to?.scene.update?.[tag]
            return next(to && run ? { mail: [...draft.mail, { to, label: tag, run, from: null, body }] } : {})
          },
          after: (key, ticks, tag, body) => next({
            timers: [...without(key), { key, due: now + Math.max(1, ticks), tag, ...(body !== undefined && { body }) }]
              .sort((a, b) => byText(a.key, b.key))
          }),
          cancel: key => next({ timers: without(key) }),
          run: effect => next({ effects: [...draft.effects, effect] }),
          watch: (key, stream) => next({ feeds: [...draft.feeds, { key, stream }] }),
          unwatch: key => next({ feeds: [...draft.feeds, { key, stream: null }] }),
          write: change => next({ writes: [...draft.writes, change] })
        }
        return made
      }
      const returned = handler({
        ...transition(start), key: live.node.key, props: live.props, tick: now, dt, body, from, player,
        seat: player === null ? 0 : Math.max(0, roster.indexOf(player)),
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
        },
        world: soil?.view(),
        inputOf: (player, action) => received(hears, input, live, player, action),
        // A session is a child of this node, so one name of its own `children` addresses it.
        checkpoint: name => {
          const child = live.children.find(it => it.slot === name && it.session !== undefined)
          return child && checkpointOf?.(child.node.path)
        }
      } satisfies Turn)
      const end = draftOf(returned) ?? { ...start, model: returned }
      // A handler keeps one chain of transitions. Any other link it built is work it dropped: a lost `evolve`, or a
      // world edit that would never reach the world.
      if (end.depth !== built) throw new Error(`${live.scene.name}.${label} discarded a transition`)
      if (end.writes.length > 0 && soil === undefined) {
        throw new TypeError(`${live.scene.name} has no world to write`)
      }
      for (const change of end.writes) soil!.write(change)
      if (cause !== null && end.model !== own.model) changed.set(live, cause)
      own.model = end.model
      own.timers = end.timers
      outbox.push(...end.mail.map(mail => ({ ...mail, sender: live, cause })))
      facts.push(...end.facts.map(fact => ({ ...fact, sender: live })))
      // A local scene speaks for the player who owns it, else for the seat it belongs to, else for the one it ran for.
      const seat = live.owner ?? live.node.opener ?? cause ?? player ?? roster[0]
      if (seat === undefined) return
      for (const effect of end.effects) probe.ran?.(live.node.path, effect, seat)
      for (const { key, stream } of end.feeds) probe.watched?.(live.node.path, key, stream, seat)
      for (const { to, tag, body } of end.posted) {
        probe.submitted?.(to.remote!.at, { to: to.remote!.within, tag, body }, seat)
      }
    }

    /**
     * What reaches a scene from outside the tick, and its step. A scene with an ECS world runs its systems around
     * the two halves of round 0, in phase order, exactly where the old runtime ran them.
     */
    function first(live: Live) {
      const soil = ground(live)
      if (soil === undefined) {
        outside(live)
        own(live)
        return
      }
      soil.round(worldFrame(live), () => outside(live), () => own(live))
    }

    /** The ECS frame of one node: its clock, its routed input per member, and the ways a system reaches its scene. */
    function worldFrame(live: Live): WorldFrame {
      const { scene, node } = live
      const actions = [...new Set([...scene.input ?? [], ...scene.systemInput ?? []])]
      const reading = (player: string) =>
        Object.fromEntries(actions.map(action => [action, received(hears, input, live, player, action)]))
      const players = roster.map((player, slot) => Object.freeze({
        slot, member: player as never, present: true as const, player: player as never, input: reading(player)
      }))
      const stream = streams(state.seed, node.path, now)
      return {
        tick: now,
        dt,
        timer: probe.timing?.(node.path),
        random: Object.assign(() => {
          const value = desk.get(live)!
          const [drawn, next] = draw(value.random)
          value.random = next
          return drawn
        }, { for: stream }),
        input: Object.fromEntries(actions.map(action => [action, strongest(hears, input, live, action)])),
        players: players as never,
        roster: fromPlayers(players as never),
        seats: players as never,
        engine: (type, read) => {
          for (const message of read()) run(live, type.tag, scene.update?.[type.tag], { body: message })
        },
        send: message => run(live, message._tag, scene.update?.[message._tag], { body: message }),
        record: event => run(live, "system", $ => $.emit(event._tag, event))
      }
    }

    /** Round 0, first half: the events a session confirmed, due timers and the player messages of this tick. */
    function outside(live: Live) {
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
          const mine = tier === "local"
            ? scene.update?.[note.tag] !== undefined
            : scene.submits?.includes(note.tag) === true
          const official = player === authority && scene.authorized?.includes(note.tag) === true
          const admitted = (mine || official) &&
            (tier === "local" ? listens(live, player) : live.owner === null || live.owner === player)
          if (admitted) run(live, note.tag, scene.update?.[note.tag], { cause: player, player, body: note.body ?? null })
        }
      }
    }

    /** Round 0, second half: this tick's presses and the scene's own step. */
    function own(live: Live) {
      const { scene } = live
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

    const visited = probe.reverse ? here.toReversed() : here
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
    // Every world closes before the commit reads it, so a node is saved with the world its handlers left behind.
    for (const [live, open] of worlds) {
      try {
        desk.get(live)!.world = open.finish()
      } finally {
        open.revoke()
      }
    }
    // Only this tier's own nodes. A session node and the simulation root it stands for share one path, so a tree
    // that held both would look its session node up and find the simulation, and mount it again on every commit.
    const before = new Map(here.map(live => [live.node.path, live]))
    // A view is asked for its children on this tick's routing, which is the routing of the last commit, as the tick's.
    // A simulation node a session shows has a view too, so here the path names that node and not its session.
    const shown = new Map(order.map(live => [live.node.path, live]))
    const routed = (path: string, action: string) => {
      const live = shown.get(path)
      return live === undefined ? 0 : strongest(hears, input, live, action)
    }
    const next = commit({ tick: now, seed: state.seed, roster, spent }, before, desk, changed, shown, routed)
    for (const event of events) probe.emitted?.(event)
    return next
  }

  return {
    root,
    start: (roster: readonly string[], seed = 1): State =>
      commit({ tick: 0, seed, roster, spent: {} }, new Map(), new Map(), new Map()),
    tick,
    /** Hold every node of a state that came from outside to the rules its scene declared. */
    judge: (state: State) => {
      for (const { scene, node, props } of revive(state)) judge(scene, node, props, state.tick)
    },
    /** Every node of a committed state, in tree order, with its logic and place. */
    nodes: revive,
    /**
     * A commit as text, for comparing two runs of one tick. An ECS world is an opaque handle, so it goes through its
     * plan's codec: without that a rollback could not tell a corrected world from the one it predicted.
     */
    compare(state: State): string {
      if (!state.nodes.some(node => node.world !== undefined)) return JSON.stringify(state)
      const nodes = revive(state).map(({ node, scene }) =>
        node.world === undefined || scene.world === undefined
          ? node
          : { ...node, world: moveWorld(scene.world, node.world, "encode") })
      return JSON.stringify({ ...state, nodes })
    },
    /** The name every path starts with. */
    name: root.name,
    /** What `$.input` reads at one node, through the routing a tick of this input would use. */
    reading(state: State, input: Input, path: string): Readonly<Record<string, number>> {
      const order = revive(state)
      const { hears } = route(order.filter(live => live.remote === undefined), state.spent, input, globals)
      const live = order.find(at => at.node.path === path)
      if (!live) return {}
      return Object.fromEntries((live.scene.input ?? []).map(action =>
        [action, strongest(hears, input, live, action)]))
    },
    /** What a node lets a session inside it have of one player's raw frame: the first of the two routing passes. */
    pass(state: State, input: Input, path: string, player: string): Frame {
      const order = revive(state)
      const { hears } = route(order.filter(live => live.remote === undefined), state.spent, input, globals)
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
