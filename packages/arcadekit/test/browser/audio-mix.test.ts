/** Buses and layers on the device of the browser, heard sample by sample. */
import { expect, it } from "@effect/vitest"
import { Effect, Layer, type Scope } from "effect"
import { userEvent } from "vitest/browser"
import { Mode, Node } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser } from "arcadekit/browser"
import * as Audio from "../../dist/internal/audio/Audio.js"
import * as WebAudio from "../../dist/internal/audio/WebAudio.js"
import { noise, recorded, wav } from "../fixtures/audio/recorded.ts"

type Output = Effect.Success<typeof recorded>
const content = noise(24_000), clip = Asset.sound("/noise.wav"), impulse = Asset.sound("/hall.wav")
const flat = Asset.sound("/flat.wav"), high = Asset.sound("/high.wav"), pip = Asset.sound("/pip.wav")
const tone = (rate: number, hertz: number, seconds: number) =>
  Int16Array.from({ length: Math.round(rate * seconds) }, (_, i) => 32767 * Math.sin(2 * Math.PI * hertz * i / rate))
/** One reflection, 100 ms after the sound. */
const reflection = (rate: number) => {
  const samples = new Int16Array(rate / 10 + 1)
  samples[rate / 10] = 32767
  return samples
}
const files: Readonly<Record<string, (rate: number) => Int16Array>> = {
  "/noise.wav": () => content, "/hall.wav": reflection, "/flat.wav": rate => new Int16Array(rate / 10).fill(32767),
  "/high.wav": rate => tone(rate, 8000, 0.1), "/pip.wav": rate => tone(rate, 1000, 0.02)
}
const box = <A>(value: A) => {
  const held = { now: value }
  return Object.assign(held, { get: Effect.sync(() => held.now) })
}
/** Be in the mode that a test wants. Going to the one that it is in would start that over. */
const going = <M extends string>(phase: { readonly now: Effect.Effect<M>; readonly go: (mode: any) => Effect.Effect<void> }, to: () => M) =>
  Node.process(Effect.flatMap(phase.now, now => now === to() ? Effect.void : phase.go(to())))
/** Run a page on a device that is recorded and unlocked. */
const heard = (
  make: Effect.Effect<unknown, never, any>, test: (output: Output) => Effect.Effect<unknown, never, Audio.Mixer | Scope.Scope>,
  { missing = () => false, ...settings }: WebAudio.Settings & { readonly missing?: (url: string) => boolean } = {}
) => Effect.gen(function*() {
  const output = yield* recorded, { context } = output
  class Page extends Node.Service<Page>()("Page", { make: Effect.asVoid(make) as Effect.Effect<void, never, Audio.Mixer> }) {}
  yield* Effect.gen(function*() {
    yield* Effect.promise(() => userEvent.click(document.body))
    const target = document.body.appendChild(document.createElement("div"))
    yield* Effect.addFinalizer(() => Effect.sync(() => target.remove()))
    yield* Effect.forkScoped(Browser.run(Browser.node(Page, h => h.div()), target))
    yield* test(output)
  }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(WebAudio.layer({ context, ...settings }), Asset.layer({
    maxEntries: 0, fetch: async url => missing(String(url)) ? new Response("", { status: 404 }) : new Response(wav(files[String(url)]!(context.sampleRate), context.sampleRate))
  }))))
}) as Effect.Effect<void, never, Scope.Scope>

/** What a convolver leaves behind by rounding is far below this, and so is anything that a player could hear. */
const silent = 1e-6
const loudest = (side: readonly number[], from = 0, to = side.length) => side.slice(from, to).reduce((most, x) => Math.max(most, Math.abs(x)), 0)
const first = (side: readonly number[], from = 0) => side.findIndex((x, i) => i >= from && Math.abs(x) > 1e-4)
const jump = (side: readonly number[]) => side.reduce((most, x, i) => i ? Math.max(most, Math.abs(x - side[i - 1]!)) : 0, 0)
/** Loudness of one stretch after another, each 10 ms long. */
const levels = (side: readonly number[]) => Array.from({ length: Math.floor(side.length / 480) }, (_, i) =>
  Math.sqrt(side.slice(i * 480, (i + 1) * 480).reduce((sum, x) => sum + x * x, 0) / 480))
/** How many samples of the two sides differ in a stretch. */
const apart = ({ left, right }: Output, from: number, to = Math.min(left.length, right.length)) =>
  left.slice(from, to).filter((x, i) => Math.abs(x - right[from + i]!) > 1e-3).length

it.live("a bus without effects passes every sample unchanged, and an open filter joins it without a gap", () => {
  const music = Audio.bus("music"), lowpass = box<number | undefined>(undefined)
  return heard(Effect.gen(function*() {
    yield* Audio.Sound.add("Noise", { clip, loop: true, pan: -1, bus: music })
    yield* Audio.mix(music, { lowpass: lowpass.get, fade: "200 millis" })
  }), ({ left }) => Effect.gen(function*() {
    yield* Effect.sleep(700)
    const before = left.length, start = first(left)
    lowpass.now = 100_000
    yield* Effect.sleep(400)
    const wrong = left.slice(start).flatMap((x, i) => Math.abs(x - content[i % content.length]! / 32768) > 1e-3 ? [start + i] : [])
    expect(before - start).toBeGreaterThan(content.length)
    expect(wrong.filter(i => i < before)).toEqual([])
    // The device may render one block between the two calls that put the filter in.
    expect(wrong.length).toBeLessThanOrEqual(128)
  }))
})

it.live("a menu muffles and quietens a bus little by little, and leaves it as it was, sample for sample", () => {
  const music = Audio.bus("music"), open = box(false)
  return heard(Effect.gen(function*() {
    yield* Audio.Sound.add("High", { clip: high, loop: true, pan: -1, bus: music })
    const phase = yield* Mode.make<{ Play: void; Menu: void }>()("Phase", "Play", () => ({
      Play: Effect.void, Menu: Audio.mix(music, { lowpass: 500, gain: 0.8, fade: "400 millis" })
    }))
    yield* going(phase, () => open.now ? "Menu" : "Play")
  }), ({ left }) => Effect.gen(function*() {
    yield* Effect.sleep(400)
    const from = left.length
    expect(loudest(left, from - 4800)).toBeGreaterThan(0.9)
    open.now = true
    yield* Effect.sleep(700)
    expect(loudest(left, left.length - 4800)).toBeLessThan(0.02)
    // No stretch of 10 ms is much quieter than the one before it.
    const fade = levels(left.slice(from - 2400))
    expect(Math.max(...fade.slice(1).map((level, i) => fade[i]! - level))).toBeLessThan(0.15)
    open.now = false
    yield* Effect.sleep(700)
    expect(loudest(left, left.length - 4800)).toBeGreaterThan(0.9)
  }))
})

it.live("a mix without a fade is there when the sounds of its tick start, and does not click", () => {
  const music = Audio.bus("music"), mode = box("None")
  return heard(Effect.gen(function*() {
    yield* Audio.Sound.add("Beside", { clip: flat, loop: true, pan: 1, bus: music })
    const phase = yield* Mode.make<{ None: void; Quiet: void; Same: void }>()("Phase", "None", () => ({
      None: Effect.void,
      Quiet: Effect.andThen(Audio.mix(music, { gain: 0.25 }), Audio.Sound.add("New", { clip: flat, loop: true, pan: -1, bus: music })),
      Same: Audio.mix(music, { gain: 0.25 })
    }))
    yield* going(phase, () => mode.now as "None")
  }), ({ left, right }) => Effect.gen(function*() {
    yield* Effect.sleep(300)
    mode.now = "Quiet"
    yield* Effect.sleep(300)
    const start = first(left)
    expect(start).toBeGreaterThan(-1)
    // Not one sample of the new one is louder than that.
    expect(loudest(left)).toBeCloseTo(0.25, 3)
    expect(right.at(-1)).toBeCloseTo(0.25, 3)
    // The next mode asks for the same, and nothing is heard between them.
    const from = right.length
    mode.now = "Same"
    yield* Effect.sleep(300)
    expect(loudest(right, from)).toBeCloseTo(0.25, 3)
    expect(Math.min(...right.slice(from))).toBeCloseTo(0.25, 3)
    expect(jump(right.slice(first(right) + 1))).toBeLessThan(0.02)
  }))
})

it.live("a gain, a filter and a send that a page moves on each tick do not click", () => {
  const side = Audio.bus("side"), music = Audio.bus("music"), send = box(0.2)
  return heard(Effect.gen(function*() {
    yield* Audio.Sound.add("Flat", { clip: flat, loop: true, pan: -1, bus: music })
    yield* Audio.mix(music, { sends: [{ to: side, gain: send.get }], gain: Effect.map(send.get, send => 1 - send / 2), fade: "150 millis" })
  }), ({ left }) => Effect.gen(function*() {
    yield* Effect.sleep(300)
    const from = left.length
    // Far enough into each fade that its first value is a jump away.
    for (let i = 0; i < 30; i++) {
      send.now = i % 2 ? 1 : 0.2
      yield* Effect.sleep(90 + i % 7)
    }
    expect(jump(left.slice(from))).toBeLessThan(0.05)
    send.now = 0
    yield* Effect.sleep(300)
    expect(left.at(-1)).toBeCloseTo(1, 3)
  }))
}, 20_000)

it.live("two buses share one echo, which is behind their gain and their filter, and is tried again when it cannot be loaded", () => {
  const hall = Audio.bus("hall", { reverb: { impulse } }), steps = Audio.bus("steps", { sends: [{ to: hall, gain: 1 }] })
  const voices = Audio.bus("voices", { sends: [{ to: hall, gain: 1 }] }), mix = box<Audio.MixProps>({})
  const shots = { steps: box(false), voices: box(false) }
  let missing = true
  return heard(Effect.gen(function*() {
    for (const [name, bus, pan] of [["steps", steps, -1], ["voices", voices, 1]] as const) {
      const now = yield* Node.signal(), shot = shots[name]
      yield* Audio.cue(now, pip, () => ({ bus, pan }))
      yield* Node.process(Effect.suspend(() => {
        if (!shot.now) return Effect.void
        shot.now = false
        return now.emit()
      }))
    }
    yield* Audio.mix(steps, {
      gain: Effect.sync(() => mix.now.gain as number ?? 1), lowpass: Effect.sync(() => mix.now.lowpass as number | undefined)
    })
  }), ({ context, left, right }) => Effect.gen(function*() {
    /** Peak of the sound and of its echo on the side that it is played on, and of anything on the other one. */
    const hear = (name: "steps" | "voices") => Effect.gen(function*() {
      const [side, other] = name === "steps" ? [left, right] : [right, left], from = side.length
      shots[name].now = true
      yield* Effect.sleep(450)
      const start = side.findIndex((x, i) => i >= from && Math.abs(x) > silent), across = loudest(other, from)
      if (start < 0) return { sound: 0, echo: 0, across }
      const at = (ms: number) => start + Math.round(context.sampleRate * ms / 1000)
      return { sound: loudest(side, start, at(25)), echo: loudest(side, at(90), at(130)), across }
    })
    yield* Effect.sleep(200)
    const early = yield* hear("steps")
    expect(early.sound).toBeGreaterThan(0.9)
    expect(early.echo).toBeLessThan(silent)
    // The next shot on the bus asks for it once more.
    missing = false
    yield* hear("steps")
    for (const name of ["steps", "voices"] as const) {
      const { sound, echo, across } = yield* hear(name)
      expect(sound).toBeCloseTo(early.sound, 2)
      expect(echo).toBeGreaterThan(0.01)
      expect(across).toBeLessThan(silent)
    }
    mix.now = { lowpass: 20 }
    yield* Effect.sleep(100)
    const muffled = yield* hear("steps")
    expect(muffled.sound).toBeLessThan(0.1)
    expect(muffled.echo).toBeLessThan(0.005)
    mix.now = { gain: 0 }
    yield* Effect.sleep(100)
    const muted = yield* hear("steps")
    expect(muted.sound + muted.echo + muted.across).toBeLessThan(silent)
  }), { missing: url => missing && url === "/hall.wav" })
}, 20_000)

it.live("a compressor brings a loud and a quiet sound closer together, on a bus and before the speakers", () => Effect.gen(function*() {
  const compressor = { threshold: -40, knee: 0, ratio: 20 }, ways: number[] = []
  for (const [bus, settings] of [[Audio.bus("music", { compressor }), {}], [undefined, { compressor }], [undefined, {}]] as const) {
    const gain = box(1)
    yield* heard(Audio.Sound.add("High", { clip: high, loop: true, pan: -1, gain: gain.get, ...bus && { bus } }), ({ left }) => Effect.gen(function*() {
      yield* Effect.sleep(500)
      const loud = loudest(left, left.length - 4800)
      gain.now = 0.05
      yield* Effect.sleep(900)
      const quiet = loudest(left, left.length - 4800)
      expect(quiet).toBeGreaterThan(0)
      ways.push(loud / quiet)
    }), settings)
  }
  expect(ways[0]).toBeLessThan(4)
  expect(ways[1]).toBeLessThan(4)
  expect(ways[2]).toBeGreaterThan(19)
}), 20_000)

it.live("layers in step are on the same sample: at the start, back from silence, at another rate, after a hold, and in a new mode", () => {
  const gain = box(1), rate = box(1), playing = box(true), side = box("One")
  return heard(Effect.gen(function*() {
    yield* Audio.inStep({ rate: rate.get })
    yield* Audio.Sound.add("Left", { clip, loop: true, pan: -1, playing: playing.get })
    const phase = yield* Mode.make<{ One: void; Two: void }>()("Phase", "One", () => ({
      One: Audio.Sound.add("Right", { clip, loop: true, pan: 1, gain: gain.get, playing: playing.get }),
      Two: Audio.Sound.add("Other", { clip, loop: true, pan: 1, playing: playing.get })
    }))
    yield* going(phase, () => side.now as "One")
  }), output => Effect.gen(function*() {
    const { left, right } = output
    yield* Effect.sleep(400)
    const start = first(left)
    expect(start).toBeGreaterThan(-1)
    expect(apart(output, start)).toBe(0)
    /** Leave it 100 ms to get there, and compare the 200 ms after that. */
    const same = Effect.gen(function*() {
      yield* Effect.sleep(120)
      const from = left.length
      yield* Effect.sleep(200)
      expect(loudest(right, from)).toBeGreaterThan(0.5)
      expect(apart(output, from)).toBe(0)
    })
    for (const next of [1, 1.25]) {
      rate.now = next
      yield* same
      gain.now = 0
      yield* Effect.sleep(200)
      expect(loudest(right, right.length - 2400)).toBe(0)
      gain.now = 1
      yield* same
    }
    playing.now = false
    yield* Effect.sleep(200)
    // Nothing reaches the output any more, so nothing is recorded.
    const held = left.length
    yield* Effect.sleep(100)
    expect(left.length).toBe(held)
    playing.now = true
    yield* same
    side.now = "Two"
    yield* same
  }))
}, 20_000)

it.live("two modes with a layer each crossfade on the same sample, although there is no other one", () => {
  const mode = box("Calm"), fade = "300 millis"
  return heard(Effect.gen(function*() {
    yield* Audio.inStep()
    const phase = yield* Mode.make<{ Calm: void; Wild: void }>()("Phase", "Calm", () => ({
      Calm: Audio.Sound.add("Calm", { clip, loop: true, pan: -1, fade }), Wild: Audio.Sound.add("Wild", { clip, loop: true, pan: 1, fade })
    }))
    yield* going(phase, () => mode.now as "Calm")
  }), ({ left, right }) => Effect.gen(function*() {
    yield* Effect.sleep(600)
    mode.now = "Wild"
    yield* Effect.sleep(600)
    // One sample apart they would have nothing in common. The two fades change how loud it is, so it is not quite 1.
    const from = first(right) + 4800, a = left.slice(from, from + 2400), b = right.slice(from, from + 2400)
    const dot = (x: readonly number[], y: readonly number[]) => x.reduce((sum, value, i) => sum + value * y[i]!, 0)
    expect(loudest(a)).toBeGreaterThan(0.1)
    expect(dot(a, b) / Math.sqrt(dot(a, a) * dot(b, b))).toBeGreaterThan(0.9)
  }))
})
