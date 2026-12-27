/** What the audio guide shows today and the five cases do not, in the recommended shape. */
import { Effect } from "effect"
import { Node, Node2D } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Audio, Audio2D } from "./audio.ts"

const Clips = Asset.bundle("guide", {
  wind: Asset.sound("/wind.ogg"), hall: Asset.sound("/hall.wav"), title: Asset.sound("/title.ogg"), battle: Asset.sound("/battle.ogg"),
  step1: Asset.sound("/step-1.ogg"), step2: Asset.sound("/step-2.ogg"), step3: Asset.sound("/step-3.ogg"), finish: Asset.sound("/finish.ogg"),
  line: Asset.sound("/line.ogg")
})

// #region buses
export const Music = Audio.bus("music", { compressor: { threshold: -18, ratio: 4 } })
export const Hall = Audio.bus("hall", { reverb: { impulse: Clips.hall } })
export const Effects = Audio.bus("effects", { maxVoices: 12, gain: 0.8 })
export const Voices = Audio.bus("voices", { sends: [{ to: Hall, gain: 0.1 }] })
// #endregion

// #region wind
/** `speed` goes from 0 to 1. */
export class Wind extends Node.Service<Wind>()("Wind", {
  make: ({ speed }: { readonly speed: Node.Reading<number> }) => Audio.Sound.add("Wind", {
    sound: Clips.wind, playing: true, gain: speed,
    rate: Effect.map(speed, speed => 0.8 + 0.5 * speed),
    lowpass: Effect.map(speed, speed => 400 * 20 ** speed)
  })
}) {}
// #endregion

// #region heat
/** The layers of a race, which change over 700 ms when it gets hot. */
export class Heat extends Node.Service<Heat>()("Heat", {
  make: ({ hot }: { readonly hot: Node.Reading<boolean> }) => Audio.Sound.add("Music", {
    bus: Music, playing: true, priority: 10, glide: "700 millis",
    sound: Audio.layers({
      calm: { clip: Clips.title, gain: Effect.map(hot, hot => hot ? 0.3 : 1) },
      chase: { clip: Clips.battle, gain: Effect.map(hot, hot => hot ? 1 : 0) }
    })
  })
}) {}
// #endregion

// #region tracks
/** A new track fades over to the next. */
export class Tracks extends Node.Service<Tracks>()("Tracks", {
  make: ({ fighting }: { readonly fighting: Node.Reading<boolean> }) => Audio.Sound.add("Music", {
    bus: Music, playing: true, fade: "500 millis",
    sound: Effect.map(fighting, fighting => fighting ? Clips.battle : Clips.title)
  })
}) {}
/** A long one is streamed. */
export const Radio = Audio.Sound.add("Radio", { sound: Audio.stream("/radio.mp3"), bus: Music, playing: true })
// #endregion

// #region steps
/** Never the same step twice in a row, and each a little different. */
export class Walker extends Node.Service<Walker>()("Walker", {
  make: Effect.gen(function*() {
    yield* Node2D.place({ x: 40, y: 0 })
    const step = yield* Audio2D.Sound.add("Step", {
      sound: Audio.random([Clips.step1, Clips.step2, Clips.step3], { rate: [0.95, 1.05], gain: [0.8, 1] }),
      bus: Effects, range: 600, priority: 1
    })
    yield* Node.every("300 millis", step.play({ at: { x: 0, y: 12 } }))
  })
}) {}
// #endregion

// #region mix
/** While somebody speaks, the music is at a quarter. */
export class Speech extends Node.Service<Speech>()("Speech", {
  make: Effect.gen(function*() {
    const line = yield* Audio.Sound.add("Line", { sound: Clips.line, bus: Voices })
    yield* Node.connect(line.failed, error => Effect.logWarning(error))
    yield* Audio.mix(Music, { duck: 0.25, fade: "100 millis" })
    return { say: line.play({ gain: 1.2 }), done: line.ended }
  })
}) {}
/** The sliders of an options menu, and how much of the effects goes to the hall. */
export class Levels extends Node.Service<Levels>()("Levels", {
  make: Effect.fn(function*({ music, muted, inside }: {
    readonly music: Node.Reading<number>
    readonly muted: Node.Reading<boolean>
    readonly inside: Node.Reading<boolean>
  }) {
    yield* Audio.mix(Audio.master, { mute: muted })
    yield* Audio.mix(Music, { gain: music, fade: "100 millis" })
    yield* Audio.mix(Effects, { sends: [{ to: Hall, gain: Effect.map(inside, inside => inside ? 0.5 : 0) }], fade: "800 millis" })
  })
}) {}
// #endregion

// #region loading
export class Loading extends Node.Service<Loading>()("Loading", {
  make: Effect.gen(function*() {
    const sounds = yield* Audio.load(...Object.values(Clips), Hall)
    return { ready: Effect.map(sounds, sounds => sounds !== "loading"), locked: yield* Audio.locked }
  })
}) {}
// #endregion
