/** What a game may say about Web Audio nodes of its own. A line under `@ts-expect-error` that starts to compile fails the type check. */
import { Effect, Layer } from "effect"
import { Node, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { Browser, WebAudio } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { Deck, Metronome, music, Stage } from "./fixtures/audio/frets.ts"

const run = (page: Effect.Effect<unknown, never>) => page, view = Browser.node(Stage, h => h.main())

// In a browser the layer provides the device as a page sees it and as Web Audio sees it.
const game = Layer.mergeAll(Deck.live([new Float32Array(1)]), Metronome.live)
const device = Layer.provide(WebAudio.layer(), Asset.layer())
run(Browser.run(view, document.body).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(game, device)), Effect.orDie))

// A test has no browser, so it names the silent device and the stand-ins of the game.
const story = Story.run(view).pipe(Effect.scoped, Effect.orDie)
run(story.pipe(Effect.provide([Audio.silent(), Deck.silent, Metronome.silent])))
// @ts-expect-error There is no `WebAudio.Device` without a browser, so the real deck cannot be in such a test.
run(story.pipe(Effect.provide([Audio.silent(), Deck.live([]), Metronome.silent])))
// @ts-expect-error Nor can the real metronome.
run(story.pipe(Effect.provide(Layer.provideMerge(game, Audio.silent()))))

export const own = Effect.gen(function*() {
  const { context, input, heard } = yield* WebAudio.Device
  const late: number = context.currentTime - (yield* heard(0.004))
  // @ts-expect-error The browser is asked each time, so it is an Effect and no number.
  void (heard() - late)
  const out: AudioNode = yield* input(music), all = yield* input(Audio.master)
  new OscillatorNode(context).connect(out).connect(all)
  // @ts-expect-error A bus is a constant, so its name cannot be misspelt.
  yield* input("music")
  // The context is the one of a browser, so a voice chat or a video can be a source.
  return (stream: MediaStream) => context.createMediaStreamSource(stream).connect(out)
})

// A node asks for one in what it forks, and has it for as long as it is there.
class Synth extends Node.Service<Synth>()("Synth", {
  make: Node.fork(Effect.andThen(Effect.flatMap(WebAudio.Device, ({ input }) => input(music)), Effect.never))
}) {}
const synth = Story.run(Browser.node(Synth, h => h.main())).pipe(Effect.scoped, Effect.orDie)
// @ts-expect-error It needs the device of a browser too, so a test runs it there or behind a service.
run(synth.pipe(Effect.provide(Audio.silent())))

// In its `make` it has one too. The scope there is the one of the page, and the device ends it with the node.
class Beeper extends Node.Service<Beeper>()("Beeper", {
  make: Effect.gen(function*() {
    const { context, input } = yield* WebAudio.Device, out = yield* input(music)
    yield* Node.connect(yield* Node.signal<number>(), frequency => Effect.sync(() => new OscillatorNode(context, { frequency }).connect(out)))
  })
}) {}
run(Browser.run(Browser.node(Beeper, h => h.main()), document.body).pipe(Effect.scoped, Effect.provide(device), Effect.orDie))

// A game makes no sound, so a server needs no device.
class Loud extends Node.Service<Loud>()("Loud", { make: Node.fork(Effect.flatMap(WebAudio.Device, ({ input }) => Effect.scoped(input(music)))) }) {}
// @ts-expect-error Only a page forks.
export const loud = Session.run(Node.simulation(Loud))
