/** What the design promises about voices, buses and a locked device, on the silent device and its exact time. */
import { Effect } from "effect"
import { expect, it } from "vitest"
import { Mode, Node, Node2D } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import * as Audio from "./audio/Audio.ts"

const sound = (name: string) => Asset.sound(`/${name}.ogg`), nameOf = (url: string) => url.slice(1, -4)
type State = Audio.Stats["state"]
/** Run a page and collect what the device is told. A clip lasts one second. */
const page = (make: Effect.Effect<unknown, never, any>, test: (tick: (n?: number) => Effect.Effect<void>, heard: Audio.Trace[]) => Effect.Effect<void>, settings: Audio.SilentSettings = {}) => {
  class Page extends Node.Service<Page>()("Page", { make: Effect.asVoid(make) as Effect.Effect<void, never, Audio.Mixer> }) {}
  const heard: Audio.Trace[] = []
  return Effect.runPromise(Effect.gen(function*() {
    const story = yield* Story.run(Browser.node(Page, h => h.div()))
    yield* test((n = 1) => Effect.orDie(Effect.repeat(story.tick(), { times: n - 1 })) as Effect.Effect<void>, heard)
  }).pipe(Effect.scoped, Effect.provide(Audio.silent({ ...settings, trace: event => void heard.push(event) }))) as Effect.Effect<void>)
}
const starts = (heard: readonly Audio.Trace[], name: string) => heard.flatMap(it => it._tag === "Start" && nameOf(it.url) === name ? [it] : [])
const told = (heard: readonly Audio.Trace[]) => heard.flatMap(it => it._tag === "Start" || it._tag === "Stop" ? [`${nameOf(it.url)} ${it._tag}`] : [])
const levels = (heard: readonly Audio.Trace[], bus: string) => heard.flatMap(it => it._tag === "Bus" && it.bus === bus ? [[it.gain, it.lowpass]] : [])

it("gives a voice to what matters more, and it comes back where it would be", async () => {
  const boom = Effect.gen(function*() {
    const now = yield* Node.signal()
    yield* Audio.Sound.add("Hum", { clip: sound("hum"), loop: true })
    yield* Node.after("500 millis", now.emit())
    yield* Audio.cue(now, sound("boom"), { priority: 1 })
  })
  await page(boom, (tick, heard) => Effect.gen(function*() {
    yield* tick(150)
    expect(told(heard)).toEqual(["hum Start", "hum Stop", "boom Start", "hum Start"])
    const [first, again] = starts(heard, "hum")
    // A loop of one second, so its place is the time since it began.
    expect(again!.offset).toBeCloseTo((again!.at - first!.at) % 1, 5)
    expect(again!.at).toBeGreaterThan(1.4)
  }), { maxVoices: 1 })
})

it("takes no voice for what is too far away, and goes on without one", async () => {
  let x = 0
  const far = Effect.gen(function*() {
    yield* Node2D.bind(Effect.sync(() => ({ x, y: 0 })))
    yield* Audio.ears2D
    yield* Node.box("Source", Node2D.bind(Effect.sync(() => ({ x, y: 0 }))), Audio.Sound.add("Hum", { clip: sound("hum"), loop: true, from: Audio.point2D({ near: 100, far: 500 }) }))
  })
  await page(far, (tick, heard) => Effect.gen(function*() {
    yield* tick(10)
    x = 500
    yield* tick(24)
    expect(told(heard)).toEqual(["hum Start", "hum Stop"])
    x = 300
    yield* tick(5)
    const [first, again] = starts(heard, "hum")
    expect(again!.offset).toBeCloseTo((again!.at - first!.at) % 1, 5)
    // Two thirds of the way are not used up yet, and it is three times as far as `near`.
    expect(again!.look).toEqual({ near: 1 / 3 * (200 / 400), pan: 1, lowpass: undefined })
  }))
})

it("multiplies what nodes make of a bus, takes the lowest filter, and undoes both", async () => {
  const music = Audio.bus("music", { gain: 0.5 })
  let menu = false
  const mixing = Effect.gen(function*() {
    yield* Audio.mix(music, { gain: 0.5 })
    const phase = yield* Mode.make<{ Play: void; Menu: void }>()("Phase", "Play", () => ({
      Play: Effect.void, Menu: Effect.andThen(Audio.mix(music, { gain: 0.1, lowpass: 900 }), Audio.mix(music, { lowpass: 500 }))
    }))
    yield* Node.process(Effect.suspend(() => Effect.flatMap(phase.now, now => now === (menu ? "Menu" : "Play") ? Effect.void : phase.go(menu ? "Menu" : "Play"))))
  })
  await page(mixing, (tick, heard) => Effect.gen(function*() {
    yield* tick(3)
    expect(levels(heard, "music").at(-1)).toEqual([0.25, undefined])
    menu = true
    yield* tick(3)
    expect(levels(heard, "music").at(-1)).toEqual([0.025, 500])
    menu = false
    yield* tick(3)
    expect(levels(heard, "music").at(-1)).toEqual([0.25, undefined])
  }))
})

it("tells the end of a sound, also of one that cannot be heard", async () => {
  const ends: string[] = []
  const ending = Effect.forEach([1, 0], gain => Effect.gen(function*() {
    const { ended } = yield* Audio.Sound.add(`Voice ${gain}`, { clip: sound("voice"), gain })
    yield* Node.connect(ended, () => Effect.sync(() => void ends.push(`gain ${gain}`)))
  }))
  await page(ending, (tick, heard) => Effect.gen(function*() {
    yield* tick(55)
    expect(ends).toEqual([])
    yield* tick(10)
    expect(ends).toEqual(["gain 1", "gain 0"])
    expect(starts(heard, "voice")).toHaveLength(1)
  }))
})

it("holds what goes on and drops what happens while the device is locked", async () => {
  let state: State = "locked"
  const both = Effect.gen(function*() {
    const now = yield* Node.signal()
    yield* Audio.Sound.add("Voice", { clip: sound("voice") })
    yield* Node.after("500 millis", now.emit())
    yield* Node.after("1900 millis", now.emit())
    yield* Audio.cue(now, sound("bell"))
  })
  await page(both, (tick, heard) => Effect.gen(function*() {
    yield* tick(120)
    state = "running"
    yield* tick(30)
    // The first bell is a second and a half too late, and the second one a tenth.
    expect(starts(heard, "bell")).toHaveLength(1)
    expect(starts(heard, "voice").map(it => it.offset)).toEqual([0])
  }), { state: () => state })
})
