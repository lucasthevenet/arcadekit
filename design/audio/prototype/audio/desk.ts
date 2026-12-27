/** What a page has once: voices, buses, shots that wait a moment, and what outlives the node that started it. */
import { Cause, Effect, type Scope } from "effect"
import type { Asset } from "arcadekit/assets"
import { type Followed, isAbsent } from "../../../../packages/arcadekit/dist/internal/page/follow.js"
import type { AudioError, Bus, BusLevel, Clip, Driver, Live, Master, Start, Stats, Stream, Track, Tree, Voice } from "./device.ts"

/** Seconds that a shot may be late. A click that unlocks the device is told a tick or two before the device runs. */
const patience = 0.2
/** Seconds that take the click out of a sound which starts in its middle, or stops there. */
export const soft = 0.02

export interface Held extends Voice {
  readonly bus: Bus | Master
  readonly priority: number
}
export interface Asked extends Omit<Start, "at"> { readonly priority: number }

interface Waiting {
  /** The cue it is of. Only its last shot waits, or all of them would be heard at once. */
  readonly of: object
  readonly until: number
  /** Whether it is done with: it was played, or never will be. */
  readonly play: () => boolean
}

/** What one node asks of a bus. */
export interface Asking extends BusLevel { readonly bus: Bus | Master }

/** Something that goes on for a game node after its page node is gone, until every machine agrees on that end. */
export interface Kept {
  readonly followed: Followed
  /** Which node had it, as seen from the one that follows. */
  readonly path: string
  readonly held: unknown
  readonly end: () => void
}

/** Whether a game node is in the confirmed tick, is not there yet, or will never be there again. */
export function agreedOn(followed: Followed): "early" | "there" | "gone" {
  const at = followed.match.asked("confirmed")
  if (!at?.game) return "early"
  try {
    followed.agreed()
    return "there"
  } catch (cause) {
    if (!isAbsent(cause)) throw cause
    return at.tick < followed.origin.saved.born!.tick ? "early" : "gone"
  }
}
/** Whether two page nodes follow the same game node, although a rollback made it, or them, once more. */
function same(a: Followed, b: Followed) {
  const one = a.origin.saved, two = b.origin.saved
  return a.match === b.match && a.saved.type === b.saved.type && one.born!.tick === two.born!.tick
    && one.born!.random === two.born!.random && a.saved.id - one.id === b.saved.id - two.id
}

export class Desk {
  private readonly voices = new Set<Held>()
  private readonly asking = new Set<Asking>()
  private readonly kept = new Set<Kept>()
  private readonly watched = new WeakSet<Live>()
  private readonly levels = new Map<string, number>()
  private waiting: Waiting[] = []
  private beaten = -1
  /** Where the ears of each picture are. They are looked for once per tick. */
  readonly ears = new Map<Live, Map<object, unknown>>()
  constructor(readonly driver: Driver, private readonly most: number) {
    driver.onRunning(() => this.flush(Infinity))
  }

  readonly load = (clip: Clip | Stream): Effect.Effect<Track, Asset.LoadError | AudioError, Scope.Scope> => this.driver.load(clip)
  readonly log = (cause: Cause.Cause<unknown>) => console.warn(`A sound stays silent. ${Cause.pretty(cause)}`)

  /** Once per tick, by whichever node of the page is first. */
  beat(tree: Tree) {
    if (this.beaten === tree.tick) return
    this.beaten = tree.tick
    this.ears.clear()
    for (const kept of this.kept) if (kept.followed.match.node.freed || agreedOn(kept.followed) === "gone") this.drop(kept)
    this.flush(this.driver.wall(tree))
  }

  // Voices ------------------------------------------------------------------------------------------------------------

  /** A voice, or nothing when all are taken by what matters more. `lost` is told when another one takes it. */
  start(tree: Tree, { priority, ...asked }: Asked, at: number, ended: () => void, lost: () => void): Held | undefined {
    const { bus } = asked, there = [...this.voices], own = there.filter(it => it.bus === bus)
    const full = "maxVoices" in bus && own.length >= bus.maxVoices! ? own : there.length >= this.most ? there : []
    if (full.length > 0) {
      const last = full.reduce((a, b) => b.priority < a.priority ? b : a)
      if (last.priority > priority) return undefined
      this.voices.delete(last)
      last.stop(soft)
      this.losing.get(last)?.()
    }
    this.levelOf(tree, bus)
    const voice = this.driver.start({ ...asked, at }, () => {
      this.voices.delete(held)
      ended()
    })
    const held: Held = {
      bus, priority, look: voice.look, gain: voice.gain, rate: voice.rate,
      stop: seconds => {
        this.voices.delete(held)
        voice.stop(seconds)
      }
    }
    this.voices.add(held)
    this.losing.set(held, lost)
    return held
  }
  private readonly losing = new WeakMap<Held, () => void>()

  /** Play this now, or within a moment, or never. */
  shoot(of: object, tree: Tree, track: () => Track | "failed" | undefined, asked: Omit<Asked, "track">) {
    const play = () => {
      const now = track()
      if (now === "failed") return true
      if (!now || this.driver.state() !== "running") return false
      this.start(tree, { ...asked, track: now }, this.driver.soon(tree), () => {}, () => {})
      return true
    }
    this.waiting = this.waiting.filter(it => it.of !== of)
    if (!play()) this.waiting.push({ of, until: this.driver.wall(tree) + patience, play })
  }
  /** Something was loaded, or the device runs. Do not wait for the next tick. */
  hurry(tree: Tree) {
    this.flush(this.driver.wall(tree))
  }
  private flush(now: number) {
    // The time of a page is not known between two ticks, so only those that are not late by the last one are there.
    this.waiting = this.waiting.filter(({ until, play }) => (now === Infinity || now <= until) && !play())
  }

  // Buses -------------------------------------------------------------------------------------------------------------

  ask(tree: Tree, asking: Asking, seconds: number) {
    this.asking.add(asking)
    this.level(tree, asking.bus, seconds)
  }
  forget(asking: Asking) {
    this.asking.delete(asking)
  }
  letGo(tree: Tree, asking: Asking, seconds: number) {
    this.asking.delete(asking)
    this.level(tree, asking.bus, seconds)
  }
  private levelOf(tree: Tree, bus: Bus | Master) {
    if (!this.levels.has(bus.name)) this.level(tree, bus, 0)
  }
  private level(tree: Tree, bus: Bus | Master, seconds: number) {
    const all = [...this.asking].filter(it => it.bus.name === bus.name), own = bus._tag === "Bus" ? bus : undefined
    const sends = new Map((own?.sends ?? []).map(({ to, gain }) => [to, gain]))
    for (const { sends: more } of all) for (const [to, gain] of more) sends.set(to, Math.max(gain, sends.get(to) ?? 0))
    for (const [to] of sends) this.levelOf(tree, to)
    const gain = all.reduce((gain, one) => gain * one.gain, own?.gain ?? 1)
    const lowest = Math.min(own?.lowpass ?? Infinity, ...all.map(it => it.lowpass ?? Infinity))
    this.levels.set(bus.name, gain)
    this.driver.level(bus, { gain, lowpass: lowest === Infinity ? undefined : lowest, sends }, seconds)
  }

  // What outlives its node --------------------------------------------------------------------------------------------

  keep(kept: Kept) {
    this.kept.add(kept)
    const { node } = kept.followed.match
    if (this.watched.has(node)) return
    this.watched.add(node)
    // No node of the page may be left that would call it.
    node.undo.push(() => { for (const kept of this.kept) if (kept.followed.match.node === node) this.drop(kept) })
    node.processes.push(Effect.sync(() => this.beat(node.tree)))
  }
  private drop(kept: Kept) {
    this.kept.delete(kept)
    kept.end()
  }
  /** Take up what the page node before had, when the end of that one was a guess that did not hold. */
  take(followed: Followed, path: string): unknown {
    for (const kept of this.kept) {
      if (kept.path !== path || !same(kept.followed, followed)) continue
      this.kept.delete(kept)
      return kept.held
    }
    return undefined
  }

  stats(): Stats {
    const count = (name: string) => [...this.voices].filter(it => it.bus.name === name).length
    return {
      state: this.driver.state(), voices: this.voices.size,
      buses: Object.fromEntries([...this.levels].map(([name, gain]) => [name, { gain, voices: count(name) }]))
    }
  }
}
