import { Context, Effect, Layer } from "effect"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { WebAudio } from "arcadekit/browser"
import { blows, cues, type Cue } from "./sound/blows.ts"
import { makeGraph, type Sounds } from "./sound/graph.ts"
import type { RideSound } from "./sound/levels.ts"
import { loops } from "./sound/loops.ts"
import { wav, type Wave } from "./sound/synth.ts"

export type { Cue } from "./sound/blows.ts"
export type { Neighbour, PassingCar, RideSound } from "./sound/levels.ts"

/** Everything a cue may need to know. Each cue uses what makes sense for it. */
export interface CueOptions {
  /** Where it happened: -1 left, 0 middle, 1 right. */
  readonly side?: number
  /** How hard it was, 0 to 1. */
  readonly force?: number
  /** The place in a row of points, from 1. Every step sounds higher. */
  readonly chain?: number
}

export interface Sound {
  /** Call it for every picture. Null means that nobody rides, and only the evening is heard. */
  readonly ride: (state: RideSound | null) => void
  readonly play: (cue: Cue, options?: CueOptions) => Effect.Effect<void>
  readonly mute: (muted: boolean) => Effect.Effect<void>
  /** Silence the ride and leave the menus their clicks. */
  readonly pause: (paused: boolean) => Effect.Effect<void>
}

/** The one audio device of the page. ArcadeKit's mixer and the ride's own graph share it. */
export class Speaker extends Context.Service<Speaker, AudioContext>()("last-light/Speaker") {}

const buses = { ride: { maxVoices: 12 }, menu: { maxVoices: 4 } }

/** Opens the device and puts ArcadeKit's mixer on it, so that what suspends one also suspends the other. */
export const speaker = Layer.unwrap(Effect.map(Speaker, context => WebAudio.layer({ context, buses }))).pipe(
  Layer.provideMerge(
    Layer.effect(
      Speaker,
      Effect.acquireRelease(
        Effect.try({
          try: () => new AudioContext({ latencyHint: "interactive" }),
          catch: cause => new Audio.AudioError({ reason: "unavailable", cause })
        }),
        context => Effect.promise(() => context.close())
      )
    )
  )
)

interface Mix {
  readonly bus: keyof typeof buses
  readonly gain: number
  readonly priority?: number
  /** How far the ride steps back while it sounds, and for how many seconds. */
  readonly dip?: readonly [depth: number, seconds: number]
}

const mixes: Readonly<Record<Cue, Mix>> = {
  move: { bus: "menu", gain: 0.09 },
  choose: { bus: "menu", gain: 0.16 },
  back: { bus: "menu", gain: 0.14 },
  points: { bus: "ride", gain: 0.2 },
  overtake: { bus: "ride", gain: 0.24, priority: 1, dip: [0.2, 0.5] },
  finish: { bus: "ride", gain: 0.36, priority: 2, dip: [0.45, 2.6] },
  lost: { bus: "ride", gain: 0.3, priority: 2, dip: [0.45, 2.2] },
  start: { bus: "ride", gain: 0.42, priority: 1 },
  warning: { bus: "ride", gain: 0.2, priority: 1 },
  horn: { bus: "ride", gain: 0.2, dip: [0.2, 0.3] },
  pass: { bus: "ride", gain: 0.24 },
  bump: { bus: "ride", gain: 0.42, dip: [0.25, 0.1] },
  crash: { bus: "ride", gain: 0.66, priority: 3, dip: [0.65, 0.45] }
}

/** Steps of a major chord. */
const steps = [0, 4, 7, 12]

/** How fast a cue is played. Hard blows are deeper, points climb, and no blow sounds twice the same. */
function speed(cue: Cue, force: number, chain: number) {
  switch (cue) {
    case "points":
      return 2 ** (steps[Math.min(Math.max(1, Math.round(chain)), steps.length) - 1]! / 12)
    case "bump":
    case "crash":
      return 1.12 - 0.16 * force + 0.08 * (Math.random() - 0.5)
    case "pass":
    case "start":
      return 0.96 + 0.08 * Math.random()
    default:
      return 1
  }
}

/** Mixer clips are assets with a URL, so a sound made here has to become a file in memory first. */
const clip = (waves: readonly Wave[]) =>
  Effect.acquireRelease(
    Effect.sync(() => URL.createObjectURL(new Blob([wav(waves)], { type: "audio/wav" }))),
    url => Effect.sync(() => URL.revokeObjectURL(url))
  ).pipe(Effect.map(url => Asset.sound(url)))

const keys = <K extends string>(record: Readonly<Record<K, unknown>>) => Object.keys(record) as K[]

/** Makes every sound. That is most of a second on a slow machine, so it takes a breath between two of them. */
export const makeSound = Effect.gen(function* () {
  const context = yield* Speaker
  const mixer = yield* Audio.Mixer
  const services = yield* Effect.context<Audio.Mixer | Asset.Store>()
  const makers = { ...loops, ...blows }
  const sounds = {} as Record<keyof Sounds, readonly Wave[]>
  for (const name of keys(makers)) {
    sounds[name] = makers[name]()
    yield* Effect.yieldNow
  }
  const clips = {} as Record<Cue, Audio.Clip>
  for (const name of keys(cues)) {
    clips[name] = yield* clip(cues[name]())
    yield* Effect.yieldNow
  }
  yield* Effect.forEach(Object.values(clips), ref => Effect.catch(Audio.prepare(ref), Effect.logWarning), {
    concurrency: "unbounded",
    discard: true
  })
  const graph = yield* Effect.acquireRelease(
    Effect.sync(() => makeGraph(context, sounds)),
    graph => Effect.sync(graph.close)
  )

  // The click that wakes the device is often the first one with a sound, and the mixer refuses to play before it runs.
  const awake = Effect.suspend(() =>
    context.state === "running" || !navigator.userActivation.isActive
      ? Effect.void
      : mixer.unlock.pipe(Effect.timeout(250), Effect.ignore)
  )

  return {
    ride: state => {
      if (context.state === "running") graph.ride(state)
    },
    play: (cue, { side = 0, force = 1, chain = 1 } = {}) => {
      const { bus, gain, priority = 0, dip } = mixes[cue]
      const sound = Audio.cue(clips[cue], {
        bus,
        priority,
        gain: gain * (0.3 + 0.7 * force),
        pan: Math.min(1, Math.max(-1, side)) * 0.7,
        rate: speed(cue, force, chain),
        onError: error => {
          // Nobody has touched the page yet, or too much is heard already. Neither is worth a word.
          if (error._tag === "AudioError" && (error.reason === "suspended" || error.reason === "limit")) return
          console.warn(error)
        }
      }).pipe(Effect.provideContext(services))
      const room = Effect.sync(() => {
        if (dip) graph.dip(dip[0] * force, dip[1])
      })
      return awake.pipe(Effect.andThen(room), Effect.andThen(sound))
    },
    // A bus that is muted jumps to zero with a click. A short fade does not.
    mute: muted =>
      Effect.andThen(
        Effect.sync(() => graph.mute(muted)),
        mixer.fade("master", muted ? 0 : 1, 60)
      ),
    pause: paused =>
      Effect.andThen(
        Effect.sync(() => graph.pause(paused)),
        mixer.fade("ride", paused ? 0 : 1, paused ? 90 : 200)
      )
  } satisfies Sound
})
