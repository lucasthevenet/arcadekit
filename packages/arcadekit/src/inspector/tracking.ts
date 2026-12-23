/**
 * What a development tool keeps of a running game: a bounded window of commits, of what happened in each tick, and
 * of what each tick cost.
 *
 * One probe serves both the history and the profile, because the kernel lets one tool watch a session at a time. A
 * commit is plain immutable data in checkpoint form, worlds included, so retaining a window is cheap: nothing is
 * copied and nothing is encoded until an export asks for it.
 */
import type { Drawn } from "../browser/Browser.js"
import type { Plan as WorldPlan } from "../internal/world.js"
import type { Fact, Probe, State, SystemClock } from "../internal/kernel/records.js"
import type { Frame, Memory, Network, Node, Options, Report, System, Tick } from "./Profiler.js"
import { hostOf, type Simulation, type Source, sessionsOf, tickOf } from "./source.js"

/** One row of the activity log. The kinds are the ones the panel filters by. */
export interface Item {
  readonly tick: number
  readonly kind: "Input" | "Sent" | "Emitted" | "Transition"
  readonly name: string
  /** The scene it happened in, or the seat or player an input is from. */
  readonly scene: string
  /** The session it happened in, by the path of the node that selected it. The local tree is the empty path. */
  readonly at: string
  readonly value: unknown
}

/** One watched tick: what every watched part committed, what it cost, and what happened during it. */
export interface Entry {
  readonly tick: number
  /** The commit of the local tree at the empty path, and of each session at the path of its node. */
  readonly commits: ReadonlyMap<string, State>
  readonly nodes: readonly Node[]
  readonly rows: readonly Item[]
  /** The whole tick, when a host measured it. */
  readonly ms: number | null
  readonly memory: Memory
  readonly network: Network | undefined
}

/** The name of the scene a path ends in. A node under a key keeps the contract's name. */
export const sceneOf = (path: string) => {
  const own = path.slice(path.lastIndexOf("/") + 1)
  const key = own.indexOf(":")
  return key === -1 ? own : own.slice(0, key)
}

interface Span {
  readonly path: string
  readonly systems: System[]
  origin: number | undefined
  end: number
}

interface Opened {
  readonly tick: number
  readonly spans: Map<string, Span>
  /** Whether this tick's work has already been read into its entry. A rollback reruns a tick and replaces it. */
  settled: boolean
}

const empty: Memory = Object.freeze({ entities: 0, slots: 0, columnBytes: 0, physicsBytes: 0, bodies: 0, contacts: 0 })

const heap = () =>
  (globalThis.performance as Performance & { memory?: { usedJSHeapSize: number } })?.memory?.usedJSHeapSize

const fields = [
  "sentPackets", "receivedPackets", "sentBytes", "receivedBytes", "backpressure",
  "lead", "rollbacks", "connections", "queued", "lostPackets", "rttMs"
] as const

/** What one watched part committed in one tick. A rerun of that tick replaces it whole. */
interface Part {
  readonly commit: State
  readonly nodes: readonly Node[]
  readonly rows: readonly Item[]
  readonly memory: Memory
}

/** A mutable entry under construction. Each watched part fills its own place in it as its tick closes. */
interface Draft {
  readonly tick: number
  readonly parts: Map<string, Part>
  /** Rows of a tick still running. They move into the part when it settles. */
  readonly pending: Map<string, Item[]>
  ms: number | null
  network: Network | undefined
}

export interface TrackOptions extends Options {
  /** Keep the activity log. A profiler alone does not need it. */
  readonly log?: boolean
  /** Simulation steps per second, when the source does not say. Defaults to 60. */
  readonly hz?: number
}

/**
 * Watch one source until `close`. Nothing is measured before this is called, and nothing after.
 */
export function track(source: Source, options: TrackOptions = {}) {
  const limit = options.maxTicks ?? 300
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("Expected a positive history size")
  const host = hostOf(source)
  const budgetMs = 1000 / (host?.clock.hz ?? options.hz ?? 60)
  const clock = options.now ?? (() => performance.now())
  const heapUsed = options.heapUsed ?? heap
  const keep = options.log ?? false
  const entries = new Map<number, Draft>()
  const frames: Frame[] = []
  const opened = new Map<string, Opened>()
  /** The sessions being watched, by path, so one that is gone stops being asked and a new life is picked up. */
  const watched = new Map<string, Simulation>()
  let tree = false
  let timed = false
  /** The ECS world of each node, found again only when a session's node list changes. */
  const plans = new Map<string, { readonly shape: string; readonly at: ReadonlyMap<string, WorldPlan> }>()
  let sampleErrors = 0
  let closed = false

  function read<A>(fn: () => A): A | undefined {
    try { return fn() } catch { sampleErrors++ }
  }
  function valid(value: number | undefined, lower = 0) {
    if (value === undefined || (Number.isFinite(value) && value >= lower)) return value
    sampleErrors++
    return undefined
  }

  function draft(tick: number): Draft {
    const found = entries.get(tick)
    if (found) return found
    const made: Draft = { tick, parts: new Map(), pending: new Map(), ms: null, network: undefined }
    entries.set(tick, made)
    // The newest `maxTicks` ticks and no more. The oldest has no tick before it, so it carries no transitions.
    for (const [at] of entries) {
      if (entries.size <= limit) break
      entries.delete(at)
    }
    return made
  }

  const stamp = () => tickOf(source) + 1

  function row(item: Item) {
    if (!keep) return
    const held = draft(item.tick).pending
    const rows = held.get(item.at) ?? []
    if (rows.length === 0) held.set(item.at, rows)
    rows.push(item)
  }

  /** The ECS worlds of one session's nodes. The walk that finds them runs only when the node list changes. */
  function worlds(at: string, session: Simulation, state: State): ReadonlyMap<string, WorldPlan> {
    const shape = state.nodes.map(node => node.path).join("\n")
    const known = plans.get(at)
    if (known?.shape === shape) return known.at
    const found = new Map<string, WorldPlan>()
    for (const live of session.program.nodes(state)) {
      if (live.scene.world !== undefined) found.set(live.node.path, live.scene.world)
    }
    plans.set(at, { shape, at: found })
    return found
  }

  function measure(at: string, session: Simulation, state: State): Memory {
    const held = worlds(at, session, state)
    const used = valid(read(heapUsed))
    const own = used === undefined ? empty : { ...empty, heapUsed: used }
    if (held.size === 0) return own
    let { entities, slots, columnBytes, physicsBytes, bodies, contacts } = own
    for (const node of state.nodes) {
      const plan = held.get(node.path)
      const world = plan?.["~arcadekit/World"].metrics?.(node.world)
      if (!world) continue
      entities += world.entities
      slots += world.slots
      columnBytes += world.columnBytes
      for (const solver of world.physics) {
        physicsBytes += solver.bytes
        bodies += solver.bodies
        contacts += solver.contacts
      }
    }
    return Object.freeze({ ...own, entities, slots, columnBytes, physicsBytes, bodies, contacts })
  }

  function network(): Network | undefined {
    const output: Partial<Record<keyof Network, number>> = {}
    let lead = 0
    let rollbacks = 0
    let linked = false
    for (const session of watched.values()) {
      const progress = read(session.progress)
      if (!progress) continue
      linked = true
      lead = Math.max(lead, progress.predicted - progress.confirmed)
      rollbacks += progress.rollbacks
    }
    if (linked) Object.assign(output, { lead, rollbacks })
    const custom = options.network && read(options.network)
    if (custom) {
      for (const key of fields) {
        const value = valid(read(() => custom[key]))
        if (value !== undefined) output[key] = value
      }
    }
    return Object.keys(output).length ? Object.freeze(output) : undefined
  }

  /** Close one watched part's tick: keep its commit, its spans, what changed in its tree and the samples. */
  function settle(at: string, session: Simulation | undefined, open: Opened) {
    if (open.settled) return
    open.settled = true
    const state = session === undefined ? host!.shell.state : session.state
    const into = draft(open.tick)
    const nodes: Node[] = []
    for (const span of open.spans.values()) {
      if (span.origin === undefined) continue
      nodes.push(Object.freeze({
        at,
        path: span.path,
        scene: sceneOf(span.path),
        ms: span.end - span.origin,
        systems: Object.freeze(span.systems)
      }))
    }
    const rows = into.pending.get(at) ?? []
    into.pending.delete(at)
    if (keep) {
      const was = entries.get(open.tick - 1)?.parts.get(at)?.commit
      if (was) for (const node of changes(was, state)) rows.push({ ...node, tick: open.tick, at })
    }
    into.parts.set(at, {
      commit: state,
      nodes: Object.freeze(nodes),
      rows: Object.freeze(rows),
      memory: session === undefined ? empty : measure(at, session, state)
    })
    if (host === undefined) {
      const total = nodes.reduce((sum, node) => sum + node.ms, 0)
      into.ms = nodes.length > 0 ? total : null
    }
    into.network = network()
  }

  /** What a commit mounted or unmounted since the one before it. */
  function changes(was: State, now: State): readonly Omit<Item, "tick" | "at">[] {
    const before = new Set(was.nodes.map(node => `${node.path}@${node.mounted}`))
    const after = new Set(now.nodes.map(node => `${node.path}@${node.mounted}`))
    const rows: Omit<Item, "tick" | "at">[] = []
    for (const node of now.nodes) {
      if (!before.has(`${node.path}@${node.mounted}`)) {
        rows.push({ kind: "Transition", name: "Mounted", scene: sceneOf(node.path), value: { path: node.path } })
      }
    }
    for (const node of was.nodes) {
      if (!after.has(`${node.path}@${node.mounted}`)) {
        rows.push({ kind: "Transition", name: "Unmounted", scene: sceneOf(node.path), value: { path: node.path } })
      }
    }
    return rows
  }

  function timing(open: Opened, path: string): SystemClock {
    const found = open.spans.get(path)
    const span: Span = found ?? { path, systems: [], origin: undefined, end: 0 }
    if (!found) open.spans.set(path, span)
    return {
      now: () => {
        const at = clock()
        if (span.origin === undefined) span.origin = at
        return at
      },
      system(name, phase, start, end) {
        span.systems.push(Object.freeze({ name, phase, offsetMs: start - (span.origin ?? start), ms: end - start }))
        span.end = Math.max(span.end, end)
      }
    }
  }

  /** The probe of one watched part, rebuilt at the start of each of its ticks. */
  function begin(at: string, session: Simulation | undefined): Probe {
    const was = opened.get(at)
    if (was !== undefined) settle(at, session, was)
    const open: Opened = { tick: stamp(), spans: new Map(), settled: false }
    opened.set(at, open)
    return {
      timing: path => timing(open, path),
      // The outermost part is where input enters. A session under a host is handed what routing left of it.
      ...(at === "" && {
        input: (player: string, action: string, data?: unknown) =>
          row({
            tick: open.tick, at, kind: "Input", name: action,
            scene: `${host === undefined ? "player" : "seat"} ${player}`, value: data === undefined ? {} : data
          })
      }),
      emitted: (fact: Fact) =>
        row({
          tick: open.tick, at, kind: "Emitted", name: fact.tag,
          scene: fact.scene + (fact.key === null ? "" : ":" + fact.key), value: fact.body
        }),
      mail: (round, from, to, tag) =>
        row({
          tick: open.tick, at, kind: "Sent", name: tag, scene: sceneOf(from),
          value: { round, from, to }
        })
    }
  }

  /** Watch the tree and every session it holds. A session that appeared since the last tick is picked up here. */
  function attach() {
    if (host !== undefined && !tree) {
      host.shell.watch(() => begin("", undefined))
      tree = true
    }
    const live = sessionsOf(source)
    for (const [at, session] of live) {
      if (watched.get(at) === session) continue
      session.watch(() => begin(at, session))
      watched.set(at, session)
    }
    for (const [at, session] of [...watched]) {
      if (live.get(at) === session) continue
      watched.delete(at)
      opened.delete(at)
      plans.delete(at)
    }
  }
  // A part another tool already watches refuses, and this tool must not keep the parts it took before that one.
  try {
    attach()
    listen()
  } catch (cause) {
    close()
    throw cause
  }

  function listen() {
    if (host === undefined) return
    host.clock.watch({
      ticked: (tick, ms) => {
        draft(tick).ms = ms
        attach()
      },
      drawn: (frame: Drawn) => {
        frames.push(frame)
        while (frames.length > limit) frames.shift()
      }
    })
    timed = true
  }

  /** Let go of everything this tool watches, and of nothing another one does. */
  function close() {
    if (closed) return
    closed = true
    if (timed) host?.clock.watch(undefined)
    if (tree) host?.shell.watch(undefined)
    for (const session of watched.values()) session.watch(undefined)
    timed = tree = false
    watched.clear()
    opened.clear()
  }

  /**
   * Read every part whose tick has committed into its entry. A tick is open until the next one starts, so without
   * this a paused game would hide the very tick it stopped on.
   */
  function flush() {
    for (const [at, open] of opened) {
      if (!open.settled && tickOf(source) >= open.tick) settle(at, watched.get(at), open)
    }
  }

  const sum = (parts: Iterable<Part>): Memory => {
    let total: Memory = empty
    for (const part of parts) {
      total = {
        entities: total.entities + part.memory.entities,
        slots: total.slots + part.memory.slots,
        columnBytes: total.columnBytes + part.memory.columnBytes,
        physicsBytes: total.physicsBytes + part.memory.physicsBytes,
        bodies: total.bodies + part.memory.bodies,
        contacts: total.contacts + part.memory.contacts,
        ...(part.memory.heapUsed === undefined ? {} : { heapUsed: part.memory.heapUsed })
      }
    }
    return Object.freeze(total)
  }

  /** Every entry whose tick has committed, oldest first. */
  function window(): readonly Entry[] {
    flush()
    const found: Entry[] = []
    for (const entry of entries.values()) {
      if (entry.parts.size === 0) continue
      const parts = [...entry.parts.values()]
      found.push(Object.freeze({
        tick: entry.tick,
        commits: new Map([...entry.parts].map(([at, part]) => [at, part.commit])),
        nodes: parts.flatMap(part => part.nodes),
        rows: parts.flatMap(part => part.rows),
        ms: entry.ms,
        memory: sum(parts),
        network: entry.network
      }))
    }
    return found.sort((a, b) => a.tick - b.tick)
  }

  function report(): Report {
    const ticks: readonly Tick[] = window().map(entry => Object.freeze({
      tick: entry.tick, ms: entry.ms, nodes: entry.nodes, memory: entry.memory, network: entry.network
    }))
    const durations = ticks.flatMap(tick => tick.ms === null ? [] : [tick.ms]).sort((a, b) => a - b)
    return Object.freeze({
      format: 2 as const,
      ticks,
      frames: Object.freeze(frames.slice()),
      network: closed ? undefined : network(),
      summary: Object.freeze({
        budgetMs,
        meanMs: durations.reduce((sum, value) => sum + value, 0) / (durations.length || 1),
        p95Ms: durations[Math.ceil(durations.length * .95) - 1] ?? 0,
        peakMs: durations.at(-1) ?? 0,
        overBudget: durations.filter(value => value > budgetMs).length,
        dropped: frames.reduce((sum, frame) => sum + frame.dropped, 0),
        sampleErrors
      })
    })
  }

  return {
    report,
    entries: window,
    /** The commit of one watched part at a tick in the window. */
    commit: (at: string, tick: number): State | undefined => entries.get(tick)?.parts.get(at)?.commit,
    /** The newest tick that has committed into the window. */
    get latest() {
      flush()
      let newest = -1
      for (const entry of entries.values()) if (entry.parts.size > 0) newest = Math.max(newest, entry.tick)
      return newest
    },
    clear() {
      flush() // A committed tick nobody has read yet would come back with the next report.
      entries.clear()
      frames.length = 0
      sampleErrors = 0
    },
    close
  }
}

export type Tracked = ReturnType<typeof track>
