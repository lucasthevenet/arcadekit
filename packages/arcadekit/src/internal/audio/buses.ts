/** How loud and how muffled each bus is: what it was declared with, and what the nodes of a page ask of it. */
import { type Bus, type Driver, type Level, type Master, restingOf } from "./device.js"

/** What one node asks of a bus, while it asks for something. */
export class Asking {
  level: Level | undefined
  constructor(readonly bus: Bus | Master) {}
}
const same = (a: Level | undefined, b: Level | undefined) => a === b || a !== undefined && b !== undefined && a.gain === b.gain
  && a.lowpass === b.lowpass && a.sends.size === b.sends.size && [...a.sends].every(([to, gain]) => b.sends.get(to) === gain)

interface Strip {
  /** What it is told at the moment. */
  level: Level
  readonly asked: Set<Asking>
}

/** The buses that a page has used so far. */
export class Buses {
  private readonly strips = new Map<Bus | Master, Strip>()
  /** The sends that a mix has asked for at some time. The way they opened stays, so none may ever lead back. */
  private readonly ways = new Map<Bus | Master, Set<Bus>>()
  constructor(private readonly driver: Driver) {}

  /** Somebody will be heard on it, and on whatever it feeds. */
  use(bus: Bus | Master): Strip {
    let strip = this.strips.get(bus)
    if (!strip) {
      for (const other of this.strips.keys()) if (other.name === bus.name) {
        throw new TypeError(`There are two buses with the name "${bus.name}". Declare it once, as a constant, and import that`)
      }
      strip = { level: restingOf(bus), asked: new Set() }
      this.strips.set(bus, strip)
    }
    for (const to of this.fed(bus)) this.use(to)
    this.driver.ready(bus)
    return strip
  }
  private fed(bus: Bus | Master): readonly Bus[] {
    return [...bus._tag === "Bus" ? (bus.sends ?? []).map(it => it.to) : [], ...this.ways.get(bus) ?? []]
  }

  /** Let a mix send from one bus to another. */
  connect(from: Bus | Master, to: Bus) {
    if (this.reaches(to, from)) throw new RangeError(`The bus "${from.name}" cannot send to "${to.name}", because that leads back to it`)
    this.use(to)
    const ways = this.ways.get(from) ?? new Set()
    this.ways.set(from, ways.add(to))
  }
  private reaches(from: Bus | Master, to: Bus | Master): boolean {
    // Everything goes on to the master.
    return from === to || to._tag === "Master" || this.fed(from).some(next => this.reaches(next, to))
  }

  /** Change what one node asks for, or let go of it. */
  ask(asking: Asking, level: Level | undefined, seconds: number) {
    if (same(asking.level, level)) return
    asking.level = level
    const { bus } = asking, strip = this.use(bus)
    if (level) strip.asked.add(asking)
    else strip.asked.delete(asking)
    const next = [restingOf(bus), ...[...strip.asked].map(it => it.level!)].reduce((all, one) => {
      const sends = new Map(all.sends)
      for (const [to, gain] of one.sends) sends.set(to, Math.max(gain, sends.get(to) ?? 0))
      return { gain: all.gain * one.gain, lowpass: Math.min(all.lowpass, one.lowpass), sends }
    })
    if (same(strip.level, next)) return
    strip.level = next
    this.driver.level(bus, next, seconds)
  }

  gains(): readonly (readonly [string, number])[] {
    return [...this.strips].map(([bus, { level }]) => [bus.name, level.gain])
  }
}
