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
import { partsIn, secondsOf, shownOf, stepOf, timeOf, whole } from "./clock.js"
import { type Beat, type Live, recall, recallClock, type Run, type Tree, within } from "./tree.js"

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
  /** Infinity, when it waits for good. */
  readonly length: number
  /** The last moment at which something ends. That is its length, unless it waits for good. */
  readonly last: number
}
/** Something that runs when the timeline has come to a moment. */
interface Due {
  readonly moment: number
  readonly effect: Run<unknown>
}

/** Lay the steps out in parts of a tick. */
function compile(tree: Tree, from: Readonly<Record<string, number>>, play: Step): Film {
  const tracks = new Map(Object.entries(from).map(([name, initial]) => {
    if (!Number.isFinite(initial)) throw new TypeError(`The track ${JSON.stringify(name)} starts from ${initial}`)
    return [name, { initial, segments: [] as Segment[] }] as const
  }))
  const calls: Film["calls"][number][] = [], spans: Film["spans"][number][] = []
  let last = 0
  const until = (start: number, duration: Duration.Input) => {
    const time = start + partsIn(tree, duration)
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

const natural = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
/** It was `at` from its start when the clock of its node was at `since`, and has gone on from there. Without `since` it stands still. */
type Cursor = typeof Cursor.Type
const Cursor = Schema.Struct({ at: natural, since: Schema.NullOr(natural), over: Schema.Boolean })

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
  const cell = cellOf<Cursor>(node, { at: 0, since: autoplay ? timeOf(node) : null, over: false }, jsonOf(Cursor), {
    of: ({ at, since, over }) => ({ at: at / whole, since: since === null ? null : since / whole, over })
  })
  const cursor = () => node.cells[cell.at] as Cursor
  const update = (change: (now: Cursor) => Cursor) => cell.update(change)
  /** The tick in which this node has had its turn. What a handler does before that comes ahead of this tick's calls. */
  let turn: Beat | undefined
  /** How far the calls that run now are behind the end of this tick. Each of them finds the timeline where it stands itself. */
  let behind = 0

  /** How far it is from its start, or from the start of this round when it starts over. It is at the end before it is at the start. */
  const round = (time: number) => loop && time > length ? (time - 1) % length + 1 : time
  /** How far the calls have run. */
  const reached = ({ at, since, over }: Cursor) => {
    const time = timeOf(node)
    if (since === null || over || since === time) return round(at)
    recallClock(node)
    return round(at + time - since - (!tree.beat ? 0 : turn === tree.beat ? behind : stepOf(node)))
  }
  /** Where it is for whoever looks. */
  const seen = ({ at, since, over }: Cursor) => {
    if (since === null) return round(at)
    recallClock(node)
    const time = Math.max(over ? 0 : at, at + shownOf(node) - since - (tree.beat && turn === tree.beat ? behind : 0))
    return loop ? time % length : Math.min(length, time)
  }
  const callsAt = (at: number) => calls.filter(it => it.at === at).map(it => it.effect)

  /** What stands after one moment and up to another, in order. A fast tick can go through several rounds. */
  const between = (before: number, time: number) => {
    const due: Due[] = []
    for (let from = loop ? before - before % length : 0; from <= time; from += loop ? length : Infinity) {
      for (const { start, end, effect } of spans) if (from + start < time && from + end > before) {
        const moment = Math.min(from + end, time)
        due.push({ moment, effect: Effect.suspend(() => effect((moment - from - start) / (end - start))) })
      }
      for (const { at, effect } of calls) if (from + at > before && from + at <= time) due.push({ moment: from + at, effect })
    }
    return due.sort((a, b) => a.moment - b.moment)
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
  const begin: Run = Effect.suspend(() => length === 0 ? end(0, null, callsAt(0)) : arrive(callsAt(0), false))

  node.processes.push({ run: Effect.suspend(() => {
    turn = tree.beat
    recall(node, cell.at)
    behind = 0
    const now = cursor(), { at, since, over } = now, clock = timeOf(node)
    if (since === null || over || since === clock) return Effect.void
    const time = at + clock - since, before = time - stepOf(node), ends = !loop && time >= length
    // Somebody sought its end, where the calls stay silent.
    if (ends && before >= length) return end(length, null, [])
    const due = between(before, time)
    if (due.length === 0 && !ends) return Effect.void
    return Effect.gen(function*() {
      const moments = new Set(due.map(({ moment }) => moment))
      if (ends) moments.add(length)
      for (const moment of moments) {
        behind = time - moment
        const those = due.filter(it => it.moment === moment).map(({ effect }) => effect)
        yield* ends && moment === length ? end(length, clock - behind, those) : arrive(those, false)
        // What comes later waits when the timeline does, and is dropped when it goes elsewhere.
        if (node.freed || cursor() !== now) break
      }
      behind = 0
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
    at: read(now => secondsOf(tree, seen(now))),
    left: read(now => now.over ? 0 : secondsOf(tree, length - seen(now))),
    duration: secondsOf(tree, length),
    play: Effect.suspend(() => Effect.andThen(cell.set({ at: 0, since: timeOf(node), over: false }), begin as Effect.Effect<void>)),
    pause: update(now => now.since === null || now.over ? now : { at: reached(now), since: null, over: false }),
    resume: update(now => now.since !== null || now.over ? now : { ...now, since: timeOf(node) }),
    seek: to => update(now => ({
      at: Math.min(last, Math.max(0, Math.round(Duration.toSeconds(Duration.fromInputUnsafe(to)) / tree.dt) * whole)),
      since: now.since === null || now.over ? null : timeOf(node), over: false
    })),
    skip: Effect.suspend(() => {
      const now = cursor(), from = reached(now)
      if (now.over) return Effect.void
      return end(last, null, calls.filter(it => it.onSkip && it.at > from).map(it => it.effect)) as Effect.Effect<void>
    })
  }
  return { playback, started: autoplay && !tree.restoring ? tree.later(() => begin) : Effect.void }
}
