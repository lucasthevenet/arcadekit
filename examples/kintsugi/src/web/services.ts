import { Effect, Scope } from "effect"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { WebAudio } from "arcadekit/browser"
import type { DuelState } from "../fight/model.ts"
import type { Services } from "../game/game.ts"
import { makeBand } from "./band.ts"
import { clips, complain, makeTracks } from "./clips.ts"
import { foley } from "./foley.ts"
import { levels } from "./levels.ts"
import { openProfile } from "./profile.ts"
import { heat, layers, placeOf } from "./score.ts"
import { answer, cue, type Cue, type Duck, react, solo } from "./sound.ts"
import { makeWeather } from "./weather.ts"

const together = { concurrency: "unbounded", discard: true } as const
/** Ticks between two attempts to start music or weather that could not start. */
const patience = 120

/** `ready` completes when the player has done something that lets the page make sound. */
export const makeServices = (ready: Effect.Effect<void>) =>
  Effect.gen(function* () {
    const mixer = yield* Audio.Mixer
    const store = yield* Asset.Store
    const scope = yield* Effect.scope
    /** What is started here lives as long as the page, not as long as the scene that asked for it. */
    const provide = <A, E>(effect: Effect.Effect<A, E, Audio.Mixer | Asset.Store | Scope.Scope>) =>
      effect.pipe(
        Effect.provideService(Asset.Store, store),
        Effect.provideService(Audio.Mixer, mixer),
        Effect.provideService(Scope.Scope, scope)
      )

    const profile = yield* openProfile
    const tracks = makeTracks()
    const band = yield* makeBand(tracks)
    const weather = yield* makeWeather(tracks)
    let seen: DuelState | undefined
    let turn = 0

    const play = ({ sound, take, after, ...options }: Cue) => {
      const onError = (error: Audio.AudioError | Asset.LoadError) => Effect.runFork(complain(error))
      const start = Audio.cue(clips[sound][take - 1]!, { ...options, onError })
      return provide(after > 0 ? Effect.andThen(Effect.sleep(after), start) : start)
    }
    /** A duck lets go as fast as it grabs. A second, weaker and slower one under it lets the music swell back. */
    const duck = ({ to, hold }: Duck) =>
      Effect.forEach(
        ["music", "ambience"],
        bus =>
          Effect.scoped(
            Effect.gen(function* () {
              yield* mixer.duck(bus, Math.sqrt(to), 700)
              yield* Effect.scoped(Effect.andThen(mixer.duck(bus, to, 45), Effect.sleep(hold)))
              yield* Effect.sleep(150)
            })
          ),
        together
      )
    const perform = (cues: readonly Cue[], down?: Duck) =>
      Effect.all([...cues.map(play), ...(down ? [duck(down)] : [])], together)

    const mix: Services["mix"] = settings =>
      Effect.andThen(
        Effect.forEach(Object.entries(levels(settings)), ([bus, gain]) => mixer.fade(bus, gain, 120), together),
        mixer.mute("master", settings.muted)
      )
    const music: Services["music"] = track => {
      switch (track) {
        case "title":
          return provide(Effect.all([band.play(track), weather.turn("dusk")], together))
        case "duel":
          return provide(band.play(track))
        case "quiet":
          return provide(band.quiet)
        default:
          return track satisfies never
      }
    }

    yield* mix(profile.settings)
    // What the title needs first, then the next piece of music. What is not here yet when it is called is loaded then.
    const small = Object.values(clips).flat()
    const effects = Effect.forEach(small, clip => Effect.catch(Audio.prepare(clip), complain), {
      concurrency: 3,
      discard: true
    })
    const opening = Effect.all([tracks.load("title"), effects], together)
    yield* Effect.forkScoped(
      provide(Effect.andThen(opening, Effect.forEach(layers.duel, tracks.load, { discard: true })))
    )
    yield* Effect.forkScoped(
      provide(Effect.andThen(ready, Effect.all([band.conduct(2500), weather.settle(3000)], together)))
    )

    return {
      ...profile,
      mix,
      music,
      strike: (impact, looks) =>
        Effect.suspend(() => {
          const { cues, duck } = react(impact, looks)
          return perform(cues, duck)
        }),
      call: name => Effect.suspend(() => perform(answer(name, turn++), solo[name])),
      watch: duel =>
        Effect.suspend(() => {
          const cues = foley(seen, duel)
          seen = duel
          const retry = duel.tick % patience === 0
          return provide(
            Effect.all(
              [perform(cues), band.warm(heat(duel), retry), weather.turn(placeOf(duel.round), retry)],
              together
            )
          )
        }),
      thunder: power =>
        Effect.suspend(() => {
          const shape = { gain: 0.25 + 0.35 * power, rate: 0.82, stray: 0.08, after: 260 + 700 * (1 - power) }
          return play(cue("thunder-near", turn++, 0, { ...shape, bus: "ambience", priority: 4 }))
        })
    } satisfies Omit<Services, "seed" | "slow">
  })

/** The sound and the memory of this page. */
export const services = Effect.gen(function* () {
  return yield* makeServices(yield* WebAudio.unlockOn(document))
})
