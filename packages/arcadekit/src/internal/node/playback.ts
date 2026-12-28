/**
 * Plays a timeline in a node. Its state is where the timeline was at one tick and whether it has gone on since, so nothing
 * is written while it plays, and a value is worked out when somebody asks.
 */
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as Scalar from "../../math/Scalar.js"
import { jsonOf } from "../json.js"
import { cellOf } from "./cell.js"
import { Ticks, ticksIn } from "./time.js"
import { type Beat, type Live, recall, type Run, type Tree, within } from "./tree.js"

/** One part of a timeline, as it was written. */
export type Step =
  | { readonly _tag: "Wait"; readonly duration: Duration.Input }
  | { readonly _tag: "To"; readonly track: string; readonly value: number; readonly duration: Duration.Input; readonly ease: (t: number) => number }
  | { readonly _tag: "Call"; readonly effect: Run<unknown>; readonly onSkip: boolean }
  | { readonly _tag: "During"; readonly duration: Duration.Input; readonly effect: (progress: number) => Run<unknown> }
  | { readonly _tag: "Sequence" | "Parallel"; readonly steps: readonly Step[] }

interface Segment {
  readonly start: number
  readonly end: number
  readonly value: number
  readonly ease: (t: number) => number
}
interface Track {
  readonly initial: number
  readonly segments: Segment[]
}
interface Film {
  readonly tracks: ReadonlyMap<string, Track>
  readonly calls: readonly { readonly at: number; readonly effect: Run<unknown>; readonly onSkip: boolean }[]
  readonly spans: readonly { readonly start: number; readonly end: number; readonly effect: (progress: number) => Run<unknown> }[]
  /** In ticks. Infinity, when it waits for good. */
  readonly length: number
  /** The last tick at which something ends. That is its length, unless it waits for good. */
  readonly last: number
}

/** Lay the parts out in ticks. */
function compile(tree: Tree, from: Readonly<Record<string, number>>, play: Step): Film {
  const tracks = new Map(Object.entries(from).map(([name, initial]) => {
    if (!Number.isFinite(initial)) throw new TypeError(`The track ${JSON.stringify(name)} starts from ${initial}`)
    return [name, { initial, segments: [] as Segment[] }] as const
  }))
  const calls: Film["calls"][number][] = [], spans: Film["spans"][number][] = []
  let last = 0
  const until = (start: number, duration: Duration.Input) => {
    const time = start + ticksIn(tree, duration)
    if (time > last) last = time
    return time
  }
  const lay = (step: Step, start: number): number => {
    if (start === Infinity) throw new TypeError("A timeline waits for good, so nothing can come after that")
    switch (step._tag) {
      case "Wait": return Duration.toMillis(Duration.fromInputUnsafe(step.duration)) === Infinity ? Infinity : until(start, step.duration)
      case "To": {
        const track = tracks.get(step.track)
        if (!track) throw new TypeError(`The timeline moves ${JSON.stringify(step.track)}, which has no value in \`from\``)
        const end = until(start, step.duration)
        track.segments.push({ start, end, value: step.value, ease: step.ease })
        return end
      }
      case "Call":
        calls.push({ at: start, effect: step.effect, onSkip: step.onSkip })
        return start
      case "During": {
        const end = until(start, step.duration)
        spans.push({ start, end, effect: step.effect })
        return end
      }
      case "Sequence": return step.steps.reduce((time, one) => lay(one, time), start)
      case "Parallel": return step.steps.reduce((time, one) => Math.max(time, lay(one, start)), start)
      default: throw new TypeError(`Unknown part of a timeline: ${String((step satisfies never as Step)._tag)}`)
    }
  }
  const length = lay(play, 0)
  for (const [name, { segments }] of tracks) {
    segments.sort((a, b) => a.start - b.start)
    if (segments.some(({ start }, i) => i > 0 && segments[i - 1]!.end > start)) {
      throw new TypeError(`Two parts of the timeline move ${JSON.stringify(name)} at once`)
    }
  }
  return { tracks, calls: calls.sort((a, b) => a.at - b.at), spans, length, last }
}

/**
 * It was `at` ticks from its start when the time of its node was `since`, and has gone on from there. Without `since` it
 * stands still. One that is over can be a little past its end, because a tick need not stop there.
 */
type Cursor = typeof Cursor.Type
const Cursor = Schema.Struct({ at: Ticks, since: Schema.NullOr(Ticks), over: Schema.Boolean })

export interface Playback {
  readonly values: Readonly<Record<string, Effect.Effect<number>>>
  readonly playing: Effect.Effect<boolean>
  readonly at: Effect.Effect<number>
  readonly left: Effect.Effect<number>
  readonly duration: number
  readonly play: Effect.Effect<void>
  readonly pause: Effect.Effect<void>
  readonly resume: Effect.Effect<void>
  readonly seek: (to: Duration.Input) => Effect.Effect<void>
  readonly skip: Effect.Effect<void>
}

export interface Spec {
  readonly from?: Readonly<Record<string, number>>
  readonly play: Step
  readonly autoplay?: boolean
  readonly loop?: boolean
}

/** Let the node that is being made play a timeline. `finished` runs each time it comes to its end. */
export function playbackOf(node: Live, spec: Spec, finished: Run): { readonly playback: Playback; readonly started: Run } {
  const { tree } = node, { from = {}, play, autoplay = false, loop = false } = spec
  const { tracks, calls, spans, length, last } = compile(tree, from, play)
  if (loop && !(length > 0 && length < Infinity)) throw new TypeError("A timeline that starts over needs an end, after a while")
  const cell = cellOf<Cursor>(node, { at: 0, since: autoplay ? node.time.now : null, over: false }, jsonOf(Cursor))
  const cursor = () => node.cells[cell.at] as Cursor
  const update = (change: (now: Cursor) => Cursor) => cell.update(change)
  /** The turn that this node has in a tick, and how much of that tick it has still to play. */
  let turn: { readonly beat: Beat; left: number } | undefined
  /** How much of this tick is still to come. `before` is what counts as that until the node has its turn. */
  const ahead = (before: number) => !tree.beat ? 0 : turn?.beat === tree.beat ? turn.left : before

  /** How far it is from its start, or from the start of this round when it starts over. It is at the end before it is at the start. */
  const round = (time: number) => loop && time > length ? time % length || length : time
  /** How far the calls have run. What a handler does before the turn of this node comes ahead of this tick's calls. */
  const reached = ({ at, since, over }: Cursor) => {
    if (since === null || over || since === node.time.now) return round(at)
    return round(at + node.time.now - since - ahead(node.time.step))
  }
  /** Where it is for whoever looks. While a page is drawn, the display is on its way from the last tick to this one. */
  const seen = ({ at, since, over }: Cursor) => {
    if (since === null) return round(at)
    const { now, step } = node.time, behind = (1 - tree.alpha) * step
    if (over) return Math.min(length, since === now ? Math.max(0, at - behind) : at)
    const time = Math.max(at, at + now - since - behind - ahead(0))
    return loop ? time % length : Math.min(length, time)
  }
  /** What stands after one time and up to another, in the order in which it ends. A stretch runs once, as far as it has come. */
  const between = (from: number, to: number): readonly Run<unknown>[] => [
    ...spans.filter(({ start, end }) => to > start && from < end).map(({ start, end, effect }) => {
      const at = Math.min(end, to)
      return { at, effect: Effect.suspend(() => effect((at - start) / (end - start))) }
    }),
    ...calls.filter(({ at }) => at > from && at <= to)
  ].sort((a, b) => a.at - b.at).map(it => it.effect)

  /** Run what stands where the timeline is now. It stops when one of them sends the timeline elsewhere. */
  const arrive = (due: readonly Run<unknown>[], ends: boolean): Run => Effect.gen(function*() {
    const now = cursor(), at = reached(now)
    for (const effect of due) {
      yield* within(node, () => effect)
      const next = cursor(), waits = next.since === null && !next.over && next.at === at
      if (node.freed || next !== now && !waits) return
    }
    if (ends && !node.freed) yield* finished
  })
  const end = (at: number, since: number | null, due: readonly Run<unknown>[]) =>
    Effect.andThen(cell.set({ at, since, over: true }), arrive(due, true))
  const begin: Run = Effect.suspend(() => {
    const first = calls.filter(it => it.at === 0).map(it => it.effect)
    return length === 0 ? end(0, null, first) : arrive(first, false)
  })

  /** Whether it plays in this tick. What starts or is sent elsewhere goes on with the next one. */
  const plays = ({ since, over }: Cursor) => since !== null && !over && since !== node.time.now
  /** Play a tick, or the part of one that is left. What takes longer is several of them, so a call can stop it on its way. */
  const piece = (turn: { left: number }): Run => {
    const { at, since } = cursor(), { now } = node.time, by = Math.min(1, turn.left), whole = at + now - since!
    turn.left -= by
    const to = whole - turn.left, from = to - by
    if (!loop) {
      // Somebody sought its end, where the calls stay silent.
      if (from >= length) return end(length, null, [])
      return to >= length ? end(whole, now, between(from, to)) : arrive(between(from, to), false)
    }
    // It is at the end of a round before it is at the start of the next one.
    const due: Run<unknown>[] = []
    for (let start = Math.floor(from / length) * length; start <= to; start += length) due.push(...between(from - start, to - start))
    return arrive(due, false)
  }
  node.processes.push({ run: Effect.suspend(() => {
    const own = turn = { beat: tree.beat!, left: node.time.step }
    recall(node, cell.at)
    return Effect.whileLoop({
      while: () => own.left > 0 && !node.freed && plays(cursor()), body: () => piece(own), step: () => {}
    })
  }) })

  const sample = ({ initial, segments }: Track, time: number) => {
    const at = segments.findIndex(it => it.end > time), next = segments[at]
    const value = (at < 0 ? segments.at(-1) : segments[at - 1])?.value ?? initial
    return !next || time <= next.start ? value
      : Scalar.lerp(value, next.value, next.ease((time - next.start) / (next.end - next.start)))
  }
  const read = <A>(what: (now: Cursor) => A) => Effect.map(cell.get, what)
  const playback: Playback = {
    values: Object.freeze(Object.fromEntries([...tracks].map(([name, track]) => [name, read(now => sample(track, seen(now)))]))),
    playing: read(({ since, over }) => since !== null && !over),
    at: read(now => seen(now) * tree.dt),
    left: read(now => now.over ? 0 : (length - seen(now)) * tree.dt),
    duration: length * tree.dt,
    play: Effect.suspend(() => Effect.andThen(cell.set({ at: 0, since: node.time.now, over: false }), begin as Effect.Effect<void>)),
    pause: update(now => now.since === null || now.over ? now : { at: reached(now), since: null, over: false }),
    resume: update(now => now.since !== null || now.over ? now : { ...now, since: node.time.now }),
    seek: to => update(now => ({
      at: Math.min(last, Math.max(0, Math.round(Duration.toSeconds(Duration.fromInputUnsafe(to)) / tree.dt))),
      since: now.since === null || now.over ? null : node.time.now, over: false
    })),
    skip: Effect.suspend(() => {
      const now = cursor(), from = reached(now)
      if (now.over) return Effect.void
      return end(last, null, calls.filter(it => it.onSkip && it.at > from).map(it => it.effect)) as Effect.Effect<void>
    })
  }
  return { playback, started: autoplay && !tree.restoring ? tree.later(() => begin) : Effect.void }
}
