/** What a game writes that goes by where a sound is: a song to play along with, a cutscene, a face, and a deck with a tap test. */
import { Context, Effect, Layer, Option, Schema } from "effect"
import { Input, Message, Node, Player, Seat, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { Draw2D, WebAudio } from "arcadekit/browser"
import { UI } from "arcadekit/ui"

export const Frets = Input.actions("HeardFrets", { Green: Input.button(), Tap: Input.button() })

// A rhythm game whose song leads -----------------------------------------------------------------------------------------

/** Seconds of the song at which there is a note. */
export const notes = [0.5, 1, 1.5] as const
export class Highway extends Node.Service<Highway>()("Highway", {
  make: Effect.gen(function*() {
    const song = yield* Audio.Sound.add("Song", { clip: Asset.sound("/song.ogg") }), late = yield* Node.state<readonly number[]>([])
    for (const [i, note] of notes.entries()) {
      yield* Draw2D.Rect.add(`Note${i}`, { x: 0, y: Effect.map(song.position(), at => (at - note) * 400), width: 40, height: 10, fill: "green" })
    }
    yield* Node.connect(Seat.anyone.pressed(Frets.Green), ({ ago }) => Effect.flatMap(song.position(ago), at => {
      const note = notes.reduce((best, note) => Math.abs(note - at) < Math.abs(best - at) ? note : best)
      return late.update(all => [...all, at - note])
    }))
    return { late: late.get }
  })
}) {}

/** The same with a match that counts, for a room or a replay: what the player heard goes there with the press. */
export class Strum extends Message.player("Strum", { at: Schema.Finite }) {}
class Score extends Node.Service<Score>()("Score", {
  make: Effect.gen(function*() {
    const hits = yield* Node.state(0)
    yield* Node.connect(Player.anyone.told(Strum), ({ data: { at } }) => notes.some(note => Math.abs(note - at) < 0.045) ? hits.update(n => n + 1) : Effect.void)
    return { hits: hits.get }
  })
}) {}
const ScoreGame = Node.simulation(Score, { accepts: [Strum], players: 1 })
export class Judged extends Node.Service<Judged>()("Judged", {
  make: Effect.gen(function*() {
    const match = yield* Session.add("Match", ScoreGame), song = yield* Audio.Sound.add("Song", { clip: Asset.sound("/song.ogg") })
    yield* Node.connect(Seat.anyone.pressed(Frets.Green), ({ ago }) => Effect.flatMap(song.position(ago), at => Seat.of(Seat.first).tell(new Strum({ at }))))
    return { hits: Effect.map(match.read(score => score.hits), Option.getOrElse(() => 0)) }
  })
}) {}

// A cutscene that a voice leads ------------------------------------------------------------------------------------------

const lines = [{ from: 0, text: "" }, { from: 0.25, text: "Who is there?" }, { from: 1.5, text: "Come in." }] as const
export class Cutscene extends Node.Service<Cutscene>()("Cutscene", {
  make: Effect.gen(function*() {
    const voice = yield* Audio.Sound.add("Voice", { clip: Asset.sound("/door.ogg") }), open = yield* Node.state(false)
    const line = Effect.map(voice.position(), at => lines.findLast(({ from }) => from <= at)!.text)
    yield* UI.Label.add("Subtitle", { text: line })
    yield* Node.process(Effect.flatMap(voice.position(), at => at >= 1.5 ? open.set(true) : Effect.void))
    return { line, open: open.get, ended: voice.ended }
  })
}) {}

// A face that says it ----------------------------------------------------------------------------------------------------

/** How far the mouth is open, 50 times a second, as a tool took it from the recording. */
const mouth = Array.from({ length: 100 }, (_, i) => Math.abs(Math.sin(i / 3)))
export class Face extends Node.Service<Face>()("Face", {
  make: Effect.gen(function*() {
    const voice = yield* Audio.Sound.add("Voice", { clip: Asset.sound("/hello.ogg") })
    yield* Draw2D.Rect.add("Mouth", { x: 0, y: 0, width: 30, height: Effect.map(voice.position(), at => 2 + 20 * (mouth[Math.floor(at * 50)] ?? 0)), fill: "black" })
  })
}) {}

// Feral Frets: a match that leads, a deck of its own that follows it, and a tap test ---------------------------------------

export const music = Audio.bus("heard-music"), clicks = Audio.bus("heard-clicks")
/** Plays a song so that it is heard at the second that the match is at. */
export class Deck extends Context.Service<Deck, { readonly follow: (second: number) => Effect.Effect<void> }>()("HeardDeck") {
  static readonly live = (samples: Float32Array<ArrayBuffer>) => Layer.effect(Deck)(Effect.gen(function*() {
    const { context, input, heard } = yield* WebAudio.Device, out = yield* input(music)
    const buffer = context.createBuffer(1, samples.length, context.sampleRate)
    buffer.copyToChannel(samples, 0)
    /** At this second of the device the source is at this one of the song. */
    let source: AudioBufferSourceNode | undefined, from = { at: 0, song: 0, rate: 1 }
    const songAt = (at: number) => from.song + (at - from.at) * from.rate
    return {
      follow: second => Effect.map(heard(), now => {
        const off = second - songAt(now), soon = context.currentTime + 0.05
        if (!source || Math.abs(off) > 0.03 && now > from.at) {
          source?.stop(soon)
          from = { at: soon, song: second + soon - now, rate: 1 }
          source = new AudioBufferSourceNode(context, { buffer })
          source.connect(out)
          source.start(soon, Math.max(0, from.song))
        } else if (now > from.at) {
          const rate = 1 + Math.min(0.012, Math.max(-0.012, off * 2)), at = context.currentTime
          from = { at, song: songAt(at), rate }
          source.playbackRate.value = rate
        }
      })
    }
  }))
  static readonly silent = Layer.succeed(Deck)({ follow: () => Effect.void })
}
const every = 0.5
/** Clicks twice a second, and says how late a tap was for the click that the player heard. */
export class Metronome extends Context.Service<Metronome, {
  readonly ticking: Effect.Effect<never>
  readonly late: (ago: number) => Effect.Effect<number>
}>()("HeardMetronome") {
  static readonly live = Layer.effect(Metronome)(Effect.gen(function*() {
    const { context, input, heard } = yield* WebAudio.Device, out = yield* input(clicks)
    let next = 0
    return {
      ticking: Effect.forever(Effect.andThen(Effect.sync(() => {
        next = Math.max(next, Math.ceil(context.currentTime / every) * every)
        for (; next < context.currentTime + 0.1; next += every) {
          const tone = new OscillatorNode(context, { frequency: 1000 })
          tone.connect(out)
          tone.start(next)
          tone.stop(next + 0.02)
        }
      }), Effect.sleep("25 millis"))),
      late: ago => Effect.map(heard(ago), at => at - Math.round(at / every) * every)
    }
  }))
  static readonly silent = Layer.succeed(Metronome)({ ticking: Effect.never, late: ago => Effect.succeed(-ago) })
}
/** The match that leads: here only its time. */
class Race extends Node.Service<Race>()("Race", {
  make: Effect.gen(function*() {
    const second = yield* Node.state(0)
    yield* Node.process(Effect.flatMap(Node.delta, dt => second.update(at => at + dt)))
    return { second: second.get }
  })
}) {}
const RaceGame = Node.simulation(Race)
export class Stage extends Node.Service<Stage>()("Stage", {
  make: Effect.gen(function*() {
    const match = yield* Session.add("Match", RaceGame), deck = yield* Deck
    const second = Effect.map(match.read(race => race.second), Option.getOrElse(() => 0))
    // What the player sees is one tick behind the match, and so is what they hear.
    yield* Node.process(Effect.flatMap(Effect.zip(second, Node.delta), ([second, dt]) => deck.follow(second - dt)))
    return { second }
  })
}) {}
export class TapTest extends Node.Service<TapTest>()("TapTest", {
  make: Effect.gen(function*() {
    const metronome = yield* Metronome, taps = yield* Node.state<readonly number[]>([])
    yield* Node.fork(metronome.ticking)
    yield* Node.connect(Seat.anyone.pressed(Frets.Tap), ({ ago }) => Effect.flatMap(metronome.late(ago), late => taps.update(all => [...all, late])))
    return { taps: taps.get }
  })
}) {}
