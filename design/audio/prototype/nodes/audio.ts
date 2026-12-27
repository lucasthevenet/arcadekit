/**
 * Shape A: a sound is a node. It is heard from where it is, `playing` says whether it is on, and `play` plays it once.
 *
 * Throwaway. It shows the calls and the rules, and leaves out reverb, voice limits and streams that fail.
 */
import { Effect, type Scope } from "effect"
import { Node, Node2D, Node3D } from "arcadekit"
import type { Asset } from "arcadekit/assets"
import type { Bound } from "../../../../packages/arcadekit/dist/browser/Renderer.js"
import type { OnPage } from "../../../../packages/arcadekit/dist/Node.js"
import { signalOf } from "../../../../packages/arcadekit/dist/internal/node/cell.js"
import { Channel, type Live, Making, pageOf, pathOf, type Run, within } from "../../../../packages/arcadekit/dist/internal/node/tree.js"
import { ticksIn } from "../../../../packages/arcadekit/dist/internal/node/time.js"
import { followedBy } from "../../../../packages/arcadekit/dist/internal/page/follow.js"
import { type End, Held, levelsOf, master as root, Mixer, silentDevice, webLayer } from "../engine/mixer.ts"
import { nameOf } from "../engine/output.ts"
import type { Bus, BusSettings, Clip, Levels, Voice } from "../engine/output.ts"
import { adopt, agreed, early, type Heard, heard2D, heard3D, keyOf, leave, listen as hears, still } from "../engine/place.ts"
import { carry, refuseGuess, settled } from "../engine/guess.ts"

type Length = Parameters<typeof Node.after>[0]

// ---------------------------------------------------------------------------------------------------------------------
// What can sound
// ---------------------------------------------------------------------------------------------------------------------

export interface Random {
  readonly _tag: "Random"
  readonly clips: readonly Clip[]
  readonly gain: readonly [number, number]
  readonly rate: readonly [number, number]
}
export interface Layers {
  readonly _tag: "Layers"
  readonly parts: Readonly<Record<string, { readonly clip: Clip; readonly gain: Bound<number> }>>
}
export interface Stream {
  readonly _tag: "Stream"
  readonly url: string
}
export type Source = Clip | Random | Layers | Stream

/** One of these each time, and never the same one twice in a row. */
const random = (clips: readonly Clip[], { gain = [1, 1], rate = [1, 1] }: Partial<Pick<Random, "gain" | "rate">> = {}): Random =>
  ({ _tag: "Random", clips, gain, rate })
/** Clips that start on the same sample and stay together, each with a gain of its own. */
const layers = (parts: Readonly<Record<string, Clip | { readonly clip: Clip; readonly gain: Bound<number> }>>): Layers =>
  ({ _tag: "Layers", parts: Object.fromEntries(Object.entries(parts).map(([name, part]) => [name, "clip" in part ? part : { clip: part, gain: 1 }])) })
/** A long track that is not decoded as a whole. */
const stream = (url: string): Stream => ({ _tag: "Stream", url })

const clipsOf = (source: Source): readonly (Clip | string)[] => {
  if (!("_tag" in source)) return [source]
  switch (source._tag) {
    case "Random": return source.clips
    case "Layers": return Object.values(source.parts).map(({ clip }) => clip)
    case "Stream": return [source.url]
    default: {
      const never: never = source
      throw new TypeError(`Unknown source ${String(never)}`)
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Buses
// ---------------------------------------------------------------------------------------------------------------------

const bus = (name: string, settings: BusSettings = {}): Bus => ({ name, settings })

export interface MixProps {
  /** Multiplies with every other mix of the bus. */
  readonly gain?: Bound<number>
  /** Turns the bus down as well. Of several, only the strongest counts. */
  readonly duck?: Bound<number>
  /** Hertz. Of several, the lowest counts. */
  readonly lowpass?: Bound<number>
  readonly mute?: Bound<boolean>
  readonly sends?: readonly { readonly to: Bus; readonly gain: Bound<number> }[]
  /** How long it takes to come, to go and to change. */
  readonly fade?: Length
}

/** Change how a bus sounds, for as long as this node or mode is there. */
const mix = (on: Bus, { fade = 0, ...props }: MixProps): Effect.Effect<void, never, Making | OnPage | Mixer> => Effect.gen(function*() {
  const mixer = yield* Mixer, node = yield* Making, key = keyOf(node), id = adopt<object>(node, key) ?? {}
  pageOf(node)
  const seconds = secondsOf(node, fade)
  node.processes.push(Effect.gen(function*() {
    const { gain, duck, lowpass, mute, sends } = props
    mixer.mix(on, id, {
      gain: yield* sure(node, gain, 1), duck: yield* sure(node, duck, 1), lowpass: yield* now(lowpass, 24_000),
      mute: yield* sure(node, mute, false),
      sends: new Map(yield* Effect.forEach(sends ?? [], ({ to, gain }) => Effect.map(sure(node, gain, 0), gain => [to, gain] as const)))
    }, seconds)
  }))
  node.undo.push(() => leave(node, key, id, () => mixer.mix(on, id, undefined, seconds)))
})

// ---------------------------------------------------------------------------------------------------------------------
// Sounds
// ---------------------------------------------------------------------------------------------------------------------

export interface SoundProps {
  /** Another source fades over to that one, in the time of `fade`. */
  readonly sound: Bound<Source>
  readonly bus?: Bus
  /** Whether it is on. It goes round until this is false or the node is gone. */
  readonly playing?: Bound<boolean>
  /** With false, what is on plays to its end and is then silent until it was off. */
  readonly loop?: boolean
  readonly gain?: Bound<number>
  readonly rate?: Bound<number>
  readonly lowpass?: Bound<number>
  /** Stand still, and go on from the same place. Without this it does so with the match that the node follows. */
  readonly paused?: Bound<boolean>
  /** Which sounds go first when there is no room. The prototype has no limit, so it only takes the number. */
  readonly priority?: number
  /** How long it takes to come on, to go off and to become another one. */
  readonly fade?: Length
  /** How long a change of `gain`, `rate`, `lowpass` and the gain of a layer takes. By default it is just long enough not to click. */
  readonly glide?: Length
}
export interface FlatProps extends SoundProps {
  readonly pan?: Bound<number>
}
export interface PlaneProps extends SoundProps {
  /** How far it is heard, in units of the picture. 2000 by default. */
  readonly range?: number
}
export interface SpaceProps extends SoundProps {
  /** How near it is as loud as it was recorded. Twice as far away it has half the gain. 10 by default. */
  readonly distance?: number
  /** Where it is silent. By default it never quite is. */
  readonly range?: number
}

export interface Once<At> {
  readonly gain?: number
  readonly rate?: number
  readonly pan?: number
  /** Where, seen from the node. */
  readonly at?: At
}
export interface Sounding<At> {
  /** Play it once, over whatever plays already. While the device is locked nothing plays, now or later. */
  readonly play: (options?: Once<At>) => Effect.Effect<void>
  /** End what `play` started. */
  readonly stop: Effect.Effect<void>
  /**
   * Wait until the game agrees that the node is gone and the last sound is over. Give it to `Node.ending`. When this is
   * interrupted, the node goes on as before.
   */
  readonly drain: Effect.Effect<void>
  readonly count: Effect.Effect<number>
  readonly ended: Node.Heard<End>
  readonly failed: Node.Heard<Asset.LoadError>
}

const secondsOf = (node: Live, length: Length) => length === 0 ? 0 : ticksIn(node.tree, length) * node.tree.dt
const now = <A>(value: Bound<A> | undefined, other: A) =>
  (Effect.isEffect(value) ? value : Effect.succeed(value ?? other)) as Effect.Effect<A>
/** A value of the confirmed tick, or `other` while the game node is not in it. */
const sure = <A>(node: Live, value: Bound<A> | undefined, other: A) => Effect.suspend(() => {
  if (!agreed(node)) return Effect.succeed(other)
  return Effect.map(Node.confirmed(now(value, other)), value => value ?? other) as Effect.Effect<A>
})

const sounding = <P extends SoundProps, At>(hear: (node: Live, props: P, at?: At) => Heard) => (props: P):
  Effect.Effect<Sounding<At>, never, Making | OnPage | Mixer> => Effect.gen(function*() {
    const mixer = yield* Mixer, node = yield* Making, page = pageOf(node), { output } = mixer
    const { bus = root, loop = true } = props, fade = secondsOf(node, props.fade ?? 0), name = pathOf(node)
    const glide = secondsOf(node, props.glide ?? 0), key = keyOf(node)
    carry(page, node)
    const signal = <A>() => signalOf<A>(new Channel({ node, at: node.signals++ }))
    const ended = signal<End>(), failed = signal<Asset.LoadError>()
    const tell = (run: Run) => { if (!node.freed) node.tree.now(within(node, () => run)) }
    const held = adopt<Held>(node, key) ?? new Held(output, name, bus, fade, glide)
    held.ended = end => tell(ended.emit(end))
    const off = mixer.hold(held)
    const shots = new Set<{ readonly voice: Voice; readonly options: Once<At>; readonly picked: Levels; readonly source: Source }>()
    const waiting = new Set<() => void>()
    let last: Clip | undefined, picked = levelsOf({}), current: Source | undefined, on = false

    const asked = new Set<Clip>()
    const load = (source: Source) => {
      for (const clip of clipsOf(source)) {
        if (typeof clip === "string" || asked.has(clip)) continue
        asked.add(clip)
        // The lease lasts as long as the node.
        page.fork(node, Effect.andThen(mixer.load(clip), Effect.never).pipe(
          Effect.catch((error: Asset.LoadError) => Effect.andThen(Effect.logWarning(error), Effect.sync(() => tell(failed.emit(error)))))
        ))
      }
    }
    if (!Effect.isEffect(props.sound)) load(props.sound as Source)

    const pick = (source: Source): { readonly clips: readonly (Clip | string)[]; readonly levels: Levels } => {
      if (!("_tag" in source) || source._tag !== "Random") return { clips: clipsOf(source), levels: levelsOf({}) }
      const others = source.clips.length > 1 ? source.clips.filter(clip => clip !== last) : source.clips
      last = others[Math.floor(Math.random() * others.length)]!
      const between = ([from, to]: readonly [number, number]) => from + (to - from) * Math.random()
      return { clips: [last], levels: levelsOf({ gain: between(source.gain), rate: between(source.rate) }) }
    }
    const levels = (source: Source, picked: Levels, { gain = 1, rate = 1, pan = 0, at }: Once<At>) => Effect.gen(function*() {
      const place = hear(node, props, at)
      const parts = "_tag" in source && source._tag === "Layers"
        ? yield* Effect.forEach(Object.values(source.parts), part => sure(node, part.gain, 0)) : []
      return {
        gain: (yield* sure(node, props.gain, 1)) * gain * picked.gain, near: place.near, parts,
        rate: (yield* now(props.rate, 1)) * rate * picked.rate, lowpass: yield* now(props.lowpass, 24_000),
        pan: Math.max(-1, Math.min(1, place.pan + pan + (yield* now((props as FlatProps).pan, 0))))
      }
    })
    const moved = Effect.gen(function*() {
      const paused = props.paused === undefined ? still(node) : yield* now(props.paused, false)
      held.paused = paused
      if (current) held.levels = yield* levels(current, picked, {})
      for (const { voice, options, picked, source } of shots) {
        voice.pause(paused)
        voice.move(yield* levels(source, picked, options))
      }
    })
    node.processes.push(Effect.gen(function*() {
      const source = yield* now(props.sound, undefined as never), gone = followedBy(node)?.last() !== undefined, there = agreed(node)
      load(source)
      // While a node plays its end, what plays only once goes on to its own.
      const finishing = gone && !there && !loop && held.sounds
      const wanted = finishing || props.playing !== undefined && (yield* sure(node, props.playing, false))
      if (wanted && (!on || current !== source)) {
        const choice = pick(source)
        picked = choice.levels
        // A source that is written in place is another object each time and still the same sound.
        const key = "_tag" in source && source._tag === "Random" ? source.clips.map(nameOf).join() : choice.clips.map(nameOf).join()
        if (held.wish?.key !== key) held.wish = { clips: choice.clips, key, loop }
      } else if (!wanted) held.wish = undefined
      on = wanted
      current = source
      yield* moved
      mixer.settle()
      if (waiting.size > 0 && (!there && !early(node) || !followedBy(node)) && shots.size === 0 && !(!loop && held.sounds)) {
        for (const done of [...waiting]) done()
        waiting.clear()
      }
    }))
    node.frames.push(() => Effect.map(moved, () => { held.settle() }))
    const stop = () => {
      for (const { voice } of shots) voice.stop(0)
      shots.clear()
    }
    node.undo.push(() => leave(node, key, held, off), stop)
    return {
      play: (options = {}) => Effect.gen(function*() {
        yield* refuseGuess(name, node)
        const source = yield* now(props.sound, undefined as never), { clips, levels: picked } = pick(source)
        load(source)
        if (!output.running() || !settled() && !agreed(node) || !clips.every(output.ready)) return yield* ended.emit("missed")
        const shot = {
          options, picked, source,
          voice: output.start({
            name, parts: clips, loop: false, bus, fade: 0, glide, levels: yield* levels(source, picked, options),
            ended: () => {
              shots.delete(shot)
              tell(ended.emit("ended"))
            }
          })
        }
        shots.add(shot)
      }),
      stop: Effect.sync(stop),
      drain: Effect.callback<void>(resume => {
        const done = () => resume(Effect.void)
        waiting.add(done)
        return Effect.sync(() => { waiting.delete(done) })
      }),
      count: Effect.sync(() => shots.size), ended, failed
    } satisfies Sounding<At>
  })

const flat: Heard = { near: 1, pan: 0 }

/** The ears of a picture. Without one, a sound is heard from the camera, and without a camera everywhere. */
const listener = (space: typeof Node2D.space | typeof Node3D.space) => Effect.map(Making, node => {
  pageOf(node)
  hears(node, space)
}) as Effect.Effect<void, never, Making | OnPage>

export const Audio = {
  bus, master: root, mix, random, layers, stream,
  /** Heard everywhere, such as music or a click. */
  Sound: class Sound extends Node.Service<Sound>()("Sound", { make: sounding<FlatProps, never>(() => flat) }) {},
  /** Whether the browser still waits for the player to do something. */
  locked: Effect.map(Mixer, ({ output }): Node.Reading<boolean> => Effect.sync(() => !output.running())),
  /** Load clips, and what the reverb of a bus needs, for as long as this node lives. The first play of each is then at once. */
  load: (...what: readonly (Clip | Bus)[]): Effect.Effect<Node.Reading<"loading" | "ready" | "failed">, never, Making | OnPage | Mixer> => Effect.gen(function*() {
    const mixer = yield* Mixer, state = yield* Node.state<"loading" | "ready" | "failed">("loading")
    const clips = what.flatMap(one => "source" in one ? [one] : one.settings.reverb ? [one.settings.reverb.impulse] : [])
    yield* Node.fork(Effect.forEach(clips, mixer.load, { concurrency: 6, discard: true }).pipe(
      Effect.andThen(state.set("ready")), Effect.andThen(Effect.never), Effect.catch(() => state.set("failed"))
    ) as Effect.Effect<void, never, Scope.Scope>)
    return state.get
  }) as never,
  layer: webLayer, silent: silentDevice
}
export const Audio2D = {
  Sound: class Sound2D extends Node.Service<Sound2D>()("Sound2D", {
    make: sounding<PlaneProps, Node2D.At>((node, { range = 2000 }, at) => heard2D(node, { distance: 0, range }, at))
  }) {},
  Listener: class Listener2D extends Node.Service<Listener2D>()("Listener2D", { make: listener(Node2D.space) }) {}
}
export const Audio3D = {
  Sound: class Sound3D extends Node.Service<Sound3D>()("Sound3D", {
    make: sounding<SpaceProps, Node3D.At>((node, { distance = 10, range = Infinity }, at) => heard3D(node, { distance, range }, at))
  }) {},
  Listener: class Listener3D extends Node.Service<Listener3D>()("Listener3D", { make: listener(Node3D.space) }) {}
}
export type { Bus, Clip }
