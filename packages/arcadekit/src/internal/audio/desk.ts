/** What the sounds of a page share: the voices of the device. */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import type { Bus, Driver, Master, Stats } from "./device.js"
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

export function limitOf(voices: number) {
  if (!Number.isSafeInteger(voices) || voices < 1) throw new RangeError(`\`maxVoices\` is ${voices}, and has to be a whole number above 0`)
  return voices
}

export class Desk {
  /** Who has a voice, the oldest first. */
  private readonly holders = new Set<Holder>()
  private readonly buses = new Set<Bus | Master>()
  private readonly silent = new Set<string>()
  private readonly kept = new Set<Kept<unknown>>()
  /** The sessions that look after what is kept for them. */
  private readonly keepers = new WeakSet<Live>()
  private readonly most: number
  /** The nodes that say they hear a space. */
  readonly ears = new Map<Live, Space<any>>()
  /** Where the ears of each picture are at this tick, for as far as a sound has asked. */
  readonly heard = new Map<Live, Map<Space<any>, unknown>>()
  private last: { readonly tree: Tree; readonly tick: number } | undefined
  constructor(readonly driver: Driver, maxVoices = 32) {
    this.most = limitOf(maxVoices)
  }

  /** Every sound says that a tick has begun, and the first one tells the device. */
  beat(tree: Tree) {
    if (this.last?.tree === tree && this.last.tick === tree.tick) return
    this.last = { tree, tick: tree.tick }
    this.heard.clear()
    this.driver.beat(tree)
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
    this.holders.add(holder)
    this.buses.add(bus)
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
    node.processes.push(Effect.sync(() => {
      this.beat(node.tree)
      check()
    }))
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
      buses: Object.fromEntries([...this.buses].map(bus => [bus.name, {
        voices: all.filter(it => it.bus.name === bus.name).length, gain: bus._tag === "Bus" ? bus.gain ?? 1 : 1
      }]))
    }
  }
}

/** The device of the program. `WebAudio.layer` provides the one of a browser, and `Audio.silent` one for a test. */
export class Mixer extends Context.Service<Mixer, Desk>()("arcadekit/Audio/Mixer") {}
