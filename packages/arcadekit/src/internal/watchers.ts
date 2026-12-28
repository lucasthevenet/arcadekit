/** The development tools that watch one game: who they are, and how one tick reaches all of them. */
import type { Probe, SystemClock } from "./kernel/records.js"

/** Those who watch one thing, in the order in which they came. */
export type Watchers<T> = Map<object, T>

/** Add a listener. The function it returns takes this one out and no other, however often it is called. */
export function join<T>(watchers: Watchers<T>, listener: T): () => void {
  const key = {}
  watchers.set(key, listener)
  return () => { watchers.delete(key) }
}

/** Ask every listener once what it watches a tick with, and make one of the answers. Without listeners it only looks. */
function opened<T>(watchers: Watchers<() => T | undefined>, merge: (all: readonly T[]) => T): T | undefined {
  if (watchers.size === 0) return undefined
  const all: T[] = []
  for (const open of watchers.values()) {
    const one = open()
    if (one !== undefined) all.push(one)
  }
  return all.length > 1 ? merge(all) : all[0]
}

/** Several clocks read the time of the first one, so that no tool pays for the questions of another. */
const sharedClock = (all: readonly SystemClock[]): SystemClock => ({
  now: all[0]!.now,
  system(name, phase, start, end) {
    for (const one of all) one.system(name, phase, start, end)
  }
})

const sharedProbe = (all: readonly Probe[]): Probe => {
  const clocks = all.flatMap(({ timing }) => timing ?? [])
  return {
    input(player, action, data) {
      for (const one of all) one.input?.(player, action, data)
    },
    emitted(fact) {
      for (const one of all) one.emitted?.(fact)
    },
    timing: clocks.length > 1 ? sharedClock(clocks) : clocks[0]
  }
}

/** The clock of the next beat of a page, or nothing while nobody watches it. */
export const clockOf = (watchers: Watchers<() => SystemClock | undefined>) => opened(watchers, sharedClock)
/** The probe of the next tick of a session, or nothing while nobody watches it. */
export const probeOf = (watchers: Watchers<() => Probe | undefined>) => opened(watchers, sharedProbe)
