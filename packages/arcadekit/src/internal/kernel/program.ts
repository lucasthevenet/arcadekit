/**
 * The tick as a pure function: admit, route, round 0, more rounds, commit. Both tiers run it.
 *
 * The conformance suite in `test/scene-kernel.test.ts` runs the same checks against this kernel and against the small
 * model in `test/scene-kernel-model`, so the semantics cannot drift.
 */
import type * as Context from "effect/Context"
import type { Id as PlayerId } from "../../Player.js"
import { freeze } from "../data.js"
import { InvalidCheckpoint, InvalidState, InvariantViolation } from "../errors.js"
import { neutral } from "../../input/frame.js"
import { isChosen, isPress } from "../input.js"
import { textOf } from "../json.js"
import { received, route, strongest } from "./routing.js"
import { foresee, type Foreseen, graft, seatsIn, shownAt } from "./graft.js"
import {
  byText, type Child, draw, dueIn, type Fact, type Foreign, type Frame, hash, type Input, type Inside, type Link, type Live,
  MaxRounds, type Measured, type Model, type Node, type Note, type OtherState, type Placement, type Probe, type Reads,
  type Record_, sameSource, type Seat, type Sight, type Source, type State, type Timer
} from "./records.js"
import { sightOf } from "./sights.js"
import { blank, type Call, draftOf, type Mail, readsOf, sharing, Turn } from "./turn.js"
import type { Press } from "../world.js"
import { type Ground, grounds, initial, saveWorld, streams, type WorldFrame } from "./world.js"

/** What a view reads when the commit asks it for its children. */
type Reading = Reads & OtherState

/** Where a node sits, as the walkers pass it down. */
interface Place {
  readonly path: string
  readonly view: Sight | undefined
  /** The surface this node is drawn on: the nearest view with one of its own, at or above it. */
  readonly surface: readonly [number, number] | undefined
  readonly seats: readonly Seat[]
}

/** Whether two sets of props hold the same values, since a parent builds a new object on every commit. */
const alike = (a: Model, b: Model) => {
  const names = Object.keys(a)
  return names.length === Object.keys(b).length && names.every(name => Object.is(a[name], b[name]))
}

/** Read one addressed message out of a frame. A frame can come from another machine, so anything may stand there. */
const noteOf = (message: unknown): Note | undefined => {
  if (message === null || typeof message !== "object") return undefined
  const { to, tag } = message as Partial<Note>
  return typeof to === "string" && typeof tag === "string" ? message as Note : undefined
}

/**
 * What a body in a frame decoded to, so that a rollback re-running the same frame decodes it once.
 *
 * A frame can come from another machine, so a body that does not fit its schema is dropped rather than failing the
 * tick: every peer reads the same bytes with the same schema and drops the same one, and the match goes on.
 */
const Dropped = Symbol.for("arcadekit/kernel/Dropped")
const read = new WeakMap<object, unknown>()
const decoded = (body: unknown, decode: (body: unknown) => unknown) => {
  const known = typeof body === "object" && body !== null ? body : undefined
  if (known !== undefined && read.has(known)) return read.get(known)
  let made: unknown
  try {
    made = decode(body)
  } catch {
    made = Dropped
  }
  if (known !== undefined) read.set(known, made)
  return made
}
/** A message without fields may arrive as its tag alone. */
const bodyOf = ({ decode }: Record_, { tag, body }: Note) =>
  decode === undefined ? body ?? null : decoded(body ?? { _tag: tag }, value => decode(tag, value))

type Picked = Child & { readonly path: string; readonly surface?: readonly [number, number] }

/** A room comes after the key. What splits a path is escaped in it, because a room can have any name. */
const pathOf = (parent: string, { scene, key, room }: Child) => {
  const own = room === undefined ? key : `${key ?? ""}@${room.replace(/[%/@]/g, encodeURIComponent)}`
  return `${parent}/${scene.name}${own === undefined ? "" : `:${own}`}`
}

function once(children: readonly Picked[]) {
  const twice = children.find((child, i) => children.findIndex(other => other.path === child.path) !== i)
  if (twice) throw new Error(`${twice.path} is selected twice`)
  return children
}

/** What a node is in one commit, as far as asking its logic and its view for children goes. */
interface Asked extends Pick<Live, "node" | "scene" | "props"> {
  /** The tick of that commit. A session counts its own. */
  readonly tick: number
}

/** How one walk reaches the views: what each node's view placed, and how each session stands with its room. */
interface Views {
  readonly ask: (
    node: Asked, at: Place, reads: () => Reading, links: ReadonlyMap<string, Link>
  ) => Placement | undefined
  /** Commit only: mark what a view inside a session no longer places where the session predicts. */
  readonly again?: (made: Placement, at: Place) => Placement
  readonly link: (path: string) => Link | undefined
  /** The surface under what `view` draws at a node: its own when it opens one, else the one `above` it. */
  readonly surface: (view: Sight | undefined, path: string, above: Place["surface"]) => Place["surface"]
}

/**
 * The children of one node: what its logic selects, then what its view places. A view also says which view draws
 * each slot, which is how the tree below the root finds its views without a registry.
 */
function select(
  asked: Asked, at: Place, roster: readonly string[], reads: (path: string) => Reading, views: Views,
  ahead?: (named: readonly Picked[]) => void
): readonly Picked[] {
  const { scene, props, node: { model, key } } = asked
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
  const drawn = views.ask(asked, at, () => reads(at.path), links)
  // A view that opened a surface with `h.viewport` draws its children on that one, not on the surface above it.
  const on = drawn?.surface ?? at.surface
  return once([...named, ...drawn?.placed ?? []].map(child => {
    const view = child.view ?? sightOf(drawn?.drawn, child.name, child.key)
    const path = pathOf(at.path, child)
    const surface = views.surface(view, path, on)
    return { ...child, ...(view && { view }), ...(surface && { surface }), path }
  }))
}

/**
 * What one node reads in the predicted tree. A session's nodes hold what it predicts there. A local node has one state
 * and is only copied into it, so `model` answers for the original.
 */
const predicting = (trees: () => Foreseen, reader: () => Live | undefined, model: (live: Live) => unknown): Reads =>
  readsOf(() => {
    const live = reader()
    return live && trees().predicted.from(live)
  }, target => sharing(target, target.remote ? target.node.model : model(trees().confirmed.from(target))))

export interface ProgramOptions {
  /** What the program that opens this one was given. A world finds the solver of its physics here. */
  readonly services: Context.Context<never>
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
  readonly inside?: (path: string) => Inside | undefined
  /** Local tier only: the checkpoint of the session a node selected, by that node's path. */
  readonly checkpointOf?: (path: string) => string | undefined
  /** Local tier only: how the session a node selected stands with its room, so a view can place a child on it. */
  readonly linkAt?: (path: string) => Link | undefined
  /** Local tier only: the size of the element a panel fills at a node, by that node's path. */
  readonly measured?: (path: string, ...panel: Parameters<Measured>) => ReturnType<Measured>
  /** Local tier only: what an effect takes the place of when a scene starts it. */
  readonly replaces?: (effect: unknown) => Source | undefined
}

export function program(root: Record_, {
  services, tier = "simulation", globals = [], dt = 1 / 60, props: given = {}, view,
  inside, checkpointOf, linkAt, measured, replaces
}: ProgramOptions) {
  /**
   * What every view placed at the last commit, by node path. Reviving a tree reuses it instead of running the views
   * again: a view may place a child on an action or a link, and asking it twice with different values would mount
   * that child at the commit and lose it on the next tick. It also keeps the views off the hot paths that only need
   * the shape of the tree, such as routing one seat's frame into each session.
   */
  let placements: { readonly of: unknown; readonly at: ReadonlyMap<string, Placement | undefined> } = {
    of: undefined, at: new Map()
  }

  /**
   * What a view may read when the commit asks it for children. `find` names the node that reads for a path, and
   * `trees` answers with what the player is shown beside it. A view inside a session is asked on the commit the session
   * has confirmed, `inside`, so whatever it reads there is confirmed as well.
   */
  function sight(
    find: (path: string) => Live | undefined, model: (live: Live) => unknown, trees?: () => Foreseen
  ) {
    return (path: string, inside?: Pick<Live, "node">): Reading => {
      const reads = readsOf(() => find(path), target => sharing(target, model(target)))
      if (inside) return { ...reads, confirmed: { ...reads, model: inside.node.model } }
      return { ...reads, predicted: trees ? predicting(trees, () => find(path), model) : reads }
    }
  }

  const noLinks: ReadonlyMap<string, Link> = new Map()

  /** What one view draws and places. `alpha` is 1 there, so `h.lerp` reads the model of the commit it is given. */
  const placement = (
    { node, props, tick }: Asked, { path, view, surface, seats }: Place, reads: Reading,
    links: ReadonlyMap<string, Link>, routed: (path: string, action: string) => number
  ) => view?.place({
    model: node.model, props, key: node.key, tick, seats, world: node.world, links, ...(surface && { surface }),
    measured: panel => measured?.(path, panel), input: action => routed(path, action), ...reads
  })

  const surfaceOf: Views["surface"] = (view, path, above) =>
    view?.surface ? view.surface(panel => measured?.(path, panel)) : above

  /**
   * Ask every view afresh and remember what it placed. A commit does this, because only a commit holds this tick's
   * routed input, worlds and links.
   */
  const asking = (
    record: Map<string, Placement | undefined>, routed: (path: string, action: string) => number
  ): Views => ({
    link: path => linkAt?.(path),
    surface: surfaceOf,
    ask: (node, at, reads, links) => {
      if (!at.view) return undefined
      const made = placement(node, at, reads(), links, routed)
      record.set(at.path, made)
      return made
    }
  })

  /** Reuse the placements of one commit. A node that commit never asked is asked now, with nothing routed. */
  const reusing = (known: ReadonlyMap<string, Placement | undefined>): Views => {
    const fresh = asking(new Map(), () => 0)
    return {
      ...fresh,
      ask: (node, at, reads, links) => known.has(at.path) ? known.get(at.path) : fresh.ask(node, at, reads, links)
    }
  }

  /** One walk of the tree. `own` enters a node of this tier, `remote` a simulation node a session shows. */
  interface Visitor<P> {
    readonly own: (child: Picked, at: Place, parent: P | undefined) => { readonly node: Node; readonly next: P } | undefined
    readonly remote: (foreign: Foreign, at: Place, parent: P) => P
    /** Before a node's view is asked: the children its logic selected. */
    readonly ahead?: (named: readonly Picked[], parent: P) => void
    /** Before the views inside a session are asked: everything the session shows, under its session node. */
    readonly arrive?: (seen: Inside, session: P) => void
  }

  /**
   * Walk from the root down. A session node is followed by the simulation inside it, whose nodes carry the local
   * children their views place, so one tree holds both tiers while only this tier's nodes are this tier's own.
   */
  function walk<P>(
    { tick, roster }: Pick<State, "tick" | "roster">, reads: ReturnType<typeof sight>, views: Views, visitor: Visitor<P>,
    show = inside
  ) {
    const step = (child: Picked, at: Place, parent: P | undefined) => {
      const entered = visitor.own(child, at, parent)
      if (!entered) return
      const { node, next } = entered
      if (child.session === undefined) {
        const self = { node, scene: child.scene, props: child.props ?? {}, tick }
        for (const picked of select(self, at, roster, reads, views, named => visitor.ahead?.(named, next))) {
          step(picked, { path: picked.path, view: picked.view, surface: picked.surface, seats: at.seats }, next)
        }
        return
      }
      const seen = show?.(at.path)
      if (!seen) return
      visitor.arrive?.(seen, next)
      const seats = seatsIn(seen)
      const above = new Map<string, { readonly at: Place; readonly held: P; readonly drawn: Placement | undefined }>()
      for (const foreign of seen.nodes) {
        const up = foreign.under === undefined ? undefined : above.get(foreign.under)
        if (foreign.under !== undefined && up === undefined) continue
        // The session's view draws the simulation's root; deeper nodes are drawn by the view above them.
        const drawing = foreign.under === undefined ? at.view
          : sightOf(up!.drawn?.drawn, foreign.slot, foreign.node.key)
        const path = shownAt(at.path, foreign)
        const here: Place = {
          path,
          view: drawing,
          surface: views.surface(drawing, path, up ? up.drawn?.surface ?? up.at.surface : at.surface),
          seats
        }
        const held = visitor.remote(foreign, here, up?.held ?? next)
        const made = views.ask(foreign, here, () => reads(here.path, foreign), noLinks)
        const drawn = made && seen.predicted && views.again ? views.again(made, here) : made
        above.set(foreign.within, { at: here, held, drawn })
        const below = drawn?.surface ?? here.surface
        for (const picked of (drawn?.placed ?? []).map(one => ({ ...one, path: pathOf(here.path, one) }))) {
          const { path, view } = picked
          step(picked, { path, view, surface: views.surface(view, path, below), seats }, held)
        }
      }
    }
    const start: Place = { path: root.name, view, surface: views.surface(view, root.name, undefined), seats: [] }
    step({ scene: root, path: root.name, props: given, ...(view && { view }) }, start, undefined)
  }

  /** The newest commit of a simulation with the tree it was made of, so the tick after it need not find it again. */
  let derived: { readonly of: State | undefined; readonly order: readonly Live[] } = { of: undefined, order: [] }

  /** A node of this tier in its place, under the parent it was selected by. */
  const liveOf = (child: Picked, node: Node, at: Place, parent: Live | undefined): Live => {
    const { scene, props = {} } = child
    const live: Live = {
      node, scene, props, parent, owner: scene.owned ? node.key : parent?.owner ?? null, children: [],
      ...(child.name !== undefined && { slot: child.name }), ...(at.view && { view: at.view }),
      ...(at.seats.length > 0 && { seats: at.seats }),
      ...(child.session !== undefined && { session: child.session }),
      ...((child.hidden || parent?.hidden) && { hidden: true })
    }
    parent?.children.push(live)
    return live
  }

  /**
   * Find the logic of every node again by asking each parent what it selects. No registry is needed.
   *
   * `restore` runs before a node is read, which is how a checkpoint decodes each model with the scene it belongs to.
   * A local tree has no checkpoint, so it is revived by path and tolerates a node the tree no longer reaches. `show`
   * replaces what its session nodes show, for a commit whose sessions have moved on.
   */
  function revive(
    state: State, restore?: (scene: Record_, node: Node) => Node, show?: ProgramOptions["inside"]
  ): readonly Live[] {
    if (restore === undefined && derived.of === state) return derived.order
    const order: Live[] = []
    const saved = new Map(state.nodes.map(node => [node.path, node]))
    let taken = 0
    const views = placements.of === state ? reusing(placements.at) : asking(new Map(), () => 0)
    /** Every simulation node by path. A view may read one that this walk has not reached. */
    const arrived = new Map<string, Live>()
    const find = (path: string) => arrived.get(path) ?? order.find(live => live.node.path === path)
    walk<Live>(state, sight(find, live => live.node.model), views, {
      arrive: ({ nodes }, session) => {
        for (const live of graft({ ...session, children: [] }, nodes)) arrived.set(live.node.path, live)
      },
      own(child, at, parent) {
        const { scene, path } = child
        let own = state.nodes[taken]
        if (tier === "local") {
          own = saved.get(path)
          // Mounted at the coming commit: a node first ticks after the commit that made it.
          if (own === undefined) return undefined
        } else if (own?.path !== path || own.key !== (child.key ?? null)) {
          throw new InvalidCheckpoint({ cause: new TypeError(`expected ${path}, found ${own?.path}`) })
        }
        taken++
        const node = restore ? restore(scene, own) : own
        const live = liveOf(child, node, at, parent)
        order.push(live)
        return { node, next: live }
      },
      remote(foreign, at, parent) {
        const live: Live = {
          node: { ...foreign.node, path: at.path }, scene: foreign.scene, props: foreign.props, parent,
          owner: foreign.owner, children: [], ...(foreign.slot !== undefined && { slot: foreign.slot }),
          ...(at.view && { view: at.view }), seats: at.seats,
          // Only the simulation's root has the session node above it. Every deeper node takes the session of its parent.
          remote: { at: parent.remote?.at ?? parent.node.path, within: foreign.within, tick: foreign.tick },
          ...(parent.hidden && { hidden: true })
        }
        order.push(live)
        parent.children.push(live)
        return live
      }
    }, show)
    if (tier !== "local") {
      const orphan = state.nodes[taken]
      if (orphan) throw new InvalidCheckpoint({ cause: new TypeError(`nothing selects ${orphan.path}`) })
    }
    return order
  }

  /**
   * Hold one node to its schemas and the rules its scene declared. What its last life already passed is not read twice.
   *
   * What passes is frozen: every later tick, a rollback and a reader share these objects, so a handler that wrote
   * into one would change ticks that already happened.
   */
  function judge(scene: Record_, node: Node, props: Model, at: number, last?: Live) {
    const fit = (part: "model" | "props", value: unknown, held: unknown) => {
      const check = scene.checks?.[part]
      if (value === held) return
      try {
        check?.(value, held)
        // A node that lived through this tick had its model frozen by the handler that returned it.
        if (part === "props" || last === undefined) freeze(value)
      } catch (cause) {
        throw new InvalidState({ scene: node.path, tick: at, part, cause })
      }
    }
    fit("model", node.model, last?.node.model)
    fit("props", props, last && alike(last.props, props) ? props : undefined)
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
    /** Simulation tier only: the node in the commit being made. */
    readonly now?: Live
  }

  /** Keep, mount and unmount from the root down. `changed` names the seat that last changed a node's model this tick. */
  function commit(
    state: Pick<State, "tick" | "seed" | "roster" | "spent">,
    before: ReadonlyMap<string, Live>,
    desk: ReadonlyMap<Live, Pick<Node, "model" | "timers" | "random" | "world">>,
    changed: ReadonlyMap<Live, string>,
    shown: ReadonlyMap<string, Live> = new Map(),
    routed: (path: string, action: string) => number = () => 0,
    trees: () => Foreseen = () => foresee([], () => undefined)
  ): State {
    const nodes: Node[] = []
    const order: Live[] = []
    const record = new Map<string, Placement | undefined>()
    /** Nodes this commit mounts, made once whether a view above them asks first or the walk reaches them first. */
    const born = new Map<string, { readonly node: Node; readonly next: Above }>()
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
        // `init` is the only place that fills a world from nothing, so it alone receives the writer. It schedules
        // the same way, because a timer that runs from the moment a scene exists has no other handler to start it.
        let model: unknown
        let timers: readonly Timer[] = []
        const after = (key: string, ticks: number, tag: string, body?: unknown) => {
          timers = [
            ...timers.filter(timer => timer.key !== key),
            { key, due: dueIn(state.tick, ticks), tag, ...(body !== undefined && { body }) }
          ].sort((a, b) => byText(a.key, b.key))
        }
        const fill = (world: unknown) => {
          model = scene.init?.({ key, props, random: stream, world, after, roster: state.roster }) ?? {}
        }
        let world: unknown
        if (scene.world === undefined) fill(undefined)
        else {
          const draws = Object.assign(stream, { for: streams(state.seed, path, state.tick) })
          world = initial(scene.world, { tick: state.tick, dt, random: draws, services }, writer => void fill(writer))
        }
        node = {
          path, key, mounted: state.tick, opener, model, timers, random,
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
    const find = (path: string) => born.get(path)?.next.at ?? shown.get(path)
    const model = (live: Live) => desk.get(live)?.model ?? live.node.model
    const reads = sight(find, model, trees)
    const views: Views = {
      ...asking(record, routed),
      again(made, at) {
        if (made.placed.length === 0) return made
        const live = shown.get(at.path)!, now = trees().predicted.find(live)
        const drawn = now && placement(
          { ...now, tick: now.remote!.tick }, at, { ...reads(at.path, live), ...predicting(trees, () => live, model) },
          noLinks, routed
        )
        const still = (child: Child) => drawn?.placed.some(one => one.scene === child.scene && one.key === child.key)
        const marked: Placement = {
          ...made, placed: made.placed.map(child => still(child) ? child : { ...child, hidden: true })
        }
        record.set(at.path, marked)
        return marked
      }
    }
    walk<Above>(state, reads, views, {
      own(child, at, parent) {
        const made = make(child, parent)
        judge(child.scene, made.node, child.props ?? {}, state.tick, made.next.live)
        nodes.push(made.node)
        if (tier === "local") return made
        const now = liveOf(child, made.node, at, parent?.now)
        order.push(now)
        return { node: made.node, next: { ...made.next, now } }
      },
      ahead,
      // A simulation node is the session's own; the local tier only hangs the children of its view on it.
      remote({ owner }, at) {
        const live = shown.get(at.path)
        return { live, at: live, opener: null, owner }
      }
    })
    const next = { ...state, nodes }
    placements = { of: next, at: record }
    // The next tick would ask every parent again and be told the same: a simulation has no view and no clock but this.
    if (tier !== "local") derived = { of: next, order }
    return next
  }

  function tick(state: State, input: Input, probe: Probe = {}): State {
    const { roster, frames, confirmed = [], authority } = input
    const order = revive(state), now = state.tick + 1
    if (probe.input) {
      for (const player of roster) {
        for (const [action, entry] of Object.entries(frames[player]?.actions ?? {})) {
          if (isChosen(entry)) for (const data of entry) probe.input(player, action, data)
          else if (isPress(entry) && entry.pressed) probe.input(player, action)
        }
      }
    }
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
    /** The feeds a scene has stopped in this tick, and the requests it has replaced. It hears no more of either. */
    const stopped = new Map<Live, Source[]>()
    const stop = (live: Live, source: Source) => void stopped.set(live, [...stopped.get(live) ?? [], source])
    /** Whose frames bring messages: any seat's to a local scene, and to a simulation those of its authority alone. */
    const speakers = tier === "local" ? roster : authority === undefined ? [] : [authority]
    /** By the sender's place in the tree. The sort is stable, so what one sender did stays in call order. */
    const ordered = <A extends { readonly sender: Live }>(sent: readonly A[]) =>
      sent.toSorted((a, b) => order.indexOf(a.sender) - order.indexOf(b.sender))
    const model = (live: Live) => settled.get(live)
    const read = (target: Live) => sharing(target, model(target))
    let foreseen: Foreseen | undefined
    /** What the player is shown, beside the tree this tick runs. It is built when something asks for it. */
    const trees = () => foreseen ??= foresee(order, path => inside?.(path))
    const predicted = (live: Live) => predicting(trees, () => live, model)

    const value = (live: Live, action: string) => strongest(hears, input, live, action)
    const valueOf = (live: Live, player: string, action: string) => received(hears, input, live, player, action)

    function run(live: Live, label: string, handler: Record_["step"], given: {
      readonly cause?: string | null
      readonly player?: string
      readonly from?: string | null
      readonly body?: unknown
    } = {}) {
      if (!handler) return
      const own = desk.get(live)!
      const { cause = null, player = null, from = null, body = null } = given
      // The same body runs again when a rollback repeats this tick.
      if (tier !== "local") freeze(body)
      const soil = ground(live)
      const start = blank(own.model, own.timers)
      const call: Call = {
        live, tick: now, dt, roster, here, body, from, player, own, world: () => soil?.view(), read, predicted,
        value, valueOf, checkpointOf, built: 0
      }
      const returned = handler(new Turn(start, call))
      const end = draftOf(returned) ?? { ...start, model: returned }
      // A handler keeps one chain of transitions. Any other link it built is work it dropped: a lost `evolve`, or a
      // world edit that would never reach the world.
      if (end.depth !== call.built) throw new Error(`${live.scene.name}.${label} discarded a transition`)
      if (end.writes.length > 0 && soil === undefined) {
        throw new TypeError(`${live.scene.name} has no world to write`)
      }
      if (cause !== null && end.model !== own.model) changed.set(live, cause)
      if (end.model !== own.model) {
        // Later handlers and other scenes read this before the commit judges it.
        try {
          own.model = freeze(end.model)
        } catch (cause) {
          throw new InvalidState({ scene: live.node.path, tick: now, part: "model", cause })
        }
      }
      own.timers = end.timers
      for (const change of end.writes) soil!.write(change)
      outbox.push(...end.mail.map(mail => ({ ...mail, sender: live, cause })))
      facts.push(...end.facts.map(fact => ({ ...fact, sender: live })))
      // A local scene speaks for the player who owns it, else for the seat it belongs to, else for the one it ran for.
      const seat = live.owner ?? live.node.opener ?? cause ?? player ?? roster[0]
      if (seat === undefined) return
      for (const effect of end.effects) {
        const older = replaces?.(effect)
        if (older !== undefined) stop(live, older)
        probe.ran?.(live.node.path, effect, seat)
      }
      for (const { key, stream } of end.feeds) {
        if (stream === null) stop(live, { kind: "feed", key })
        probe.watched?.(live.node.path, key, stream, seat)
      }
      for (const raised of end.presses) probe.pressed?.(raised, seat)
    }

    /** What reaches a scene from outside the tick, then its step. A scene with entities runs their rules between. */
    function first(live: Live) {
      const soil = ground(live)
      const step = () => run(live, "step", live.scene.step)
      if (soil !== undefined) return soil.round(worldFrame(live), () => outside(live), step)
      outside(live)
      step()
    }

    /** What a world sees of its node: the clock, the input after routing, and a way to tell the scene something. */
    function worldFrame(live: Live): WorldFrame {
      const { scene, node } = live
      const actions = scene.input ?? []
      const reading = (player: string) =>
        Object.fromEntries(actions.map(action => [action, received(hears, input, live, player, action)]))
      const seats = roster.map((player, slot) => Object.freeze({ slot, player: player as PlayerId, input: reading(player) }))
      const stream = streams(state.seed, node.path, now)
      return {
        tick: now,
        dt,
        timer: probe.timing?.(node.path),
        services,
        random: Object.assign(() => {
          const value = desk.get(live)!
          const [drawn, next] = draw(value.random)
          value.random = next
          return drawn
        }, { for: stream }),
        input: Object.fromEntries(actions.map(action => [action, strongest(hears, input, live, action)])),
        seats,
        presses: presses(live),
        accepts: type => scene.codecs?.messages?.[type.tag] === type,
        tell: message => {
          const handler = scene.update?.[message._tag]
          if (handler) run(live, message._tag, handler, { body: message })
          else run(live, "world", $ => $.emit(message._tag, message))
        }
      }
    }

    /** What players did for one node on this tick: by player, and then in the order the scene lists its actions. */
    function presses(live: Live): Press[] {
      const { scene } = live
      const done: Press[] = [], pressed = new Set<string>()
      for (const id of roster) {
        const player = id as PlayerId
        for (const action of scene.input ?? []) {
          const entry = frames[player]?.actions[action]
          const decode = scene.choices?.[action]
          // Most of a frame is held and starts nothing here, so who hears an entry is asked last.
          if (decode === undefined) {
            if (!isPress(entry) || !entry.pressed || !hears(live, player, action)) continue
            done.push({ player, action, first: !pressed.has(action) })
            pressed.add(action)
          } else if (isChosen(entry) && hears(live, player, action)) {
            // Two players who choose on one tick are both heard, and so are two choices of one player.
            for (const raw of entry) {
              const data = decoded(raw, decode)
              if (data !== Dropped) done.push({ player, action, first: false, data })
            }
          }
        }
      }
      return done
    }

    /**
     * Round 0, first half, in this order: what the scenes of a session emitted, due timers, messages, and what the
     * players did.
     */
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
      for (const speaker of speakers) {
        for (const message of frames[speaker]?.messages ?? []) {
          const note = noteOf(message)
          if (note === undefined || note.to !== node.path) continue
          const { source } = note
          if (source !== undefined && stopped.get(live)?.some(one => sameSource(one, source))) continue
          // The authority speaks to a scene whoever owns it. Whatever a player does in a simulation is input.
          const admitted = tier === "local"
            ? scene.update?.[note.tag] !== undefined && listens(live, speaker)
            : scene.authorized?.includes(note.tag) === true
          if (!admitted) continue
          const body = bodyOf(scene, note)
          if (body !== Dropped) run(live, note.tag, scene.update?.[note.tag], { cause: speaker, body })
        }
      }
      for (const { player, action, first, data } of presses(live)) {
        // One press per action per tick, the lowest slot first.
        if (first || data !== undefined) run(live, action, scene.press?.[action], { cause: player, player, body: data ?? null })
      }
    }

    const visited = probe.reverse ? here.toReversed() : here
    const emitted: Fact[] = []
    /** Between rounds: reads move forward, and what was sent becomes the next inbox. */
    function turn() {
      // Nothing sent and nothing told: there is no round to read in, and the commit reads the desk.
      if (outbox.length === 0 && facts.length === 0) return outbox
      settled = new Map(order.map(live => [live, desk.get(live)!.model]))
      const inbox = ordered(outbox)
      emitted.push(...ordered(facts).map(({ sender: _sender, ...fact }) => fact))
      outbox = []
      facts = []
      return inbox
    }
    for (const live of visited) first(live)
    for (let round = 1, inbox = turn(); inbox.length > 0; round++, inbox = turn()) {
      if (round > MaxRounds) throw new Error(`TickFailed: scenes still answer each other after ${MaxRounds} rounds`)
      for (const { sender, to, label } of inbox) probe.mail?.(round, sender.node.path, to.node.path, label)
      for (const live of visited) {
        const own = inbox.filter(mail => mail.to === live)
        for (const mail of own) run(live, mail.label, mail.run, mail)
        if (own.length > 0) ground(live)?.settle(worldFrame(live))
      }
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
    const shown = tier === "local" ? new Map(order.map(live => [live.node.path, live])) : before
    const routed = (path: string, action: string) => {
      const live = shown.get(path)
      return live === undefined ? 0 : strongest(hears, input, live, action)
    }
    const next = commit({ tick: now, seed: state.seed, roster, spent }, before, desk, changed, shown, routed, trees)
    for (const fact of emitted) probe.emitted?.(fact)
    return next
  }

  return {
    root,
    start: (roster: readonly string[], seed = 1): State =>
      commit({ tick: 0, seed, roster, spent: {} }, new Map(), new Map(), new Map()),
    tick,
    services,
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
      if (!state.nodes.some(node => node.world !== undefined)) return textOf(state)
      const nodes = revive(state).map(({ node, scene }) =>
        node.world === undefined || scene.world === undefined
          ? node
          : { ...node, world: saveWorld(scene.world, node.world) })
      return textOf({ ...state, nodes })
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
    /**
     * What a node lets a session inside it have of one player's raw frame: the first of the two routing passes. The
     * messages of a raw frame are addressed to this tree, so none of them goes along.
     */
    pass(state: State, input: Input, path: string, player: string): Frame {
      const order = revive(state)
      const { hears } = route(order.filter(live => live.remote === undefined), state.spent, input, globals)
      const session = order.find(live => live.node.path === path)
      const { actions, turned, groups } = input.frames[player] ?? neutral
      const open = (action: string) => session !== undefined && hears(session, player, action)
      return {
        actions: Object.fromEntries(Object.entries(actions).filter(([action]) => open(action))),
        ...(turned && { turned: Object.fromEntries(Object.entries(turned).filter(([action]) => open(action))) }),
        groups: groups.map(group => group.filter(open)).filter(group => group.length > 1),
        messages: []
      }
    }
  }
}

export type Program = ReturnType<typeof program>
