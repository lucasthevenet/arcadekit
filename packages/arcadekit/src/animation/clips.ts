/** What an animation is as data: sheets, clips, and how the state of what plays them goes on from tick to tick. */
import * as Schema from "effect/Schema"
import { freeze } from "../internal/data.js"
import { exact, Ticks } from "../internal/node/time.js"
import type { ValueCodec } from "../internal/protocol.js"

export type Region = readonly [x: number, y: number, width: number, height: number]

function count(n: number, min = 0) {
  if (!Number.isSafeInteger(n) || n < min) throw new RangeError("Invalid animation index or duration")
  return n
}

/** The cells of one picture, counted from 0, row by row. */
export interface Sheet {
  /** How many cells there are. */
  readonly size: number
  /** The size of the whole picture in pixels. */
  readonly width: number
  readonly height: number
  readonly frame: (index: number) => Region
}

/** Row-major atlas. Dimensions are the size of one cell in pixels. */
export function sheet(options: {
  readonly width: number; readonly height: number; readonly columns: number; readonly rows: number
  readonly margin?: number; readonly spacing?: number
}): Sheet {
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

// ---------------------------------------------------------------------------------------------------------------------
// Clips
// ---------------------------------------------------------------------------------------------------------------------

/** What every clip says, whatever it shows. All times are in ticks. */
export interface Timing<K extends string> {
  /** Start over at the end. It does unless this is false or there is a `next`. Then it holds its last pose. */
  readonly loop?: boolean
  /** The clip that plays after this one. */
  readonly next?: K
  /** How long it takes to fade in over what played before. It is there at once unless this says otherwise. */
  readonly blend?: number
  /** Moments that a node can listen to, after the start and up to the end. One name can stand for several. */
  readonly markers?: Readonly<Record<string, number | readonly number[]>>
}
/** A clip that shows cells of a sheet. */
export interface SpriteClip<K extends string> extends Timing<K> {
  readonly frames: readonly (number | { readonly frame: number; readonly ticks: number })[]
  /** How long a frame is seen that does not say so itself. */
  readonly ticks?: number
}
/** A clip of a glTF model. */
export interface ModelClip<K extends string> extends Timing<K> {
  /** How long it is. This need not be a whole number. */
  readonly ticks: number
}

/** One clip in a pose. A `Draw3D.Model` takes these as its `clips`. */
export interface Layer<out K extends string = string> {
  readonly name: K
  /** Seconds since it began. A clip that starts over goes on counting. */
  readonly time: number
  readonly weight: number
  readonly loop: boolean
}
/** One clip in the pose of a sprite. */
export interface SpriteLayer<out K extends string = string> extends Layer<K> {
  /** The cell of the sheet that it shows. */
  readonly frame: number
  readonly region: Region
}
/** The clips that are seen now, the newest first. Their weights add up to 1. */
export type Pose<L extends Layer = Layer> = readonly L[]

/** One clip as it plays. */
export interface Track<K extends string> {
  readonly clip: K
  /** Ticks since it began. A clip that starts over goes on counting. */
  readonly time: number
  /** How many ticks it fades in for, and how many of them are over. Both are 0 once it is all there. */
  readonly blend: number
  readonly faded: number
}
/** What plays, as plain data: the newest clip, and those under it for as long as it fades in. */
export type State<K extends string> = readonly [Track<K>, ...Track<K>[]]

export interface PlayOptions {
  /** Ticks to fade in for, in place of what the clip says. */
  readonly blend?: number
  /** Begin again when it plays already. */
  readonly restart?: boolean
}

/**
 * Clips, and how they are played. `Animation.add` does that in a node. The functions are for many equal things that are
 * no node each, such as the entities of an ECS world.
 */
export interface Definition<K extends string, M extends string, L extends Layer<K>> {
  readonly clip: Schema.Literals<readonly K[]>
  readonly marker: Schema.Literals<readonly M[]>
  readonly schema: ValueCodec<State<K>>
  readonly initial: State<K>
  /** How many ticks a clip takes. */
  readonly duration: (clip: K) => number
  /** Whether another clip plays after it. */
  readonly follows: (clip: K) => boolean
  readonly play: (state: State<K>, clip: K, options?: PlayOptions) => State<K>
  /**
   * Go on by one tick, or by a part of one, or by several. `speed` says how fast that is for each clip, and does not
   * change how long it fades in.
   */
  readonly step: (state: State<K>, speed?: (clip: K) => number, ticks?: number) => {
    readonly state: State<K>
    /** The markers it passed, in their order. */
    readonly markers: readonly M[]
    /** The clip that came to its end. One that starts over never does. */
    readonly ended: K | null
  }
  /**
   * How much of its time the newest clip has left until it ends, or until its next marker if that `marks`. Nothing when
   * neither comes any more.
   */
  readonly ahead: (state: State<K>, marks?: boolean) => number | undefined
  /** What is seen. `dt` is how many seconds a tick stands for. */
  readonly pose: (state: State<K>, dt?: number) => Pose<L>
}

type Clips<C extends Timing<string>> = Readonly<Record<string, C>>
type Keys<C> = keyof C & string
type Marks<C> = { [K in keyof C]: C[K] extends { readonly markers: infer M } ? keyof M & string : never }[keyof C]

function define<K extends string, M extends string, L extends Layer<K>>(
  first: K, clips: Readonly<Record<K, Timing<K>>>, length: (clip: K) => number, show: (layer: Layer<K>, ticks: number) => L
): Definition<K, M, L> {
  const names = Object.keys(clips) as K[]
  if (names.some(name => !name.trim())) throw new TypeError("A clip needs a name")
  const rules = new Map(names.map(name => {
    const { loop, next, blend = 0, markers = {} } = clips[name], ticks = length(name)
    if (loop && next !== undefined) throw new TypeError(`${name} starts over, so nothing plays after it`)
    if (next !== undefined && !names.includes(next)) throw new TypeError(`Unknown clip ${next} after ${name}`)
    const marks = Object.entries(markers).flatMap(([mark, at]) => {
      if (!mark.trim()) throw new TypeError(`A marker of ${name} needs a name`)
      return (typeof at === "number" ? [at] : at).map(at => {
        if (!(at > 0 && at <= ticks)) throw new RangeError(`${mark} is not between the start and the end of ${name}`)
        return { mark: mark as M, at }
      })
    }).sort((a, b) => a.at - b.at)
    return [name, { ticks, loop: loop ?? next === undefined, next, blend: count(blend), marks }] as const
  }))
  function rule(clip: K) {
    const found = rules.get(clip)
    if (!found) throw new TypeError(`Unknown clip ${clip}`)
    return found
  }
  rule(first)

  const natural = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
  const track = Schema.Struct({
    clip: Schema.Literals(names), time: Ticks, blend: natural, faded: Ticks
  }).check(Schema.makeFilter(({ clip, time }) => {
    const { loop, ticks } = rule(clip)
    return loop || time <= ticks
  }))
  // What came before the newest clip is under it until that one is all there, so only the last one is. The newest is never
  // at an end that another clip follows, because that one is the newest by then.
  const schema = Schema.NonEmptyArray(track).check(Schema.makeFilter(tracks => {
    const [{ clip, time }] = tracks, { loop, next, ticks } = rule(clip)
    return (loop || next === undefined || time < ticks) && tracks.every(({ blend, faded }, i) =>
      i === tracks.length - 1 ? blend === 0 && faded === 0 : faded < blend)
  }))

  const enter = (state: readonly Track<K>[], clip: K, blend: number): State<K> =>
    freeze([{ clip, time: 0, blend, faded: 0 }, ...blend > 0 ? state : []])
  function onwards({ clip, time, blend, faded }: Track<K>, speed: number, by: number): Track<K> {
    if (!(speed >= 0 && speed < Infinity)) throw new RangeError(`Invalid speed ${speed} of ${clip}`)
    const { loop, ticks } = rule(clip), shown = exact(faded + by), fading = shown < blend, to = exact(time + speed * by)
    return {
      clip, time: loop ? to : Math.min(ticks, to), blend: fading ? blend : 0, faded: fading ? shown : 0
    }
  }
  /** The markers after one time and up to another, which may be several turns of a loop apart. */
  function passed(clip: K, from: number, to: number) {
    const { loop, ticks, marks } = rule(clip), found: M[] = []
    if (marks.length === 0) return found
    // The turn before is looked at too, because a division can round up to the next one.
    for (let turn = loop ? Math.max(0, Math.floor(from / ticks) - 1) : 0; turn * ticks < to; turn++) {
      for (const { mark, at } of marks) if (turn * ticks + at > from && turn * ticks + at <= to) found.push(mark)
      if (!loop) break
    }
    return found
  }

  return Object.freeze<Definition<K, M, L>>({
    clip: Schema.Literals(names), marker: Schema.Literals([...new Set([...rules.values()].flatMap(({ marks }) => marks.map(it => it.mark)))]),
    schema: schema as never, initial: enter([], first, 0), duration: clip => rule(clip).ticks, follows: clip => rule(clip).next !== undefined,
    play(state, clip, { blend, restart = false } = {}) {
      const { blend: own } = rule(clip), ticks = count(blend ?? own)
      return state[0].clip === clip && !restart ? state : enter(state, clip, ticks)
    },
    step(state, speed = () => 1, by = 1) {
      const [{ clip, time }] = state, { loop, ticks, next } = rule(clip)
      const tracks = state.map(track => onwards(track, speed(track.clip), by))
      const now = tracks.slice(0, tracks.findIndex(({ blend }) => blend === 0) + 1), to = now[0]!.time
      const ended = !loop && time < ticks && to === ticks
      return Object.freeze({
        state: ended && next !== undefined ? enter(now, next, rule(next).blend) : freeze(now) as readonly Track<K>[] as State<K>,
        markers: Object.freeze(passed(clip, time, to)), ended: ended ? clip : null
      })
    },
    ahead([{ clip, time }], marked = false) {
      const { loop, ticks, marks } = rule(clip), round = loop ? time % ticks : time
      const next = marked ? marks.find(({ at }) => at > round)?.at : undefined
      if (!loop) return time < ticks ? (next ?? ticks) - time : undefined
      return marked && marks.length > 0 ? (next ?? ticks + marks[0]!.at) - round : undefined
    },
    pose(state, dt = 1 / 60) {
      let left = 1
      return Object.freeze(state.flatMap(({ clip, time, blend, faded }) => {
        const weight = blend > 0 ? left * faded / blend : left
        left -= weight
        return weight > 0 ? [Object.freeze(show({ name: clip, time: time * dt, weight, loop: rule(clip).loop }, time))] : []
      }))
    }
  })
}

/**
 * Clips that show one cell of a sheet after the other. `Draw2D.AnimatedSprite` draws their pose.
 *
 * @example
 * ```ts
 * import { Animation } from "arcadekit/animation"
 *
 * export const Bird = Animation.sprites({
 *   sheet: Animation.sheet({ width: 32, height: 48, columns: 4, rows: 2 }),
 *   initial: "Idle",
 *   clips: {
 *     Idle: { frames: [0, 1], ticks: 8 },
 *     Fly: { frames: [2, 3, { frame: 4, ticks: 6 }], ticks: 3, blend: 3, markers: { Peak: 6 }, next: "Idle" }
 *   }
 * })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function sprites<const C extends Clips<SpriteClip<string>>>(spec: {
  readonly sheet: Sheet
  /** The clip that plays from the start. */
  readonly initial: NoInfer<Keys<C>>
  readonly clips: C & { readonly [K in keyof C]: SpriteClip<NoInfer<Keys<C>>> }
}): Definition<Keys<C>, Marks<C>, SpriteLayer<Keys<C>>> {
  type K = Keys<C>
  const clips = spec.clips as Readonly<Record<K, SpriteClip<K>>>
  const cells = new Map((Object.keys(clips) as K[]).map(name => {
    const { frames, ticks = 1 } = clips[name]
    if (frames.length === 0) throw new TypeError(`${name} has no frames`)
    let end = 0
    return [name, frames.map(one => {
      const { frame, ticks: own } = typeof one === "number" ? { frame: one, ticks } : one
      end = count(end + count(own, 1))
      return { frame, region: spec.sheet.frame(frame), end }
    })] as const
  }))
  const length = (clip: K) => cells.get(clip)!.at(-1)!.end
  return define(spec.initial, clips, length, (layer, ticks) => {
    const all = cells.get(layer.name)!, at = layer.loop ? ticks % length(layer.name) : ticks
    const { frame, region } = all.find(({ end }) => at < end) ?? all.at(-1)!
    return { ...layer, frame, region }
  })
}

/**
 * Clips of a glTF model, by the names they have in it. `Draw3D.Model` takes their pose as its `clips`. The game never loads
 * the model, so it says itself how long each clip is.
 *
 * @example
 * ```ts
 * import { Animation } from "arcadekit/animation"
 *
 * export const Hike = Animation.model({
 *   initial: "Walk",
 *   clips: {
 *     Walk: { ticks: 60, blend: 6, markers: { Step: [15, 45] } },
 *     Jump: { ticks: 42, blend: 6, next: "Walk" }
 *   }
 * })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function model<const C extends Clips<ModelClip<string>>>(spec: {
  /** The clip that plays from the start. */
  readonly initial: NoInfer<Keys<C>>
  readonly clips: C & { readonly [K in keyof C]: ModelClip<NoInfer<Keys<C>>> }
}): Definition<Keys<C>, Marks<C>, Layer<Keys<C>>> {
  type K = Keys<C>
  const clips = spec.clips as Readonly<Record<K, ModelClip<K>>>
  return define(spec.initial, clips, clip => {
    const { ticks } = clips[clip]
    if (!(ticks > 0 && ticks < Infinity)) throw new RangeError(`${clip} needs a length`)
    return ticks
  }, layer => layer)
}

/**
 * The pose this far from one to another, for `Node.between`. It moves a model smoothly on a display that is faster than the
 * ticks. A clip that does not fade in is there at once.
 *
 * @category Poses
 * @since 1.0.0-alpha.3
 */
export function mix<L extends Layer>(from: Pose<L>, to: Pose<L>, t: number): Pose<L> {
  const old = [...from], part = (from: number, to: number) => from + (to - from) * t
  const mixed = to.map(now => {
    // A clip never goes back, so an earlier time belongs to the same one, and a later time to one before it.
    const at = old.findIndex(then => then.name === now.name && then.time <= now.time)
    const then = at < 0 ? undefined : old.splice(at, 1)[0]!
    return { cut: !then, layer: { ...now, time: part(then?.time ?? 0, now.time), weight: part(then?.weight ?? 0, now.weight) } }
  })
  if (mixed.length === 1 && mixed[0]!.cut) return to
  return [...mixed.map(({ layer }) => layer), ...old.map(then => ({ ...then, weight: part(then.weight, 0) }))]
}
