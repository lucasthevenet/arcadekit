/** A rhythm game with Web Audio nodes of its own: a deck and a metronome, each a service in a Layer, as Feral Frets has them. */
import { Context, Effect, Layer, type Scope } from "effect"
import { Mode, Node } from "arcadekit"
import { Audio } from "arcadekit/audio"
import { WebAudio } from "arcadekit/browser"

export const music = Audio.bus("music", { gain: 0.8 }), clicks = Audio.bus("clicks")

/** Plays the stems of a song with sources of its own, so that it can bend their speed. It lives as long as the program. */
export class Deck extends Context.Service<Deck, {
  /** Play from this second of the song, at this speed. */
  readonly follow: (seconds: number, rate: number) => Effect.Effect<void>
  readonly hold: Effect.Effect<void>
}>()("Deck") {
  static readonly live = (stems: readonly Float32Array<ArrayBuffer>[]) => Layer.effect(Deck)(Effect.gen(function*() {
    // It made a `GainNode` for `context.destination`, and had a `volume` because no bus reached that.
    const { context, input } = yield* WebAudio.Device, out = yield* input(music)
    const buffers = stems.map(samples => {
      const buffer = context.createBuffer(1, samples.length, context.sampleRate)
      buffer.copyToChannel(samples, 0)
      return buffer
    })
    let playing: readonly AudioBufferSourceNode[] = []
    const hold = Effect.sync(() => {
      for (const source of playing) source.stop()
      playing = []
    })
    return {
      hold,
      follow: (seconds, rate) => Effect.andThen(hold, Effect.sync(() => {
        playing = buffers.map(buffer => new AudioBufferSourceNode(context, { buffer, loop: true, playbackRate: rate }))
        for (const source of playing) {
          source.connect(out)
          source.start(0, seconds)
        }
      }))
    }
  }))
  /** For a test, which has no browser. */
  static readonly silent = Layer.succeed(Deck)({ follow: () => Effect.void, hold: Effect.void })
}

/** Ticks eight times a second for as long as the scope that asks for it, which is a screen. */
export class Metronome extends Context.Service<Metronome, { readonly ticking: Effect.Effect<never, never, Scope.Scope> }>()("Metronome") {
  static readonly live = Layer.effect(Metronome)(Effect.gen(function*() {
    const { context, input } = yield* WebAudio.Device
    return {
      ticking: Effect.gen(function*() {
        // It was a `GainNode` in an `Effect.acquireRelease`, which connected it to `context.destination` and took it away.
        const out = yield* input(clicks)
        let next = context.currentTime
        return yield* Effect.forever(Effect.andThen(Effect.sync(() => {
          // The clock stands still while the device is locked or the page is hidden, and then nothing piles up.
          for (; next < context.currentTime + 0.1; next += 0.125) {
            const tone = new OscillatorNode(context, { frequency: 1000 })
            tone.connect(out)
            tone.start(next)
            tone.stop(next + 0.02)
          }
        }), Effect.sleep("25 millis")))
      })
    }
  }))
  static readonly silent = Layer.succeed(Metronome)({ ticking: Effect.never })
}

/** A screen that counts in for 300 ms and then plays the song. */
export class Stage extends Node.Service<Stage>()("Stage", {
  make: Effect.gen(function*() {
    const deck = yield* Deck, metronome = yield* Metronome
    // The volume that the player chose. The deck had a method for it.
    yield* Audio.mix(music, { gain: 0.5 })
    yield* Mode.make<{ CountIn: void; Song: void }>()("Phase", "CountIn", phase => ({
      CountIn: Effect.andThen(Node.fork(metronome.ticking), Node.after("300 millis", phase.go("Song"))),
      Song: Node.fork(deck.follow(0, 1))
    }))
  })
}) {}
