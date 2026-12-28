/**
 * What a development tool keeps of a running game: a bounded window of commits, of what happened in each tick, and
 * of what each tick cost.
 *
 * One probe serves both the history and the profile, so a tool that shows both hears each tick once. A commit is plain
 * immutable data, worlds included, and two commits share every node that did not change. So retaining a window is cheap:
 * nothing is copied and nothing is encoded until an export asks for it. A page keeps no past, so the window holds what
 * its nodes cost and never what they held.
 */
import type { Drawn } from "../browser/Browser.js"
import type { Fact, Probe, State, SystemClock } from "../internal/kernel/records.js"
import { metricsOf } from "../internal/node/look.js"
import type { Saved } from "../internal/node/tree.js"
import type { Frame, Memory, Network, Options, Part, Report, Tick, Timing } from "./Profiler.js"
import { hostOf, sessionsOf, type Simulation, type Source, tickOf } from "./source.js"

/** One row of the activity log. The kinds are the ones the panel filters by. */
export interface Item {
  readonly tick: number
  readonly kind: "Input" | "Emitted" | "Transition"
  readonly name: string
  /** The player an input is from, the game that announced, or the class of the node that came or went. */
  readonly from: string
  /** The session it happened in, by the path of the node that holds it. A bare session is at the empty path. */
  readonly at: string
  readonly value: unknown
}

/** One watched tick: what every session committed, what the tick cost, and what happened during it. */
export interface Entry {
  readonly tick: number
  /** The commit of each session as this tick left it, by the path of the node that holds it. */
  readonly commits: ReadonlyMap<string, State>
  readonly nodes: readonly Part[]
  readonly rows: readonly Item[]
  /** The whole tick, when a host measured it. */
  readonly ms: number | null
  readonly memory: Memory
  readonly network: Network | undefined
}

/** What one part has spent in one tick so far. */
interface Spent {
  ms: number
  readonly timings: Map<string, { -readonly [K in keyof Timing]: Timing[K] }>
}

/** One tick of a session. When a rollback runs it again, it is written anew and stays where it was in the window. */
interface Run {
  readonly tick: number
  readonly into: Draft
  /** The commit it ran from. */
  from: State
  readonly rows: Item[]
}

/** A mutable entry under construction. */
interface Draft {
  readonly tick: number
  readonly commits: Map<string, State>
  readonly spent: Map<string, Spent>
  readonly runs: Run[]
  nodes: readonly Part[]
  ms: number | null
  memory: Memory
  network: Network | undefined
}

/** One session this tool watches. */
interface Watched {
  readonly session: Simulation
  /** The ticks a rollback can still run again, by the tick of the session. */
  readonly open: Map<number, Run>
  /** The run whose commit has not been read yet. */
  last: Run | undefined
  /** Stop watching it. */
  readonly leave: () => void
}

const empty: Memory = Object.freeze({
  nodes: 0, entities: 0, slots: 0, columnBytes: 0, physicsBytes: 0, bodies: 0, contacts: 0
})

const heap = () =>
  (globalThis.performance as Performance & { memory?: { usedJSHeapSize: number } })?.memory?.usedJSHeapSize

const fields = [
  "sentPackets", "receivedPackets", "sentBytes", "receivedBytes", "backpressure",
  "lead", "rollbacks", "connections", "queued", "lostPackets", "rttMs"
] as const

/** A node that came or went. */
interface Moved {
  readonly type: string
  readonly path: string
}

/**
 * The nodes that came and went between two commits. Commits share what did not change, so a part of the tree that is the
 * same object in both is skipped, and no tree has to go back to either of them.
 */
function moved(was: Saved, now: Saved): { readonly came: readonly Moved[]; readonly gone: readonly Moved[] } {
  const came: Moved[] = [], gone: Moved[] = []
  const pathOf = (above: string, { id, name }: Saved) => above + (name === "#" ? id : name)
  const all = (node: Saved, above: string, into: Moved[]) => {
    const path = pathOf(above, node)
    into.push({ type: node.type, path })
    for (const child of node.children) all(child, path + "/", into)
  }
  const compare = (old: Saved, node: Saved, above: string) => {
    if (old === node) return
    const path = pathOf(above, node) + "/"
    const had = new Map(old.children.map(child => [child.id, child]))
    for (const child of node.children) {
      const before = had.get(child.id)
      had.delete(child.id)
      if (before) compare(before, child, path)
      else all(child, path, came)
    }
    for (const child of had.values()) all(child, path, gone)
  }
  compare(was, now, "")
  return { came, gone }
}

export interface TrackOptions extends Options {
  /** Keep the activity log. A profiler alone does not need it. */
  readonly log?: boolean
}

/** How many ticks and frames to keep. It throws for a number that no window can have. */
export function sizeOf({ maxTicks = 300 }: Options): number {
  if (!Number.isSafeInteger(maxTicks) || maxTicks < 1) throw new RangeError("Expected a positive history size")
  return maxTicks
}

/**
 * Watch one source until `close`. Nothing is measured before this is called, and nothing after. It throws when another
 * tool watches the source already.
 */
export function track(source: Source, options: TrackOptions = {}) {
  const limit = sizeOf(options)
  const host = hostOf(source)
  const budgetMs = 1000 / (host?.clock.hz ?? options.hz ?? 60)
  const clock = options.now ?? (() => performance.now())
  const heapUsed = options.heapUsed ?? heap
  const keep = options.log ?? false
  const entries = new Map<number, Draft>()
  const frames: Frame[] = []
  /** The sessions being watched, by path, so one that is gone stops being asked and a new life is picked up. */
  const watched = new Map<string, Watched>()
  let sampleErrors = 0
  let closed = false

  function read<A>(fn: () => A): A | undefined {
    try { return fn() } catch { sampleErrors++ }
  }
  function valid(value: number | undefined) {
    if (value === undefined || (Number.isFinite(value) && value >= 0)) return value
    sampleErrors++
    return undefined
  }

  function draft(tick: number): Draft {
    const found = entries.get(tick)
    if (found) return found
    const made: Draft = {
      tick, commits: new Map(), spent: new Map(), runs: [], nodes: [], ms: null, memory: empty, network: undefined
    }
    entries.set(tick, made)
    // The newest `maxTicks` ticks and no more. A rollback may run a tick older than any this tool has seen.
    if (entries.size > limit) entries.delete(Math.min(...entries.keys()))
    return made
  }

  /** The tick that runs now. */
  const stamp = () => tickOf(source) + 1

  function measure(): Memory {
    const trees = host === undefined ? [] : [metricsOf(host.page.tree)]
    // A session stands at its newest commit, so this restores nothing.
    for (const { session } of watched.values()) trees.push(session.program.metrics(session.state))
    const used = valid(read(heapUsed))
    let { nodes, entities, slots, columnBytes, physicsBytes, bodies, contacts } = empty
    for (const tree of trees) {
      nodes += tree.nodes
      entities += tree.entities
      slots += tree.slots
      columnBytes += tree.columnBytes
      for (const solver of tree.physics) {
        physicsBytes += solver.bytes
        bodies += solver.bodies
        contacts += solver.contacts
      }
    }
    return Object.freeze({
      nodes, entities, slots, columnBytes, physicsBytes, bodies, contacts, ...(used !== undefined && { heapUsed: used })
    })
  }

  function network(): Network | undefined {
    const output: Partial<Record<keyof Network, number>> = {}
    let lead = 0
    let rollbacks = 0
    let linked = false
    for (const { session } of watched.values()) {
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

  /** Take the samples of a tick that has just committed. */
  function sample(into: Draft) {
    into.nodes = Object.freeze([...into.spent].filter(([, { timings }]) => timings.size > 0).map(([at, { ms, timings }]) =>
      Object.freeze({ at, ms, timings: Object.freeze([...timings.values()].map(row => Object.freeze({ ...row }))) })))
    if (host === undefined) into.ms = into.nodes[0]?.ms ?? null
    into.memory = measure()
    into.network = network()
  }

  /** Read the commit of the last run of a session, once there is one. */
  function settle(at: string, one: Watched) {
    const { last, session } = one, { state } = session
    one.last = undefined
    // A rollback took the tick back, and it runs again now. A tick that threw left no commit either.
    if (last === undefined || state.tick !== last.tick) return
    last.into.commits.set(at, state)
    if (keep) {
      const { came, gone } = moved(last.from.game.image.root, state.game.image.root)
      const row = (name: string) => ({ type, path }: Moved): Item =>
        ({ tick: last.into.tick, at, kind: "Transition", name, from: type, value: { path } })
      last.rows.push(...came.map(row("Mounted")), ...gone.map(row("Unmounted")))
    }
    if (host === undefined) sample(last.into)
  }

  /** Add what a part measures in one run to what it has spent in this tick already. */
  function timing(into: Draft, at: string): SystemClock {
    const spent = into.spent.get(at) ?? { ms: 0, timings: new Map() }
    into.spent.set(at, spent)
    const before = spent.ms
    // The clock that is asked may be that of another tool, so the first measurement is known by what it reports. A node
    // reports after the systems in it, which started later.
    let first = Infinity
    return {
      now: clock,
      system(name, phase, start, end) {
        const key = phase + "/" + name
        const row = spent.timings.get(key) ?? { name, phase, ms: 0, count: 0 }
        spent.timings.set(key, row)
        row.ms += end - start
        row.count++
        first = Math.min(first, start)
        spent.ms = before + end - first
      }
    }
  }

  /** The probe of a session, made anew at the start of each of its ticks. */
  function begin(at: string, one: Watched): Probe {
    settle(at, one)
    const { open, session } = one, from = session.state, tick = from.tick + 1
    for (const known of open.keys()) if (known <= session.confirmed.tick) open.delete(known)
    let run = open.get(tick)
    if (run === undefined) {
      const into = draft(stamp())
      run = { tick, into, from, rows: [] }
      into.runs.push(run)
      open.set(tick, run)
    }
    run.from = from
    run.rows.length = 0
    one.last = run
    const { into, rows } = run
    // A page pays for a rollback in the tick that rolls back. Without one, a tick is the session's own.
    if (host === undefined) into.spent.delete(at)
    return {
      timing: timing(host === undefined ? into : draft(stamp()), at),
      ...(keep && {
        input: (player: string, action: string, data?: unknown) => rows.push({
          tick: into.tick, at, kind: "Input", name: action, from: `player ${player}`, value: data ?? {}
        }),
        emitted: (fact: Fact) => rows.push({
          tick: into.tick, at, kind: "Emitted", name: fact.tag, from: session.program.name, value: fact.message
        })
      })
    }
  }

  /** Watch every session there is. One that appeared since the last tick is picked up here, and one that is gone let go. */
  function attach() {
    const live = sessionsOf(source)
    for (const [at, { leave, session }] of watched) {
      if (live.get(at) === session) continue
      leave()
      watched.delete(at)
    }
    for (const [at, session] of live) {
      if (watched.has(at)) continue
      const one: Watched = { session, open: new Map(), last: undefined, leave: session.watch(() => begin(at, one)) }
      watched.set(at, one)
    }
  }

  /** A page has run a tick, and every session it holds stands at its newest commit. */
  function ticked(tick: number, ms: number) {
    const into = draft(tick)
    into.ms = ms
    attach()
    for (const [at, one] of watched) {
      settle(at, one)
      // A session that is paused, or waits for its peers, ran nothing and stands where it stood.
      into.commits.set(at, one.session.state)
    }
    sample(into)
  }

  if (host !== undefined) {
    // The clock refuses a second tool. A page does not, so it is taken only after the clock is.
    host.clock.watch({
      ticked,
      drawn: (frame: Drawn) => {
        frames.push(frame)
        while (frames.length > limit) frames.shift()
      }
    })
    host.page.watch(() => timing(draft(stamp()), ""))
  }
  attach()

  /** Let go of everything this tool watches, and of nothing another one does. */
  function close() {
    if (closed) return
    flush()
    closed = true
    host?.clock.watch(undefined)
    host?.page.watch(undefined)
    for (const { leave } of watched.values()) leave()
    watched.clear()
  }

  /**
   * Read the commits that nobody has read yet. A bare session does not say when its tick is over, so without this a
   * session that stands still would hide the very tick it stopped on.
   */
  function flush() {
    for (const [at, one] of watched) settle(at, one)
  }

  /** Every entry whose tick has committed, oldest first. */
  function window(): readonly Entry[] {
    flush()
    const now = tickOf(source)
    return [...entries.values()].filter(({ tick }) => tick <= now).sort((a, b) => a.tick - b.tick)
      .map(({ commits, memory, ms, network, nodes, runs, tick }) =>
        Object.freeze({ tick, commits, nodes, rows: runs.flatMap(run => run.rows), ms, memory, network }))
  }

  function report(): Report {
    const ticks: readonly Tick[] = window().map(({ memory, ms, network, nodes, tick }) =>
      Object.freeze({ tick, ms, nodes, memory, network }))
    const durations = ticks.flatMap(tick => tick.ms === null ? [] : [tick.ms]).sort((a, b) => a - b)
    return Object.freeze({
      format: 3 as const,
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
    /** The newest tick that has committed into the window. */
    get latest() {
      flush()
      const now = tickOf(source)
      return [...entries.keys()].reduce((newest, tick) => tick <= now ? Math.max(newest, tick) : newest, -1)
    },
    clear() {
      // A committed tick nobody has read yet would come back with the next report.
      for (const one of watched.values()) {
        one.last = undefined
        one.open.clear()
      }
      entries.clear()
      frames.length = 0
      sampleErrors = 0
    },
    close
  }
}

export type Tracked = ReturnType<typeof track>
