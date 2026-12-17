import * as Schema from "effect/Schema"
import type * as Scene from "../Scene.js"
import { freeze } from "./data.js"

const uint = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0xffff_ffff }))
const key = Schema.String.check(Schema.makeFilter(k => k.trim().length > 0))
const positive = Schema.Int.check(Schema.isGreaterThan(0))
export const fields = {
  randomSeed: Schema.optionalKey(uint),
  streams: Schema.optionalKey(Schema.Array(Schema.Tuple([key, uint]))),
  timers: Schema.optionalKey(Schema.Array(Schema.Struct({
    key, at: positive, interval: Schema.NullOr(positive), action: Schema.Unknown
  })))
}
type Timer = Scene.Timer<unknown>
type Cursor = readonly [string, number]
const empty = Object.freeze([])
const compare = (a: string, b: string) => a < b ? -1 : a === b ? 0 : 1
const byTime = (a: Timer, b: Timer) => a.at - b.at || compare(a.key, b.key)

function due(tick: number, ticks: number) {
  if (!Number.isSafeInteger(ticks) || ticks < 1 || !Number.isSafeInteger(tick + ticks)) {
    throw new RangeError("Timer delay must be positive and fit within the tick range")
  }
  return tick + ticks
}
function name(value: string) {
  if (typeof value !== "string" || !value.trim()) throw new TypeError("Expected a nonempty key")
  return value
}

// FNV-1a over UTF-16 code units with a final avalanche to spread similar keys.
function split(seed: number, key: string) {
  let n = seed ^ 0x811c9dc5
  for (let i = 0; i < key.length; i++) n = Math.imul(n ^ key.charCodeAt(i), 0x01000193)
  n = Math.imul(n ^ n >>> 16, 0x7feb352d)
  n = Math.imul(n ^ n >>> 15, 0x846ca68b)
  return (n ^ n >>> 16) >>> 0
}
const next = (n: number) => (Math.imul(n, 1664525) + 1013904223) >>> 0
const unit = 0x1_0000_0000

export type Timing<A> = {
  readonly randomState: number
  readonly randomSeed: number
  readonly streams: readonly Cursor[]
  readonly timers: readonly Scene.Timer<A>[]
}

export function restore<A>(data: {
  tick: number; randomState: number; randomSeed?: number; timers?: readonly Timer[]; streams?: readonly Cursor[]
}, decode: (value: unknown) => A): Timing<A> {
  const streams = data.streams ?? empty
  for (let i = 1; i < streams.length; i++) {
    if (streams[i - 1]![0] >= streams[i]![0]) throw new RangeError("Invalid stream order")
  }
  const keys = new Set<string>()
  const timers = data.timers?.map((timer, i, list) => {
    if (timer.at <= data.tick || keys.has(timer.key) || (i > 0 && byTime(list[i - 1]!, timer) >= 0) ||
      (timer.interval !== null && timer.at - data.tick > timer.interval)) throw new RangeError("Invalid timer")
    keys.add(timer.key)
    return { ...timer, action: decode(timer.action) }
  }) ?? empty
  return freeze({ randomState: data.randomState, randomSeed: data.randomSeed ?? data.randomState, streams, timers })
}

export function begin<A>(tick: number, previous: Timing<A> | number, validate: (a: A) => void) {
  const initial = typeof previous === "number"
  const randomSeed = initial ? previous : previous.randomSeed
  let current = initial ? previous : previous.randomState
  const streams = initial ? empty : previous.streams
  const timers = initial ? empty : previous.timers
  let cursors: Map<string, number> | undefined
  let queue: Map<string, Scene.Timer<A>> | undefined
  let open = true
  function check() {
    if (!open) throw new TypeError("This simulation tick has ended")
  }
  const random = Object.assign(() => {
    check()
    current = next(current)
    return current / unit
  }, {
    for(key: string) {
      check()
      name(key)
      return () => {
        check()
        cursors ??= new Map(streams)
        const n = next(cursors.get(key) ?? split(randomSeed, key))
        cursors.set(key, n)
        return n / unit
      }
    }
  })
  function edit() {
    return queue ??= new Map(timers.map(t => [t.key, t]))
  }
  function schedule(key: string, ticks: number, action: A, interval: number | null) {
    check()
    validate(action)
    const at = due(tick, ticks)
    edit().set(name(key), freeze({ key, at, action, interval }))
  }
  // Seal the due batch before handlers run. A new timer can only affect a future tick.
  let count = 0
  for (const t of timers) {
    if (t.at !== tick) break
    count++
    if (t.interval === null) edit().delete(t.key)
    else edit().set(t.key, freeze({ ...t, at: due(tick, t.interval) }))
  }
  return {
    due: count ? timers.slice(0, count) : empty,
    api: {
      random,
      after: (key: string, ticks: number, action: A) => schedule(key, ticks, action, null),
      every: (key: string, ticks: number, action: A) => schedule(key, ticks, action, ticks),
      cancel(key: string) { check(); return edit().delete(name(key)) }
    },
    savepoint() {
      const before = current
      const streamsBefore = cursors && new Map(cursors)
      const timersBefore = queue && new Map(queue)
      return () => {
        current = before
        cursors = streamsBefore
        queue = timersBefore
      }
    },
    finish(): Timing<A> {
      return {
        randomSeed, randomState: current,
        streams: cursors ? freeze([...cursors].sort(([a], [b]) => compare(a, b))) : streams,
        timers: queue ? freeze([...queue.values()].sort(byTime)) : timers
      }
    },
    close() { open = false }
  }
}
