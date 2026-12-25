import { Context, Effect, Layer, type Scope } from "effect"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { WebAudio } from "arcadekit/browser"
import type { CourseId } from "../road/courses.ts"
import { blows, cues, type Cue } from "./sound/blows.ts"
import { echoes, type Echo } from "./sound/echoes.ts"
import { makeGraph, type Sounds } from "./sound/graph.ts"
import type { RideSound } from "./sound/levels.ts"
import { loops } from "./sound/loops.ts"
import { places } from "./sound/places.ts"
import { sampleRate, wav, type Wave } from "./sound/synth.ts"

export type { Cue } from "./sound/blows.ts"
export type { PassingCar, RideSound, Rival } from "./sound/levels.ts"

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
  /** Makes every sound, which is most of a second of work. Until it is done the others are silent. */
  readonly prepare: Effect.Effect<void, never, Scope.Scope>
  /** Call it for every picture. Without a state nobody rides, and only the place is heard. */
  readonly ride: (road: CourseId, state: RideSound | null) => void
  readonly play: (cue: Cue, options?: CueOptions) => Effect.Effect<void>
  readonly mute: (muted: boolean) => Effect.Effect<void>
  /** Stop the ride, muffle the place behind the menu, and leave the menu its clicks. */
  readonly pause: (paused: boolean) => Effect.Effect<void>
}

/** The one audio device of the page. ArcadeKit's mixer and the ride's own graph share it. */
export class Speaker extends Context.Service<Speaker, AudioContext>()("last-light/Speaker") {}

/** Mixer clips are assets with a URL, so a sound made here has to become a file in memory first. */
const clip = (waves: readonly Wave[]) =>
  Effect.acquireRelease(
    Effect.sync(() => URL.createObjectURL(new Blob([wav(waves)], { type: "audio/wav" }))),
    url => Effect.sync(() => URL.revokeObjectURL(url))
  ).pipe(Effect.map(url => Asset.sound(url)))

const keys = <K extends string>(record: Readonly<Record<K, unknown>>) => Object.keys(record) as K[]

/** The bus of the ride while it goes on, and behind the menu of a pause. */
const [open, muffled] = [
  { gain: 0.62, hertz: 20000 },
  { gain: 0.25, hertz: 520 }
]

/**
 * Cues of the ride may fall together, so a compressor holds them in one place. The browser makes everything louder by
 * what it may take away, and the gain undoes that. Each echo is a bus of its own, and the ride feeds that of its road.
 */
const buses = (answers: Readonly<Record<Echo, Audio.Clip>>) => ({
  ride: {
    maxVoices: 12,
    gain: open.gain,
    lowpass: open.hertz,
    compressor: { threshold: -9, knee: 6, ratio: 5, attackMs: 3, releaseMs: 140 },
    sends: { walls: 0, trunks: 0 }
  },
  menu: { maxVoices: 4 },
  walls: { reverb: { impulse: answers.walls, wet: 1, dry: 0 } },
  trunks: { reverb: { impulse: answers.trunks, wet: 1, dry: 0 } }
})

/** Opens the device and puts ArcadeKit's mixer on it, so that what suspends one also suspends the other. */
export const speaker = Layer.unwrap(
  Effect.gen(function* () {
    const context = yield* Speaker
    const answers = { walls: yield* clip(echoes.walls()), trunks: yield* clip(echoes.trunks()) }
    return WebAudio.layer({ context, buses: buses(answers) })
  })
).pipe(
  Layer.provideMerge(
    Layer.effect(
      Speaker,
      Effect.acquireRelease(
        Effect.try({
          // An echo is only taken at the rate of the device, and every sound here is made at one rate.
          try: () => new AudioContext({ latencyHint: "interactive", sampleRate }),
          catch: cause => new Audio.AudioError({ reason: "unavailable", cause })
        }),
        context => Effect.promise(() => context.close())
      )
    )
  )
)

interface Mix {
  readonly bus: "ride" | "menu"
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

export const makeSound = Effect.gen(function* () {
  const context = yield* Speaker
  const mixer = yield* Audio.Mixer
  const services = yield* Effect.context<Audio.Mixer | Asset.Store>()
  let graph: ReturnType<typeof makeGraph> | undefined
  let clips: Readonly<Record<Cue, Audio.Clip>> | undefined
  let [muted, paused] = [false, false]
  let place: CourseId | undefined

  /** Between two sounds the page gets its breath. */
  const prepare = Effect.gen(function* () {
    const makers = { ...loops, ...blows, ...echoes }
    const sounds = {} as Record<keyof Sounds, readonly Wave[]>
    for (const name of keys(makers)) {
      sounds[name] = makers[name]()
      yield* Effect.yieldNow
    }
    const made = {} as Record<Cue, Audio.Clip>
    for (const name of keys(cues)) {
      made[name] = yield* clip(cues[name]())
      yield* Effect.yieldNow
    }
    const ready = [...Object.values(made).map(Audio.prepare), ...keys(echoes).map(name => Audio.bus(name).prepare)]
    yield* Effect.forEach(ready, one => Effect.catch(one, Effect.logWarning), {
      concurrency: "unbounded",
      discard: true
    })
    clips = made
    graph = yield* Effect.acquireRelease(
      Effect.sync(() => makeGraph(context, sounds)),
      graph => Effect.sync(graph.close)
    )
    graph.mute(muted)
    graph.pause(paused)
  }).pipe(Effect.provideContext(services))

  // The click that wakes the device is often the first one with a sound, and the mixer refuses to play before it runs.
  const awake = Effect.suspend(() =>
    context.state === "running" || !navigator.userActivation.isActive
      ? Effect.void
      : mixer.unlock.pipe(Effect.timeout(250), Effect.ignore)
  )

  /** Let the cues of the ride come back from what stands beside this road. */
  function settle(road: CourseId) {
    if (road === place) return
    place = road
    const { echo } = places[road]
    for (const name of keys(echoes)) {
      Effect.runFork(mixer.send("ride", name, echo?.of === name ? echo.gain : 0, 300))
    }
  }

  return {
    prepare,
    ride: (road, state) => {
      settle(road)
      if (context.state === "running") graph?.ride(road, paused ? null : state)
    },
    play: (cue, { side = 0, force = 1, chain = 1 } = {}) =>
      Effect.suspend(() => {
        if (!clips) return Effect.void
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
          if (dip) graph?.dip(dip[0] * force, dip[1])
        })
        return awake.pipe(Effect.andThen(room), Effect.andThen(sound))
      }),
    // A bus that is muted jumps to zero with a click. A short fade does not.
    mute: silent =>
      Effect.suspend(() => {
        muted = silent
        graph?.mute(silent)
        return mixer.fade("master", silent ? 0 : 1, 60)
      }),
    pause: resting =>
      Effect.suspend(() => {
        paused = resting
        graph?.pause(resting)
        const { gain, hertz } = resting ? muffled : open
        return Effect.andThen(mixer.lowpass("ride", hertz, 200), mixer.fade("ride", gain, 200))
      })
  } satisfies Sound
})
