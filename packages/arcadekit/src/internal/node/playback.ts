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
import { type Beat, type Live, paceOf, recall, type Run, type Tree, within } from "./tree.js"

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

/** It was `at` ticks from its start at time `since` of its node, and has gone on from there. Without `since` it stands still. */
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
  const clock = () => paceOf(node).now(), step = () => paceOf(node).step()
  const cell = cellOf<Cursor>(node, { at: 0, since: autoplay ? clock() : null, over: false }, jsonOf(Cursor))
  const cursor = () => node.cells[cell.at] as Cursor
  const update = (change: (now: Cursor) => Cursor) => cell.update(change)
  /** The tick in which this node has had its turn. What a handler does before that comes ahead of this tick's calls. */
  let turn: Beat | undefined

  /** How far it is from its start, or from the start of this round when it starts over. It is at the end before it is at the start. */
  const round = (time: number) => loop && time > length ? time - length * (Math.ceil(time / length) - 1) : time
  /** How far the calls have run. */
  const reached = ({ at, since, over }: Cursor) => {
    if (since === null || over || since === clock()) return round(at)
    return round(at + clock() - since - (tree.beat && turn !== tree.beat ? step() : 0))
  }
  /** Where it is for whoever looks. While a page is drawn, the display is on its way from the last tick to this one. */
  const seen = ({ at, since, over }: Cursor) => {
    if (since === null) return round(at)
    const time = at + clock() - since - (1 - tree.alpha) * step()
    if (over) return Math.max(0, Math.min(at, time))
    return loop ? Math.max(at, time) % length : Math.min(length, Math.max(at, time))
  }
  const opening = calls.filter(it => it.at === 0).map(it => it.effect)
  /**
   * What stands after one time and up to another, in its order. That can be several things in one tick when time goes fast,
   * and more than one round. A part that takes time runs once, for as far as it has come.
   */
  const passed = (before: number, time: number) => {
    const due: { readonly at: number; readonly effect: Run<unknown> }[] = []
    for (let first = loop ? Math.floor(before / length) * length : 0; first <= time; first += length) {
      for (const { start, end, effect } of spans) if (time > first + start && before < first + end) {
        const progress = Math.min(1, (time - first - start) / (end - start))
        due.push({ at: Math.min(time, first + end), effect: Effect.suspend(() => effect(progress)) })
      }
      for (const { at, effect } of calls) if (first + at > before && first + at <= time) due.push({ at: first + at, effect })
      if (!loop) break
    }
    return due.sort((a, b) => a.at - b.at).map(it => it.effect)
  }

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
  const begin: Run = Effect.suspend(() => length === 0 ? end(0, null, opening) : arrive(opening, false))

  node.processes.push({ run: Effect.suspend(() => {
    turn = tree.beat
    recall(node, cell.at)
    const { at, since, over } = cursor(), now = clock()
    if (since === null || over || since === now) return Effect.void
    const time = at + now - since, before = time - step()
    // Somebody sought its end, where the calls stay silent.
    if (!loop && before >= length) return end(length, null, [])
    // It ended at that very moment, which can be between two ticks.
    return !loop && time >= length ? end(length, now - (time - length), passed(before, time)) : arrive(passed(before, time), false)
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
    play: Effect.suspend(() => Effect.andThen(cell.set({ at: 0, since: clock(), over: false }), begin as Effect.Effect<void>)),
    pause: update(now => now.since === null || now.over ? now : { at: reached(now), since: null, over: false }),
    resume: update(now => now.since !== null || now.over ? now : { ...now, since: clock() }),
    seek: to => update(now => ({
      at: Math.min(last, Math.max(0, Math.round(Duration.toSeconds(Duration.fromInputUnsafe(to)) / tree.dt))),
      since: now.since === null || now.over ? null : clock(), over: false
    })),
    skip: Effect.suspend(() => {
      const now = cursor(), from = reached(now)
      if (now.over) return Effect.void
      return end(last, null, calls.filter(it => it.onSkip && it.at > from).map(it => it.effect)) as Effect.Effect<void>
    })
  }
  return { playback, started: autoplay && !tree.restoring ? tree.later(() => begin) : Effect.void }
}
