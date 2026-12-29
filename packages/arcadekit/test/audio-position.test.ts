/** Where a sound is as it is heard, on the silent device: its time is that of the ticks, so each place is one exact number. */
import { Effect, Layer } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Mode, Node, Seat, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { Browser, Canvas } from "arcadekit/browser"
import { UI } from "arcadekit/ui"
import { Story } from "arcadekit/testing"
import { Cutscene, Deck, Face, Frets as Guitar, Highway, Judged, Metronome, Stage, TapTest } from "./fixtures/audio/heard.ts"

const clip = Asset.sound("/song.ogg"), dt = 1 / 60
const Frets = Input.actions("Frets", { Green: Input.button() })
type Story = { readonly tick: (ticks?: number) => Effect.Effect<void>; readonly press: (ago?: number) => Effect.Effect<void> }
type Song = { readonly position: (ago?: number) => Node.Reading<number> }
/** Something that a test changes while the page runs. */
const box = <A>(value: A) => {
  const held = { now: value }
  return Object.assign(held, { get: Effect.sync(() => held.now) })
}
/** Run a page with one song, and ask where that is. */
const run = async (
  make: Effect.Effect<Song, never, any>, test: (story: Story, at: Effect.Effect<number>, pressed: readonly number[]) => Effect.Effect<void>,
  settings: Audio.SilentSettings = {}
) => {
  const pressed: number[] = []
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.gen(function*() {
      const song = yield* make as Effect.Effect<Song, never, Audio.Mixer | Node.Making>
      yield* Node.connect(Seat.anyone.pressed(Frets.Green), ({ ago }) => Effect.map(song.position(ago), at => void pressed.push(at)))
      return { at: song.position() }
    })
  }) {}
  await Effect.runPromise(Effect.gen(function*() {
    const story = yield* Story.run(Browser.node(Page, h => h.div()))
    yield* test({ tick: story.tick, press: ago => story.press(0, Frets.Green, ago) } as Story, story.read(page => page.at), pressed)
  }).pipe(Effect.scoped, Effect.provide([Audio.silent({ length: "10 seconds", ...settings }), Input.layer(Input.bind(Frets, { Green: [Input.key("KeyA")] }))])) as Effect.Effect<void>)
}

describe("where a sound is", () => {
  it("goes with the ticks from its first sample, and a press asks for the moment that it went down", () => run(
    Audio.Sound.add("Song", { clip }), (story, at, pressed) => Effect.gen(function*() {
      yield* story.tick()
      const start = yield* at
      yield* story.tick(30)
      expect((yield* at) - start).toBeCloseTo(0.5, 9)
      yield* story.press(0.004)
      yield* story.press(-0.004)
      yield* story.press()
      expect(pressed.map(place => place - start)).toEqual([
        expect.closeTo(31 * dt - 0.004, 3), expect.closeTo(33 * dt + 0.004, 3), expect.closeTo(35 * dt, 9)
      ])
    })
  ))

  it("is late by the speaker, also at each change of the speed and when it is held", async () => {
    const rate = box(1), playing = box(true), late = 6 * dt
    await run(Audio.Sound.add("Song", { clip, rate: rate.get, playing: playing.get }), (story, at) => Effect.gen(function*() {
      const heard: number[] = [], tick = (times: number) => Effect.repeat(Effect.andThen(story.tick(), Effect.map(at, at => void heard.push(at / dt))), { times: times - 1 })
      yield* tick(11)
      rate.now = 2
      yield* tick(10)
      playing.now = false
      yield* tick(10)
      playing.now = true
      yield* tick(10)
      // Told in the 12th, the 22nd and the 32nd tick, and heard six ticks later each time.
      const expected = heard.map((_, i) => {
        const played = i - 6
        return played < 0 ? 0 : played < 11 ? played : played < 21 ? 11 + 2 * (played - 11) : played < 31 ? 31 : 31 + 2 * (played - 31)
      })
      expect(heard).toEqual(expected.map(place => expect.closeTo(place, 6)))
    }), { latency: late * 1000 })
  })

  it("goes on in silence, starts over in a loop, and stops at the end of its clip", async () => {
    const gain = box(1)
    await run(Audio.Sound.add("Song", { clip, loop: true, gain: gain.get }), (story, at) => Effect.gen(function*() {
      yield* story.tick(31)
      gain.now = 0
      yield* story.tick(60)
      expect(yield* at).toBeCloseTo(0.5, 9)
    }), { length: "1 second" })
    await run(Audio.Sound.add("Song", { clip }), (story, at) => Effect.gen(function*() {
      yield* story.tick(200)
      expect(yield* at).toBe(1)
    }), { length: "1 second" })
  })

  it("reaches the end of its clip also when that is heard after `ended`, and no other sound plays", async () => {
    await run(Audio.Sound.add("Song", { clip }), (story, at) => Effect.gen(function*() {
      yield* story.tick(63)
      expect(yield* at).toBeLessThan(1)
      yield* story.tick(5)
      expect(yield* at).toBe(1)
    }), { length: "1 second", latency: "50 millis" })
  })

  it("does not go back when the last layer in step is held", async () => {
    const playing = box(true), places: number[] = []
    await run(Effect.gen(function*() {
      yield* Audio.inStep()
      const song = yield* Audio.Sound.add("Band", { clip, loop: true, playing: playing.get })
      yield* Node.process(Effect.map(song.position(), at => void places.push(at)))
      return song
    }), story => Effect.gen(function*() {
      yield* story.tick(30)
      playing.now = false
      yield* story.tick(10)
      const steps = places.slice(1).map((at, i) => at - places[i]!)
      expect(Math.min(...steps)).toBeGreaterThanOrEqual(0)
      expect(steps.slice(-5)).toEqual([0, 0, 0, 0, 0])
    }))
  })

  it("is 0 while the device is locked, and stands still while the page is hidden", async () => {
    const state = box<Audio.State>("locked")
    await run(Audio.Sound.add("Song", { clip }), (story, at) => Effect.gen(function*() {
      yield* story.tick(20)
      expect(yield* at).toBe(0)
      state.now = "running"
      yield* story.tick(20)
      const before = yield* at
      expect(before).toBeGreaterThan(0.3)
      state.now = "hidden"
      yield* story.tick(20)
      expect(yield* at).toBeCloseTo(before, 9)
    }), { state: () => state.now })
  })

  it("of layers in step is one place, also of one that is not heard, and one that has gone stands still", async () => {
    const on = box(true), places: number[][] = []
    await run(Effect.gen(function*() {
      yield* Audio.inStep({ rate: 0.5 })
      const all = [yield* Audio.Sound.add("Band", { clip }), yield* Audio.Sound.add("Guitar", { clip, playing: false }), yield* Audio.Sound.add("Voice", { clip, gain: 0 })]
      yield* Node.process(Effect.map(Effect.all(all.map(it => it.position())), at => void places.push(at)))
      return all[0]!
    }), (story, at) => Effect.gen(function*() {
      // All of them start in the tick after the last one is loaded.
      yield* story.tick(62)
      expect(yield* at).toBeCloseTo(0.5, 9)
      expect(places.at(-1)).toEqual([expect.closeTo(0.5, 9), expect.closeTo(0.5, 9), expect.closeTo(0.5, 9)])
    }))
    let solo: Song | undefined
    await run(Effect.gen(function*() {
      const phase = yield* Mode.make<{ On: void; Off: void }>()("Phase", "On", () => ({
        On: Effect.map(Audio.Sound.add("Solo", { clip }), song => { solo = song }), Off: Effect.void
      }))
      // The clock of the device goes on for another one.
      yield* Audio.Sound.add("Wind", { clip, loop: true })
      yield* Node.process(Effect.suspend(() => on.now ? Effect.void : phase.go("Off")))
      return { position: ago => Effect.suspend(() => solo?.position(ago) ?? Effect.succeed(-1)) }
    }), (story, at) => Effect.gen(function*() {
      yield* story.tick(31)
      expect(yield* at).toBeCloseTo(0.5, 9)
      on.now = false
      yield* story.tick(30)
      expect(yield* at).toBeCloseTo(0.5, 1)
    }))
  })

  it("is longer ago for a node whose time goes slowly", async () => {
    const pressed: number[] = []
    let song: Song
    class Slow extends Node.Service<Slow>()("Slow", {
      make: Effect.gen(function*() {
        yield* Node.timeScale(0.5)
        yield* Node.connect(Seat.anyone.pressed(Frets.Green), ({ ago }) => Effect.map(song.position(ago), at => void pressed.push(ago, at)))
      })
    }) {}
    await run(Effect.gen(function*() {
      song = yield* Audio.Sound.add("Song", { clip })
      yield* Slow.add("Slow")
      return song
    }), story => Effect.gen(function*() {
      yield* story.tick(31)
      yield* story.press(0.008)
      expect(pressed).toEqual([expect.closeTo(0.004, 3), expect.closeTo(31 * dt - 0.008, 3)])
    }))
  })
})

describe("a press just after a change", () => {
  type Knobs = { readonly rate: { now: number }; readonly playing: { now: boolean } }
  // The key went down 30 ms before the end of the tick, and so before the change. `sum` is the place at the end less that.
  const cases = [
    { name: "a loop that has just started over", ticks: 60, loop: true, act: () => {}, at: 61 * dt - 0.03, sum: 61 * dt - 1 - 0.03 },
    { name: "a speed that has just doubled", ticks: 30, loop: false, act: (it: Knobs) => { it.rate.now = 2 }, at: 31 * dt - 0.03, sum: 32 * dt - 0.06 },
    { name: "a sound that was just held", ticks: 30, loop: false, act: (it: Knobs) => { it.playing.now = false }, at: 31 * dt - 0.03, sum: 30 * dt - 0.03 }
  ]
  it.each(cases)("$name", ({ ticks, loop, act, at, sum }) => {
    const rate = box(1), playing = box(true), asked: { readonly at: number; readonly sum: number }[] = []
    return run(Effect.gen(function*() {
      const song = yield* Audio.Sound.add("Song", { clip, loop, rate: rate.get, playing: playing.get })
      yield* Node.connect(Seat.anyone.pressed(Frets.Green), ({ ago }) => Effect.map(Effect.all([song.position(ago), song.position()]), ([at, end]) =>
        void asked.push({ at, sum: end - ago * rate.now })))
      return song
    }), story => Effect.gen(function*() {
      yield* story.tick(ticks)
      act({ rate, playing })
      yield* story.tick()
      yield* story.press(0.03)
      expect(asked).toEqual([{ at: expect.closeTo(at, 3), sum: expect.closeTo(sum, 3) }])
      expect(Math.abs(asked[0]!.at - asked[0]!.sum)).toBeGreaterThan(0.01)
    }), { length: "1 second" })
  })
})

describe("who can ask", () => {
  it("is refused in a game, also before the clip is loaded, and for an `ago` that is no number", async () => {
    let position: Song["position"] | undefined
    const failures: string[] = []
    class Race extends Node.Service<Race>()("Race", {
      make: Node.process(Effect.suspend(() => Effect.catchDefect(Effect.asVoid(position!()), defect => Effect.sync(() => void failures.push(String(defect))))))
    }) {}
    const RaceGame = Node.simulation(Race)
    await run(Effect.gen(function*() {
      const song = yield* Audio.Sound.add("Song", { clip })
      position = song.position
      yield* Session.add("Match", RaceGame)
      return song
    }), (story, at) => Effect.gen(function*() {
      yield* story.tick(2)
      expect(failures[0]).toContain("is part of a game, and only a page can do this")
      expect(yield* at).toBeCloseTo(dt, 9)
      expect(() => Effect.runSync(position!(NaN) as Effect.Effect<number>)).toThrow()
    }))
  })
})

describe("what a game does with it", () => {
  const keys = Input.layer(Input.bind(Guitar, { Green: [Input.key("KeyA")], Tap: [Input.key("KeyT")] }), UI.DefaultKeys)
  // Each page has a device of its own, or the first one would move the time of the second.
  const services = () => Layer.mergeAll(Audio.silent({ length: "4 seconds" }), Deck.silent, Metronome.silent, Canvas.layer, keys)
  const size = [400, 400] as const
  const shapes = (nodes: readonly unknown[]): any[] => nodes.flatMap((node: any) => node.children ? shapes(node.children) : [node])

  it("judges a note by what was heard at the press, on the page and in a match", () => Effect.runPromise(Effect.gen(function*() {
    const view = Browser.surface(Highway, { size }), story = yield* Story.run(view)
    // The song starts at the end of the first tick, so the press is heard one tick after the note, and was 6 ms after it.
    yield* story.tick(31)
    yield* story.press(0, Guitar.Green, dt - 0.006)
    expect(yield* story.read(page => page.late)).toEqual([expect.closeTo(0.006, 3)])
  }).pipe(Effect.scoped, Effect.provide(services()), Effect.andThen(Effect.gen(function*() {
    const other = yield* Story.run(Browser.node(Judged, h => h.div()))
    yield* other.tick(30)
    yield* other.press(0, Guitar.Green)
    yield* other.tick(12)
    yield* other.press(0, Guitar.Green)
    yield* other.tick()
    expect(yield* other.read(page => page.hits)).toBe(1)
  }).pipe(Effect.scoped, Effect.provide(services())))) as Effect.Effect<void>))

  it("draws a note, a subtitle and a mouth by what is heard", () => Effect.runPromise(Effect.gen(function*() {
    const highway = Browser.surface(Highway, { size }), story = yield* Story.run(highway)
    yield* story.tick(16)
    expect(shapes(story.paint(highway)).filter(it => it._tag === "Rect").map(it => it.y)).toEqual([-100, -300, -500].map(y => expect.closeTo(y, 6)))
  }).pipe(Effect.scoped, Effect.provide(services()), Effect.andThen(Effect.gen(function*() {
    const scene = Browser.surface(Cutscene, { size }), cut = yield* Story.run(scene)
    yield* cut.tick(10)
    expect(yield* cut.read(page => Effect.all([page.line, page.open]))).toEqual(["", false])
    yield* cut.tick(7)
    expect(yield* cut.read(page => page.line)).toBe("Who is there?")
    expect((yield* cut.ui(scene).all).map(it => it.name)).toEqual(["Who is there?"])
    yield* cut.tick(80)
    expect(yield* cut.read(page => Effect.all([page.line, page.open]))).toEqual(["Come in.", true])
  }).pipe(Effect.scoped, Effect.provide(services()))), Effect.andThen(Effect.gen(function*() {
    const face = Browser.surface(Face, { size }), says = yield* Story.run(face), mouths: number[] = []
    for (let i = 0; i < 20; i++) {
      yield* says.tick()
      mouths.push(shapes(says.paint(face)).find(it => it._tag === "Rect").height)
    }
    expect(new Set(mouths).size).toBeGreaterThan(10)
  }).pipe(Effect.scoped, Effect.provide(services())))) as Effect.Effect<void>))

  it("runs with the stand-ins of a game that has nodes of its own", () => Effect.runPromise(Effect.gen(function*() {
    const stage = yield* Story.run(Browser.node(Stage, h => h.div())), tap = yield* Story.run(Browser.node(TapTest, h => h.div()))
    yield* stage.tick(30)
    yield* tap.press(0, Guitar.Tap, 0.01)
    expect(yield* tap.read(page => page.taps)).toEqual([expect.closeTo(-0.01, 3)])
  }).pipe(Effect.scoped, Effect.provide(services())) as Effect.Effect<void>))
})
