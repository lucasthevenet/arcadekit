import { Effect, Semaphore } from "effect"
import { Audio } from "arcadekit/audio"
import { complain, type Tracks } from "./clips.ts"
import { type Heat, layers, type Piece, score } from "./score.ts"

const fall = (voice: Audio.Voice | undefined, ms: number) => {
  if (!voice) return Effect.void
  return Effect.andThen(voice.fade(0, ms), Effect.forkScoped(Effect.andThen(Effect.sleep(ms), voice.stop)))
}

/**
 * Plays the music. `wanted` says what should be heard, and `conduct` brings about whatever of it is missing, so it does
 * not matter whether the wish or the permission to make sound comes first.
 */
export const makeBand = ({ files, load, lost }: Tracks) =>
  Effect.gen(function* () {
    const mixer = yield* Audio.Mixer
    // A deck holds one looping voice and crossfades to the next. The layers of the duel take a deck each.
    const decks = yield* Effect.all([Audio.music, Audio.music, Audio.music])
    const lock = yield* Semaphore.make(1)
    const wanted: { piece: Piece | null; hush: boolean; heat: Heat } = { piece: "title", hush: false, heat: 1 }
    let playing: Piece | null = null
    let voices: readonly (Audio.Voice | undefined)[] = []

    const start = (piece: Piece, gains: readonly number[], fadeMs: number) =>
      Effect.gen(function* () {
        const parts = layers[piece]
        // The layers are only in step if they start in the same breath, so all of them are decoded first.
        yield* Effect.forEach(parts, load, { concurrency: "unbounded", discard: true })
        yield* Effect.forEach(voices.slice(parts.length), voice => fall(voice, fadeMs), { discard: true })
        voices = yield* Effect.forEach(
          parts,
          (name, i) => {
            if (lost.has(name)) return Effect.succeed(undefined)
            const track = { gain: gains[i] ?? 0, fadeMs, priority: 10 }
            return Effect.catch(decks[i]!.transition(files[name], track), error =>
              Effect.as(complain(error), undefined)
            )
          },
          { concurrency: "unbounded" }
        )
        playing = voices.some(voice => voice) ? piece : null
      })

    const conduct = (fadeMs: number) =>
      lock.withPermit(
        Effect.gen(function* () {
          const { piece, hush, heat } = wanted
          if (piece === null) {
            yield* Effect.forEach(voices, voice => fall(voice, fadeMs), { discard: true })
            voices = []
            playing = null
            return
          }
          const gains = score(piece, heat, hush)
          if (playing === piece) {
            for (const [i, voice] of voices.entries()) if (voice) yield* voice.fade(gains[i] ?? 0, fadeMs)
          } else if ((yield* mixer.stats).state === "running") {
            yield* start(piece, gains, fadeMs)
          }
        })
      )

    return {
      conduct,
      play: (piece: Piece) =>
        Effect.suspend(() => {
          const again = wanted.piece === piece
          Object.assign(wanted, { piece, hush: false, heat: 1 })
          return conduct(again ? 500 : 1400)
        }),
      quiet: Effect.suspend(() => {
        wanted.hush = true
        return conduct(350)
      }),
      silence: Effect.suspend(() => {
        wanted.piece = null
        return conduct(900)
      }),
      /** The fight has changed. It heats up fast and cools down slowly. `retry` starts what could not start before. */
      warm: (heat: Heat, retry: boolean) =>
        Effect.suspend(() => {
          if (wanted.piece !== "duel" || wanted.hush) return Effect.void
          const rising = heat > wanted.heat
          if (heat === wanted.heat && !(retry && playing !== "duel")) return Effect.void
          wanted.heat = heat
          return conduct(rising ? 700 : 2400)
        })
    }
  })
