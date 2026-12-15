import * as Schema from "effect/Schema"
import type { ValueCodec } from "../internal/protocol.js"
import * as Scalar from "../math/Scalar.js"
import * as Tween from "./Tween.js"

interface Wait { readonly _tag: "Wait"; readonly ticks: number }
interface Cue<C extends string> { readonly _tag: "Cue"; readonly name: C; readonly onSkip: boolean }
interface Group<K extends string, C extends string> {
  readonly _tag: "Sequence" | "Parallel"
  readonly steps: readonly Part<K, C>[]
}
export type Part<K extends string, C extends string> = Tween.To<K> | Wait | Cue<C> | Group<K, C>

export const wait = (ticks: number): Wait => Object.freeze({ _tag: "Wait", ticks: Tween.duration(ticks) })
export function cue<const C extends string>(name: C, options: { readonly onSkip?: boolean } = {}): Cue<C> {
  if (!name.trim()) throw new TypeError("Expected a cue name")
  return Object.freeze({ _tag: "Cue", name, onSkip: options.onSkip ?? false })
}
function group(kind: Group<string, string>["_tag"]) {
  return <const K extends string = never, const C extends string = never>(...steps: Part<K, C>[]): Group<K, C> =>
    Object.freeze({ _tag: kind, steps: Object.freeze(steps) })
}
export const sequence = group("Sequence")
export const parallel = group("Parallel")

export type Status = "Running" | "Paused" | "Finished" | "Cancelled"
export interface State<N extends string> {
  readonly timeline: N
  readonly tick: number
  readonly status: Status
}
export interface Change<N extends string, C extends string> {
  readonly state: State<N>
  readonly cues: readonly C[]
  readonly completed: boolean
}
export interface Definition<N extends string, K extends string, C extends string> {
  readonly name: N
  readonly duration: number
  readonly schema: ValueCodec<State<N>>
  readonly cue: Schema.Literals<readonly C[]>
  readonly initial: () => State<N>
  readonly pause: (s: State<N>) => State<N>
  readonly resume: (s: State<N>) => State<N>
  readonly cancel: (s: State<N>) => State<N>
  readonly seek: (s: State<N>, tick: number) => State<N>
  readonly skip: (s: State<N>) => Change<N, C>
  readonly advance: (s: State<N>, ticks?: number) => Change<N, C>
  readonly sample: (s: State<N>, alpha?: number) => Readonly<Record<K, number>>
  readonly at: (time: number) => Readonly<Record<K, number>>
}

interface Segment {
  readonly start: number
  readonly end: number
  readonly value: number
  readonly ease: (t: number) => number
}

/** Compile nested parallel and sequential steps into numeric tracks and ordered cues. */
export function define<const N extends string, const K extends string, const C extends string = never>(spec: {
  readonly name: N
  readonly initial: Readonly<Record<K, number>>
  readonly timeline: Part<NoInfer<K>, C>
}): Definition<N, K, C> {
  const { name } = spec
  if (!name.trim()) throw new TypeError("Expected a timeline name")
  const tracks = new Map<K, { initial: number; segments: Segment[] }>()
  for (const k of Object.keys(spec.initial) as K[]) {
    const initial = spec.initial[k]
    if (!k.trim() || !Number.isFinite(initial)) throw new TypeError("Invalid initial value")
    tracks.set(k, { initial, segments: [] })
  }
  const cues: { name: C; tick: number; onSkip: boolean }[] = []
  function compile(node: Part<K, C>, start: number): number {
    switch (node._tag) {
      case "Wait": return Tween.duration(start + Tween.duration(node.ticks))
      case "Cue": {
        if (!node.name.trim()) throw new TypeError("Expected a cue name")
        cues.push({ name: node.name, tick: start, onSkip: node.onSkip })
        return start
      }
      case "To": {
        const track = tracks.get(node.channel)
        if (!track || !Number.isFinite(node.value)) throw new TypeError("Invalid channel " + node.channel)
        const end = Tween.duration(start + Tween.duration(node.ticks))
        track.segments.push({ start, end, value: node.value, ease: Tween.curve(node.ease) })
        return end
      }
      case "Sequence": return node.steps.reduce((time, step) => compile(step, time), start)
      case "Parallel": return node.steps.reduce((time, step) => Math.max(time, compile(step, start)), start)
      default: throw new TypeError("Unknown timeline instruction")
    }
  }
  const duration = Tween.duration(compile(spec.timeline, 0))
  for (const [key, { segments }] of tracks) {
    segments.sort((a, b) => a.start - b.start)
    for (let i = 1; i < segments.length; i++) {
      if (segments[i - 1]!.end > segments[i]!.start) throw new Error("Overlapping tweens for " + key)
    }
  }
  cues.sort((a, b) => a.tick - b.tick)
  function at(time: number) {
    if (!(time >= 0 && time <= duration)) throw new RangeError("Time outside the timeline")
    const values: [K, number][] = []
    for (const [k, { initial, segments }] of tracks) {
      let lo = 0, hi = segments.length
      while (lo < hi) {
        const mid = Math.floor((lo + hi) * .5)
        if (segments[mid]!.end <= time) lo = mid + 1
        else hi = mid
      }
      const from = segments[lo - 1]?.value ?? initial
      const next = segments[lo]
      const value = !next || time <= next.start ? from :
        Scalar.lerp(from, next.value, next.ease((time - next.start) / (next.end - next.start)))
      values.push([k, value])
    }
    return Object.freeze(Object.fromEntries(values)) as Readonly<Record<K, number>>
  }
  const schema = Schema.Struct({
    timeline: Schema.Literal(name), tick: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: duration })),
    status: Schema.Literals(["Running", "Paused", "Finished", "Cancelled"])
  }).check(Schema.makeFilter(s => (s.tick === duration) === (s.status === "Finished")))
  const read = Schema.decodeUnknownSync(schema, { onExcessProperty: "error" })
  const make = (tick: number, status: Status) => Object.freeze({ timeline: name, tick, status })
  const start = make(0, "Running")
  function active(s: State<N>) {
    read(s)
    return s.status === "Paused" || s.status === "Running"
  }
  function advance(s: State<N>, ticks: number, skip: boolean): Change<N, C> {
    if (!Number.isSafeInteger(ticks) || ticks < 0) throw new RangeError("Expected whole ticks")
    if (!active(s) || (!skip && s.status === "Paused") || !ticks) {
      return Object.freeze({ state: s, completed: false, cues: Object.freeze([]) })
    }
    const tick = Math.min(duration, s.tick + ticks)
    const completed = tick === duration
    const fired = []
    for (const c of cues) {
      if (c.tick > tick) break
      if ((c.tick > s.tick || s.tick === 0) && (!skip || c.onSkip)) fired.push(c.name)
    }
    return Object.freeze({ state: make(tick, completed ? "Finished" : "Running"), completed, cues: Object.freeze(fired) })
  }
  return Object.freeze<Definition<N, K, C>>({
    name, duration, schema, at, initial: () => start,
    cue: Schema.Literals([...new Set(cues.map(c => c.name))]),
    pause(s) { return active(s) && s.status === "Running" ? make(s.tick, "Paused") : s },
    resume(s) { return active(s) && s.status === "Paused" ? make(s.tick, "Running") : s },
    cancel(s) { return active(s) ? make(s.tick, "Cancelled") : s },
    seek(s, tick) {
      if (!Number.isSafeInteger(tick) || tick < 0 || tick > duration) throw new RangeError("Invalid seek")
      active(s)
      return make(tick, tick === duration ? "Finished" : s.status === "Paused" ? "Paused" : "Running")
    },
    skip: s => advance(s, duration, true),
    advance: (s, ticks = 1) => advance(s, ticks, false),
    sample(s, alpha = 0) {
      if (!(alpha >= 0 && alpha <= 1)) throw new RangeError("Expected interpolation in [0, 1]")
      active(s)
      return at(s.tick + (s.status === "Running" ? alpha : 0))
    }
  })
}
