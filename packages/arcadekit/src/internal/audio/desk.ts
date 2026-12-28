/** What the sounds of a page share: the voices of the device, and the buses. */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import { Buses } from "./buses.js"
import type { Bus, Driver, Master, Start, Stats, Track, Voice } from "./device.js"
import type { Live, Space, Tree } from "../node/tree.js"
import type { Followed } from "../page/follow.js"

/** Whoever has a voice, or wants one. */
export interface Holder {
  readonly bus: Bus | Master
  readonly priority: number
  /** Something else has the voice now. */
  readonly lose: () => void
}

/** What goes on although its node is gone, because the end of the game node may be a wrong guess. */
export interface Kept<A> {
  readonly followed: Followed
  /** Which node had it, as seen from the one that follows. */
  readonly path: string
  readonly held: A
  /** That end was right, or nothing has taken it up. */
  readonly end: () => void
}

/** One time that something happens. */
export interface Shot {
  /** The cue it is of. */
  readonly of: object
  readonly tree: Tree
  readonly bus: Bus | Master
  readonly priority: number
  readonly start: Omit<Start, "at">
  /** Nothing while it loads. */
  readonly track: () => Track | "failed" | undefined
}
/** Seconds that a shot may be late. A click that unlocks the device is told a tick or two before the device runs. */
const patience = 0.2
/** What takes the click out of something that stops before its end. In seconds. */
export const soft = 0.02
const timeOf = ({ tick, dt }: Tree) => tick * dt

export function limitOf(voices: number) {
  if (!Number.isSafeInteger(voices) || voices < 1) throw new RangeError(`\`maxVoices\` is ${voices}, and has to be a whole number above 0`)
  return voices
}

export class Desk {
  /** Who has a voice, the oldest first. */
  private readonly holders = new Set<Holder>()
  private readonly silent = new Set<string>()
  private readonly kept = new Set<Kept<unknown>>()
  /** The sessions that look after what is kept for them. */
  private readonly keepers = new WeakSet<Live>()
  private readonly most: number
  readonly buses: Buses
  /** The nodes that say they hear a space. */
  readonly ears = new Map<Live, Space<any>>()
  /** Where the ears of each picture are at this tick, for as far as a sound has asked. */
  readonly heard = new Map<Live, Map<Space<any>, unknown>>()
  /** What is heard of the shots, and when it is over. Nobody else looks after them. */
  private readonly shots = new Map<Holder, { readonly tree: Tree; readonly voice: Voice; readonly until: number }>()
  /** The last shot of each cue that could not be heard yet. If more of them waited, all would be heard at once. */
  private readonly waiting = new Map<object, { readonly shot: Shot; readonly until: number }>()
  private readonly tended = new WeakSet<Tree>()
  private last: { readonly tree: Tree; readonly tick: number } | undefined
  constructor(readonly driver: Driver, maxVoices = 32) {
    this.most = limitOf(maxVoices)
    this.buses = new Buses(driver)
  }

  /** Every sound says that a tick has begun, and the first one tells the device. */
  beat(tree: Tree) {
    if (this.last?.tree === tree && this.last.tick === tree.tick) return
    this.last = { tree, tick: tree.tick }
    this.heard.clear()
    this.driver.beat(tree)
    for (const [holder, { voice, until }] of this.shots) if (this.driver.clock() >= until) {
      voice.done()
      this.shots.delete(holder)
      this.give(holder)
    }
    for (const [cue, { shot, until }] of this.waiting) if (timeOf(shot.tree) > until || this.fire(shot)) this.waiting.delete(cue)
  }

  /** Look after the shots of the page of a node, also when no node is left that made one. */
  tend(node: Live) {
    const { tree } = node
    if (this.tended.has(tree)) return
    this.tended.add(tree)
    let root = node
    while (root.parent) root = root.parent
    root.processes.push({ run: Effect.sync(() => this.beat(tree)), always: true })
    root.undo.push(() => {
      for (const [cue, { shot }] of this.waiting) if (shot.tree === tree) this.waiting.delete(cue)
      for (const [holder, shot] of this.shots) if (shot.tree === tree) {
        holder.lose()
        this.give(holder)
      }
    })
  }
  /** Play it now, or within a moment, or never. */
  shoot(shot: Shot) {
    this.beat(shot.tree)
    this.waiting.delete(shot.of)
    if (!this.fire(shot)) this.waiting.set(shot.of, { shot, until: timeOf(shot.tree) + patience })
  }
  /** Whether it is done with: it is heard, or never will be. */
  private fire({ tree, bus, priority, start, track }: Shot): boolean {
    const now = track(), state = this.driver.state()
    if (now === "failed" || state === "hidden") return true
    if (now === undefined || state === "locked") return false
    const holder: Holder = {
      bus, priority,
      lose: () => {
        this.shots.get(holder)?.voice.stop(soft)
        this.shots.delete(holder)
      }
    }
    if (!this.take(holder, false)) return true
    const at = this.driver.soon()
    this.shots.set(holder, { tree, voice: now.play({ ...start, at }), until: at + now.seconds / start.rate })
    return true
  }

  /**
   * Take a voice. When there is none left, the oldest one of the lowest priority gives way. One that `waits` does not take
   * it from its equals: they would take it back from each other on each tick.
   */
  take(holder: Holder, waits: boolean): boolean {
    const { bus } = holder, limit = bus._tag === "Bus" && bus.maxVoices || Infinity
    let own = 0, last: Holder | undefined, lastOwn: Holder | undefined
    for (const it of this.holders) {
      if (!last || it.priority < last.priority) last = it
      if (it.bus !== bus) continue
      own++
      if (!lastOwn || it.priority < lastOwn.priority) lastOwn = it
    }
    const loser = own >= limit ? lastOwn : this.holders.size >= this.most ? last : undefined
    if (loser) {
      if (waits ? loser.priority >= holder.priority : loser.priority > holder.priority) return false
      this.holders.delete(loser)
      loser.lose()
    }
    this.buses.use(bus)
    this.holders.add(holder)
    return true
  }
  give(holder: Holder) {
    this.holders.delete(holder)
  }

  keep(kept: Kept<unknown>) {
    this.kept.add(kept)
    const { node } = kept.followed.match
    if (this.keepers.has(node)) return
    this.keepers.add(node)
    const check = () => {
      for (const one of this.kept) if (one.followed.match.node === node && !one.followed.mayReturn()) {
        this.kept.delete(one)
        one.end()
      }
    }
    // The nodes that follow a game are made before any process runs, so what is still here then is wanted by none of them.
    node.processes.push({ always: true, run: Effect.sync(() => {
      this.beat(node.tree)
      check()
    }) })
    node.undo.push(check)
  }
  /** Take up what this node had before a correction made it once more. */
  resume<A>(followed: Followed, path: string, is: (held: unknown) => held is A): A | undefined {
    for (const one of this.kept) if (one.path === path && one.followed.isAlso(followed) && is(one.held)) {
      this.kept.delete(one)
      return one.held
    }
    return undefined
  }

  /** Say why something is not heard, once for each address. */
  report(url: string, error: unknown): Effect.Effect<void> {
    return Effect.suspend(() => {
      if (this.silent.has(url)) return Effect.void
      this.silent.add(url)
      return Effect.logWarning(`${url} stays silent`, error)
    })
  }

  stats(): Stats {
    const all = [...this.holders]
    return {
      state: this.driver.state(), voices: all.length,
      buses: Object.fromEntries(this.buses.gains().map(([name, gain]) => [name, { voices: all.filter(it => it.bus.name === name).length, gain }]))
    }
  }
}

/** The device of the program. `WebAudio.layer` provides the one of a browser, and `Audio.silent` one for a test. */
export class Mixer extends Context.Service<Mixer, Desk>()("arcadekit/Audio/Mixer") {}
