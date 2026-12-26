import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import { freeze } from "../internal/data.js"
import { adopt } from "../internal/node/tree.js"
import type { ValueCodec } from "../internal/protocol.js"
import * as Node from "../Node.js"

export type Region = readonly [x: number, y: number, width: number, height: number]
function count(n: number, min = 0) {
  if (!Number.isSafeInteger(n) || n < min) throw new RangeError("Invalid animation index or duration")
  return n
}
function id(s: string) {
  if (typeof s !== "string" || !s.trim()) throw new TypeError("Expected a nonempty animation ID")
  return s
}

/** Row-major atlas. Dimensions are the size of one cell in pixels. */
export function sheet(options: {
  readonly width: number; readonly height: number; readonly columns: number; readonly rows: number
  readonly margin?: number; readonly spacing?: number
}) {
  const { width, height, columns, rows, margin = 0, spacing = 0 } = options
  for (const n of [width, height, columns, rows]) count(n, 1)
  count(spacing)
  count(margin)
  const size = count(columns * rows)
  const extent = (n: number, length: number) => count(2 * margin + n * length + (n - 1) * spacing)
  function frame(index: number): Region {
    if (count(index) >= size) throw new RangeError("Sprite frame outside sheet")
    return Object.freeze([margin + index % columns * (width + spacing),
      margin + Math.floor(index / columns) * (height + spacing), width, height] as const)
  }
  return Object.freeze({ size, width: extent(columns, width), height: extent(rows, height), frame })
}

export type Target<K extends string> = K | { readonly to: K; readonly blend?: number }
export interface Clip<K extends string> {
  readonly frames: readonly (number | { readonly frame: number; readonly ticks: number })[]
  /** Default ticks per frame. */
  readonly ticks?: number
  readonly loop?: boolean
  readonly next?: Target<K>
  readonly on?: Readonly<Record<string, Target<K>>>
  readonly markers?: readonly { readonly tick: number; readonly name: string }[]
}
type Clips = Readonly<Record<string, Clip<string>>>
type Keys<C> = keyof C & string
type Event<C> = { [K in keyof C]: C[K] extends { on: infer T } ? Keys<T> : never }[keyof C] & string
type Marker<C> = { [K in keyof C]: C[K] extends { markers: readonly { name: infer T }[] } ? T : never }[keyof C] & string
export interface Layer<K extends string> {
  readonly clip: K
  readonly frame: number
  readonly weight: number
}
export interface State<N extends string, K extends string> {
  readonly animation: N
  readonly clip: K
  readonly tick: number
  readonly cycle: number
  readonly blend: {
    readonly from: readonly Layer<K>[]
    readonly ticks: number
    readonly elapsed: number
  } | null
}
export interface PlayOptions {
  /** Ticks to fade from what is shown. It is 0 unless this says otherwise. */
  readonly blend?: number
  /** Start over when this clip already plays. */
  readonly restart?: boolean
}
export interface Definition<N extends string, C extends Clips> {
  readonly name: N
  readonly clip: Schema.Literals<readonly Keys<C>[]>
  readonly marker: Schema.Literals<readonly Marker<C>[]>
  readonly event: Schema.Literals<readonly Event<C>[]>
  readonly schema: ValueCodec<State<N, Keys<C>>>
  readonly duration: (clip: Keys<C>) => number
  readonly initial: () => State<N, Keys<C>>
  readonly play: (s: State<N, Keys<C>>, clip: Keys<C>, options?: PlayOptions) => State<N, Keys<C>>
  readonly send: (s: State<N, Keys<C>>, event: Event<C>) => State<N, Keys<C>>
  readonly step: (s: State<N, Keys<C>>) => {
    readonly state: State<N, Keys<C>>
    readonly markers: readonly Marker<C>[]
    readonly completed: Keys<C> | null
  }
  readonly sample: (s: State<N, Keys<C>>, alpha?: number) => readonly Layer<Keys<C>>[]
  readonly finished: (s: State<N, Keys<C>>) => boolean
}

const natural = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const positive = Schema.Int.check(Schema.isGreaterThan(0))
const empty = Object.freeze([])

/**
 * Describe the clips of a character, and how one leads to another. It is data, and `add` gives a node that plays it.
 *
 * The functions of a definition do the same for a state you keep yourself, such as that of an ECS entity or a preview.
 * Advance it once per tick with `step`. Sampling is independent of marker delivery.
 */
export function define<const N extends string, const C extends Clips>(spec: {
  readonly name: N
  readonly initial: NoInfer<Keys<C>>
  readonly sheet?: ReturnType<typeof sheet>
  readonly clips: C & { readonly [K in keyof C]: Clip<NoInfer<Keys<C>>> }
}): Definition<N, C> {
  type K = Keys<C>
  type Current = State<N, K>
  type Edge = { readonly to: K; readonly blend: number }
  const name = id(spec.name) as N
  const ids = Object.keys(spec.clips) as K[]
  const initial = spec.initial
  const events = new Set<Event<C>>(), markers = new Set<Marker<C>>()
  const rules = new Map<K, {
    frames: { frame: number; end: number; pose: readonly Layer<K>[] }[]
    duration: number
    loop: boolean
    next: Edge | null
    on: Map<string, Edge>
    marks: Map<number, Marker<C>[]>
  }>()
  function edge(target: Target<string>): Edge {
    const to = (typeof target === "string" ? target : target.to) as K
    if (!ids.includes(to)) throw new TypeError("Unknown animation clip " + to)
    return { to, blend: typeof target === "string" ? 0 : count(target.blend ?? 0) }
  }
  for (const key of ids) {
    id(key)
    const c = spec.clips[key]!
    const ticks = count(c.ticks ?? 1, 1)
    if (!c.frames.length || (c.loop && c.next !== undefined)) throw new TypeError("Invalid clip " + key)
    let duration = 0
    const frames = c.frames.map(f => {
      const frame = count(typeof f === "number" ? f : f.frame)
      spec.sheet?.frame(frame)
      duration = count(duration + (typeof f === "number" ? ticks : count(f.ticks, 1)))
      return { frame, end: duration, pose: freeze([{ clip: key, frame, weight: 1 }]) }
    })
    const on = new Map<string, Edge>()
    for (const [event, target] of Object.entries(c.on ?? {})) {
      events.add(id(event) as unknown as Event<C>)
      on.set(event, edge(target))
    }
    const marks = new Map<number, Marker<C>[]>()
    for (const m of c.markers ?? []) {
      if (count(m.tick, 1) > duration) throw new RangeError("Marker after clip end")
      const label = id(m.name) as Marker<C>
      markers.add(label)
      const list = marks.get(m.tick) ?? []
      list.push(label)
      marks.set(m.tick, list)
    }
    for (const list of marks.values()) Object.freeze(list)
    const next = c.next === undefined ? null : edge(c.next)
    rules.set(key, { duration, frames, loop: c.loop ?? !next, next, on, marks })
  }
  function get(k: K) {
    const rule = rules.get(k)
    if (!rule) throw new TypeError("Unknown animation clip " + k)
    return rule
  }
  get(initial)
  const clip = Schema.Literals(Object.freeze(ids))
  const layer = Schema.Struct({ clip, frame: natural, weight: Schema.Finite.check(Schema.isGreaterThan(0)) })
  const schema = Schema.Struct({
    animation: Schema.Literal(name), clip, tick: natural, cycle: natural,
    blend: Schema.NullOr(Schema.Struct({ from: Schema.Array(layer), ticks: positive, elapsed: natural }))
  }).check(Schema.makeFilter(s => {
    const rule = get(s.clip)
    if (s.tick > rule.duration || (!rule.loop && s.cycle) || (s.tick === rule.duration && (rule.loop || rule.next))) return false
    if (!s.blend) return true
    if (s.blend.elapsed >= s.blend.ticks) return false
    let total = 0
    const seen = new Set<string>()
    for (const l of s.blend.from) {
      const key = l.clip + "/" + l.frame
      if (seen.has(key) || !get(l.clip).frames.some(f => f.frame === l.frame)) return false
      seen.add(key)
      total += l.weight
    }
    return Math.abs(total - 1) < 1e-8
  }))
  const read = Schema.decodeUnknownSync(schema, { onExcessProperty: "error" })
  const known = new WeakSet<Current>()
  function remember(s: Current) { known.add(freeze(s)); return s }
  function validate(s: Current) {
    if (!known.has(s)) { read(s); remember(s) }
    return get(s.clip)
  }
  function sample(s: Current, alpha = 0): readonly Layer<K>[] {
    const rule = validate(s)
    if (!(alpha >= 0 && alpha <= 1)) throw new RangeError("Expected interpolation in [0, 1]")
    let lo = 0, hi = rule.frames.length - 1
    while (lo < hi) {
      const mid = lo + Math.floor((hi - lo) / 2)
      if (rule.frames[mid]!.end <= s.tick) lo = mid + 1
      else hi = mid
    }
    const { frame, pose } = rule.frames[lo]!
    if (!s.blend) return pose
    const t = (s.blend.elapsed + alpha) / s.blend.ticks
    // Capture the visible combination on interruption. Merge repeated poses to bound the layer count.
    const layers: Layer<K>[] = []
    let weight = t
    for (const l of s.blend.from) {
      const part = l.weight * (1 - t)
      if (l.clip === s.clip && l.frame === frame) weight += part
      else if (part > 0) layers.push({ ...l, weight: part })
    }
    if (weight > 0) layers.push({ clip: s.clip, frame, weight })
    return freeze(layers)
  }
  function enter(s: Current, { to, blend }: Edge) {
    return remember({ animation: name, clip: to, tick: 0, cycle: 0,
      blend: blend ? { from: sample(s), ticks: blend, elapsed: 0 } : null })
  }
  const start = remember({ animation: name, clip: initial, tick: 0, cycle: 0, blend: null })
  return Object.freeze<Definition<N, C>>({
    name, clip, schema, event: Schema.Literals([...events]), marker: Schema.Literals([...markers]),
    duration: k => get(k).duration, initial: () => start, sample,
    finished: s => validate(s).duration === s.tick,
    play(s, to, options = {}) {
      validate(s)
      get(to)
      const blend = count(options.blend ?? 0)
      return s.clip === to && !options.restart ? s : enter(s, { to, blend })
    },
    send(s, event) {
      const target = validate(s).on.get(event)
      if (!events.has(event)) throw new TypeError("Unknown animation event")
      return target ? enter(s, target) : s
    },
    step(s) {
      const rule = validate(s)
      const tick = Math.min(rule.duration, s.tick + 1)
      const advanced = tick !== s.tick
      const completed = advanced && tick === rule.duration ? s.clip : null
      const b = s.blend
      const blend = b && b.elapsed + 1 < b.ticks ? { ...b, elapsed: b.elapsed + 1 } : null
      const markers = advanced ? rule.marks.get(tick) ?? empty : empty
      let state = s
      if (completed && rule.loop) state = remember({ ...s, tick: 0, cycle: count(s.cycle + 1), blend })
      else if (completed && rule.next) state = enter(remember({ ...s, tick: tick - 1, blend }), rule.next)
      else if (advanced || b) state = remember({ ...s, tick, blend })
      return Object.freeze({ state, markers, completed })
    }
  })
}

/** What a node that plays an animation offers. */
export interface Playback<N extends string, C extends Clips> {
  /** What it plays now. Give it to `sample` of the definition to know what to draw. */
  readonly state: Effect.Effect<State<N, Keys<C>>>
  readonly clip: Effect.Effect<Keys<C>>
  /** It passed a marker. */
  readonly marked: Node.Heard<Marker<C>>
  /**
   * A clip that does not loop came to its end. By then the one after it plays, or the last frame is held. A clip that is
   * left early does not say this.
   */
  readonly finished: Node.Heard<Keys<C>>
  /** Go to a clip from whatever plays. It does nothing when that clip plays already, unless `restart` says so. */
  readonly play: (clip: Keys<C>, options?: PlayOptions) => Effect.Effect<void>
  /** Follow the transition the clip has for this. A clip without one goes on. */
  readonly send: (event: Event<C>) => Effect.Effect<void>
}

/**
 * Add a child that plays an animation, one step on each tick. Like all nodes it is saved and rolled back with the game.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node } from "arcadekit"
 * import { Animation } from "arcadekit/animation"
 *
 * const Fox = Animation.define({
 *   name: "Fox", initial: "Sit",
 *   clips: {
 *     Sit: { frames: [0, 1], ticks: 20 },
 *     Pounce: { frames: [2, 3, 4], ticks: 4, next: "Sit", markers: [{ tick: 8, name: "Land" }] }
 *   }
 * })
 *
 * export class Hunter extends Node.Service<Hunter>()("Hunter", {
 *   make: Effect.gen(function*() {
 *     const caught = yield* Node.state(0)
 *     const body = yield* Animation.add("Body", Fox)
 *     yield* Node.connect(body.marked, () => caught.update(n => n + 1))
 *     yield* Node.every("2 seconds", body.play("Pounce"))
 *     return { body, caught: caught.get }
 *   })
 * }) {}
 * ```
 *
 * @category Nodes
 * @since 1.0.0-alpha.3
 */
export const add = <N extends string, C extends Clips>(
  name: string, definition: Definition<N, C>
): Effect.Effect<Playback<N, C>, never, Node.Current | Node.Making> =>
  adopt<Playback<N, C>>({ key: `Animation/${definition.name}`, make: () => playing(definition) }, name, {})

const playing = <N extends string, C extends Clips>(definition: Definition<N, C>) => Effect.gen(function*() {
  const now = yield* Node.state(definition.initial(), { schema: definition.schema })
  const marked = yield* Node.signal<Marker<C>>(), finished = yield* Node.signal<Keys<C>>()
  yield* Node.process(Effect.gen(function*() {
    const before = yield* now.get, { state, markers, completed } = definition.step(before)
    yield* now.set(state)
    for (const marker of markers) yield* marked.emit(marker)
    if (completed !== null && state.cycle === before.cycle) yield* finished.emit(completed)
  }))
  return {
    state: now.get, clip: Effect.map(now.get, ({ clip }) => clip), marked, finished,
    play: (clip, options) => now.update(state => definition.play(state, clip, options)),
    send: event => now.update(state => definition.send(state, event))
  } satisfies Playback<N, C>
})
