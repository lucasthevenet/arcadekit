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
import { exact, inTime, Ticks, ticksIn, timeIn } from "./time.js"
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

/** It was `at` ticks from its start at tick `since` of its node, and has gone on from there. Without `since` it stands still. */
type Cursor = typeof Cursor.Type
const Cursor = Schema.Struct({ at: Ticks, since: Schema.NullOr(Ticks), over: Schema.Boolean })

/** Something that runs when the timeline is `at` ticks from its start, counted on through all its rounds. */
interface Due {
  readonly at: number
  readonly effect: Run<unknown>
}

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
  const { tree, apart } = node, clock = timeIn(node), { from = {}, play, autoplay = false, loop = false } = spec
  const { tracks, calls, spans, length, last } = compile(tree, from, play)
  if (loop && !(length > 0 && length < Infinity)) throw new TypeError("A timeline that starts over needs an end, after a while")
  const cell = cellOf<Cursor>(node, { at: 0, since: autoplay ? clock.now : null, over: false }, jsonOf(Cursor))
  const cursor = () => node.cells[cell.at] as Cursor
  const update = (change: (now: Cursor) => Cursor) => cell.update(change)
  /** The tick in which this node has had its turn. What a handler does before that comes ahead of this tick's calls. */
  let turn: Beat | undefined
  /** How far it is with what is due, while that runs. A tick can bring it past several things. */
  let running: { readonly cursor: Cursor; readonly at: number } | undefined

  /** How far it is from its start, or from the start of this round when it starts over. It is at the end before it is at the start. */
  const round = (time: number) => loop && time > length ? exact(time % length) || length : time
  /** How far the calls have run. */
  const reached = (now: Cursor) => {
    const { at, since, over } = now
    if (running?.cursor === now) return round(running.at)
    if (since === null || over || since === clock.now) return round(at)
    return round(exact(at + Math.max(0, clock.done(!tree.beat || turn === tree.beat) - since)))
  }
  /** Where it is for whoever looks. While a page is drawn, the display is on its way from the last tick to this one. */
  const seen = ({ at, since, over }: Cursor) => {
    if (since === null) return round(at)
    const behind = (1 - tree.alpha) * clock.pace
    if (over) return Math.min(length, since === clock.now ? Math.max(0, at - behind) : at)
    const time = Math.max(at, exact(at + clock.now - since) - behind)
    return loop ? time % length : Math.min(length, time)
  }
  const opening = calls.filter(it => it.at === 0)

  /** What stands after one place and up to another, in its order. For equal places that is spans, calls, and the start again. */
  function passed(from: number, to: number): readonly Due[] {
    const found: (Due & { readonly order: number })[] = []
    // The round before is looked at too, because a division can round up to the next one.
    for (let base = loop ? Math.max(0, Math.floor(from / length) - 1) * length : 0; base === 0 || base < to; base += length) {
      for (const { start, end, effect } of spans) {
        const at = Math.min(to, base + end)
        if (at > from && at > base + start) found.push({ at, order: 0, effect: Effect.suspend(() => effect(exact(at - base - start) / (end - start))) })
      }
      for (const { at, effect } of calls) {
        if (at > 0 && base + at > from && base + at <= to) found.push({ at: base + at, order: 1, effect })
      }
      if (!loop) break
      if (base + length > from && base + length <= to) for (const { effect } of opening) found.push({ at: base + length, order: 2, effect })
    }
    return found.length > 1 ? found.sort((a, b) => a.at - b.at || a.order - b.order) : found
  }

  /** Run what the timeline comes to, and what is after that. It stops when one of them sends the timeline elsewhere. */
  const arrive = (due: readonly Due[], after: Run = Effect.void): Run => Effect.gen(function*() {
    const now = cursor()
    let paused: number | undefined
    for (const { at, effect } of due) {
      if (paused !== undefined && at > paused) return
      running = { cursor: now, at }
      yield* Effect.ensuring(within(node, () => inTime(node, apart, effect)), Effect.sync(() => { running = undefined }))
      const next = cursor(), waits = next.since === null && !next.over && next.at === round(at)
      if (node.freed || next !== now && !waits) return
      if (next !== now) paused = at
    }
    if (paused === undefined && !node.freed) yield* after
  })
  const end = (at: number, since: number | null, due: readonly Due[]) =>
    Effect.andThen(cell.set({ at, since, over: true }), arrive(due, finished))
  const begin: Run = Effect.suspend(() => length === 0 ? end(0, null, opening) : arrive(opening))

  node.process(Effect.suspend(() => {
    turn = tree.beat
    recall(node, cell.at)
    const { at, since, over } = cursor()
    const { now, pace } = clock
    if (since === null || over || since === now || pace === 0) return Effect.void
    // One that began between two turns has less behind it than this turn takes.
    const to = exact(at + now - since), from = Math.max(at, exact(to - pace))
    // Somebody sought its end, where the calls stay silent.
    if (!loop && from >= length) return end(length, null, [])
    const due = passed(from, to)
    if (loop || to < length) return arrive(due)
    // What comes before the end can still keep it from getting there.
    return arrive(due.filter(it => it.at < length), end(to, now, due.filter(it => it.at >= length)))
  }), clock)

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
    play: Effect.suspend(() => Effect.andThen(cell.set({ at: 0, since: clock.now, over: false }), begin as Effect.Effect<void>)),
    pause: update(now => now.since === null || now.over ? now : { at: reached(now), since: null, over: false }),
    resume: update(now => now.since !== null || now.over ? now : { ...now, since: clock.now }),
    seek: to => update(now => ({
      at: Math.min(last, Math.max(0, Math.round(Duration.toSeconds(Duration.fromInputUnsafe(to)) / tree.dt))),
      since: now.since === null || now.over ? null : clock.now, over: false
    })),
    skip: Effect.suspend(() => {
      const now = cursor(), from = reached(now)
      if (now.over) return Effect.void
      return end(last, null, calls.filter(it => it.onSkip && it.at > from)) as Effect.Effect<void>
    })
  }
  return { playback, started: autoplay && !tree.restoring ? tree.later(() => begin) : Effect.void }
}
