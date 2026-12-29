/** How a game tests a page whose services have Web Audio nodes of their own: with their stand-ins, on the silent device. */
import { Effect, Layer } from "effect"
import { expect, it } from "vitest"
import { Audio } from "arcadekit/audio"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { Deck, Metronome, Stage } from "./fixtures/audio/frets.ts"

it("a page is told apart from the nodes of its game: the test hears what it asks of the deck and of the bus", async () => {
  const told: string[] = [], heard: Audio.Trace[] = []
  const deck = Layer.succeed(Deck)({
    follow: (seconds, rate) => Effect.sync(() => void told.push(`follow ${seconds} at ${rate}`)), hold: Effect.sync(() => void told.push("hold"))
  })
  await Effect.runPromise(Effect.gen(function*() {
    const story = yield* Story.run(Browser.node(Stage, h => h.div()))
    yield* story.tick(10)
    expect(told).toEqual([])
    // The count-in is 300 ms, which is 18 ticks.
    yield* story.tick(15)
    expect(told).toEqual(["follow 0 at 1"])
    // The volume is a mix of the bus, so it needs no deck to be tested.
    expect(heard).toEqual([{ _tag: "Bus", bus: "music", gain: 0.4, lowpass: undefined, sends: {}, fade: 0 }])
  }).pipe(Effect.scoped, Effect.provide([Audio.silent({ trace: event => void heard.push(event) }), deck, Metronome.silent])))
})
