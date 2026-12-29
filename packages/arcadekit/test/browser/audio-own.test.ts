/** Web Audio nodes of a game on a bus of the device, heard sample by sample. */
import { expect, it } from "@effect/vitest"
import { Cause, Effect, Exit, Layer, Scope } from "effect"
import { userEvent } from "vitest/browser"
import { Mode, Node, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { Browser, WebAudio } from "arcadekit/browser"
import { Deck, Metronome, Stage } from "../fixtures/audio/frets.ts"
import { noise, recorded, wav } from "../fixtures/audio/recorded.ts"

type Output = Effect.Success<typeof recorded>
const content = noise(24_000), clip = Asset.sound("/noise.wav"), impulse = Asset.sound("/hall.wav")
/** One reflection, 100 ms after the sound. */
const reflection = (rate: number) => {
  const samples = new Int16Array(rate / 10 + 1)
  samples[rate / 10] = 32767
  return samples
}
const files: Readonly<Record<string, (rate: number) => Int16Array>> = { "/noise.wav": () => content, "/hall.wav": reflection }
const box = <A>(value: A) => {
  const held = { now: value }
  return Object.assign(held, { get: Effect.sync(() => held.now) })
}
const click = Effect.promise(() => userEvent.click(document.body))
/** Run a page on a device that is recorded, and unlocked unless the test wants to do that itself. */
const heard = (
  make: Effect.Effect<unknown, never, any>,
  test: (output: Output) => Effect.Effect<unknown, never, Audio.Mixer | WebAudio.Device | Scope.Scope>,
  { locked = false, game = Layer.empty as never, ...settings }: WebAudio.Settings & {
    readonly locked?: boolean
    /** The services of a game that have nodes of their own. */
    readonly game?: Layer.Layer<any, never, WebAudio.Device>
  } = {}
) => Effect.gen(function*() {
  const output = yield* recorded, { context } = output
  class Page extends Node.Service<Page>()("Page", { make: Effect.asVoid(make) as Effect.Effect<void, never, Audio.Mixer> }) {}
  // The tests before this one have clicked already, so the browser would let it run.
  yield* locked ? Effect.promise(() => context.suspend()) : click
  yield* Effect.gen(function*() {
    const target = document.body.appendChild(document.createElement("div"))
    yield* Effect.addFinalizer(() => Effect.sync(() => target.remove()))
    yield* Effect.forkScoped(Browser.run(Browser.node(Page, h => h.div()), target))
    yield* test(output)
  }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(game, Layer.provideMerge(WebAudio.layer({ context, ...settings }), Asset.layer({
    maxEntries: 0, fetch: async url => new Response(wav(files[String(url)]!(context.sampleRate), context.sampleRate))
  })))))
}) as Effect.Effect<void, never, Scope.Scope>

/** What a convolver leaves behind by rounding is far below this, and so is anything that a player could hear. */
const silent = 1e-6
const loudest = (side: readonly number[], from = 0, to = side.length) => side.slice(from, to).reduce((most, x) => Math.max(most, Math.abs(x)), 0)
const first = (side: readonly number[], from = 0) => side.findIndex((x, i) => i >= from && Math.abs(x) > 1e-4)
const jump = (side: readonly number[]) => side.reduce((most, x, i) => i ? Math.max(most, Math.abs(x - side[i - 1]!)) : 0, 0)
/** Where the noise of the page, which is on the left, is not the clip sample for sample. */
const wrong = (left: readonly number[]) => {
  const start = first(left)
  return left.slice(start).flatMap((x, i) => Math.abs(x - content[i % content.length]! / 32768) > 1e-3 ? [start + i] : [])
}

/** What a game makes by itself: a steady 1 on the right, where no sound of the page is. */
const steady = (context: AudioContext, to: AudioNode) => {
  const source = new ConstantSourceNode(context), side = new StereoPannerNode(context, { pan: 1 })
  source.connect(side).connect(to)
  source.start()
  return source
}
/** A tone of 20 ms that starts and ends at 0. */
const pip = (context: AudioContext, to: AudioNode) => {
  const tone = new OscillatorNode(context, { frequency: 1000 })
  tone.connect(to)
  tone.start()
  tone.stop(context.currentTime + 0.02)
}

it.live("a node of the game on a bus gets the gain of the bus, what a mix asks of it and of the master, and its filter, and one on the master gets its mix", () => {
  const music = Audio.bus("music", { gain: 0.5 }), gain = box(1), all = box(1), lowpass = box<number | undefined>(undefined)
  return heard(Effect.gen(function*() {
    yield* Audio.mix(music, { gain: gain.get, lowpass: lowpass.get })
    yield* Audio.mix(Audio.master, { gain: all.get })
  }), ({ right }) => Effect.gen(function*() {
    const { context, input } = yield* WebAudio.Device, out = yield* input(music), flat = steady(context, out)
    yield* Effect.sleep(300)
    expect(right.at(-1)).toBeCloseTo(0.5, 3)
    gain.now = 0.5
    yield* Effect.sleep(200)
    expect(right.at(-1)).toBeCloseTo(0.25, 3)
    all.now = 0.5
    yield* Effect.sleep(200)
    expect(right.at(-1)).toBeCloseTo(0.125, 3)
    // It takes no voice, and the bus says how it sounds.
    expect(yield* Audio.stats).toMatchObject({ voices: 0, buses: { music: { voices: 0, gain: 0.25 }, master: { gain: 0.5 } } })
    // One on the master passes no bus, and gets what is asked of the master.
    const beside = steady(context, yield* input(Audio.master))
    yield* Effect.sleep(200)
    expect(right.at(-1)).toBeCloseTo(0.125 + 0.5, 3)
    beside.stop()
    yield* Effect.sleep(100)
    // A steady value passes any low-pass, so the filter is heard with a high tone.
    flat.stop()
    const high = new OscillatorNode(context, { frequency: 8000 })
    high.connect(out)
    high.start()
    yield* Effect.sleep(200)
    expect(loudest(right, right.length - 4800)).toBeCloseTo(0.125, 2)
    lowpass.now = 500
    yield* Effect.sleep(300)
    expect(loudest(right, right.length - 4800)).toBeLessThan(0.002)
  }))
})

it.live("it gets the sends and the echo of a bus that no node has used, and the echo of the bus itself", () => {
  const hall = Audio.bus("hall", { reverb: { impulse } }), steps = Audio.bus("steps", { sends: [{ to: hall, gain: 1 }] })
  const room = Audio.bus("room", { reverb: { impulse, wet: 0.5, dry: 1 } })
  return heard(Effect.void, ({ context, left }) => Effect.gen(function*() {
    const { input } = yield* WebAudio.Device
    /** Peak of the sound and of its echo. */
    const hear = (to: AudioNode) => Effect.gen(function*() {
      const from = left.length
      pip(context, to)
      yield* Effect.sleep(450)
      const start = left.findIndex((x, i) => i >= from && Math.abs(x) > silent)
      if (start < 0) return { sound: 0, echo: 0 }
      const at = (ms: number) => start + Math.round(context.sampleRate * ms / 1000)
      return { sound: loudest(left, start, at(25)), echo: loudest(left, at(90), at(130)) }
    })
    const [out, own] = [yield* input(steps), yield* input(room)]
    // Both buses count as used, and so does the one that is sent to.
    expect((yield* Audio.stats).buses).toEqual({ steps: { voices: 0, gain: 1 }, hall: { voices: 0, gain: 1 }, room: { voices: 0, gain: 1 } })
    // The echoes load.
    yield* Effect.sleep(300)
    const sent = yield* hear(out), inside = yield* hear(own)
    expect(sent.sound).toBeGreaterThan(0.9)
    expect(sent.echo).toBeGreaterThan(0.01)
    expect(inside.sound).toBeGreaterThan(0.9)
    expect(inside.echo / sent.echo).toBeCloseTo(0.5, 1)
  }))
})

it.live("its end is a fade, and neither that nor what the game does to its node reaches another sound of the bus", () => {
  const music = Audio.bus("music")
  return heard(Audio.Sound.add("Noise", { clip, loop: true, pan: -1, bus: music }), ({ left, right }) => Effect.gen(function*() {
    const { context, input } = yield* WebAudio.Device, scope = yield* Scope.make()
    const out = yield* Scope.provide(input(music), scope), other = yield* input(music)
    steady(context, out)
    yield* Effect.sleep(400)
    expect(right.at(-1)).toBeCloseTo(1, 3)
    // The sound of the page keeps the only voice.
    expect(yield* Audio.stats).toMatchObject({ voices: 1, buses: { music: { voices: 1 } } })
    // The worst that a game can do to a node that it was given. A bus that is cut off plays nothing, so nothing is recorded.
    const before = right.length
    other.disconnect()
    ;(other as GainNode).gain.value = 0
    yield* Effect.sleep(200)
    expect(right.length - before).toBeGreaterThan(0.1 * context.sampleRate)
    expect(Math.min(...right.slice(before))).toBeCloseTo(1, 3)
    const from = right.length
    yield* Scope.close(scope, Exit.void)
    yield* Effect.sleep(300)
    const after = right.slice(from - 480), gone = after.findIndex(x => x === 0)
    // From 1 to 0 in 20 ms is a thousandth for each sample. Cut off, it would be one step of 1.
    expect(jump(after)).toBeLessThan(0.005)
    expect(gone).toBeGreaterThan(480 + 0.015 * context.sampleRate)
    expect(loudest(after, gone)).toBe(0)
    expect(left.length - first(left)).toBeGreaterThan(content.length)
    expect(wrong(left)).toEqual([])
  }), { maxVoices: 1 })
})

/** As a metronome of a game opens with its screen. */
const sounding = (bus: Audio.Bus) => Effect.gen(function*() {
  const { context, input } = yield* WebAudio.Device
  steady(context, yield* input(bus))
})
for (const [where, declare] of [
  ["in what it forks", (bus: Audio.Bus) => Node.fork(Effect.andThen(sounding(bus), Effect.never))],
  ["in its `make`, where the scope is the one of the page", sounding],
  ["in a handler, which has that scope too", (bus: Audio.Bus) => Effect.suspend(() => {
    let begun = false
    return Node.process(Effect.suspend(() => {
      if (begun) return Effect.void
      begun = true
      return sounding(bus)
    }))
  })]
] as const) it.live(`a node has one for as long as it is there, and gets a new one when it comes back: ${where}`, () => {
  const clicks = Audio.bus("clicks", { gain: 0.5 }), on = box(false)
  return heard(Effect.gen(function*() {
    const phase = yield* Mode.make<{ Off: void; On: void }>()("Phase", "Off", () => ({ Off: Effect.void, On: declare(clicks) as Effect.Effect<void> }))
    yield* Node.process(Effect.flatMap(phase.now, now => now === (on.now ? "On" : "Off") ? Effect.void : phase.go(on.now ? "On" : "Off")))
  }), ({ right }) => Effect.gen(function*() {
    for (let round = 0; round < 2; round++) {
      on.now = true
      yield* Effect.sleep(300)
      expect(right.at(-1)).toBeCloseTo(0.5, 3)
      on.now = false
      yield* Effect.sleep(300)
      expect(right.at(-1)).toBe(0)
    }
    // The tone of the game begins as a step, which is its own. Its end is ours, and is none.
    expect(Math.max(...right.map((x, i) => i ? right[i - 1]! - x : 0))).toBeLessThan(0.005)
  }))
})

it.live("a scope inside of a `make` ends it before the node does", () => {
  const music = Audio.bus("music")
  return heard(Effect.scoped(sounding(music)), ({ context, right }) => Effect.gen(function*() {
    yield* Effect.sleep(400)
    // The recorder stops with the last sound, so all that it has is the fade.
    expect(right.length).toBeGreaterThan(0)
    expect(right.length).toBeLessThan(0.1 * context.sampleRate)
    expect(right.at(-1)).toBe(0)
  }))
})

it.live("a mono node goes on without a click while stereo sounds come and go on a bus with a filter", () => {
  const music = Audio.bus("music", { lowpass: 200 }), playing = box(false)
  return heard(Audio.Sound.add("Beside", { clip, loop: true, pan: 1, bus: music, playing: playing.get }), ({ left }) => Effect.gen(function*() {
    const { context, input } = yield* WebAudio.Device, source = new ConstantSourceNode(context)
    source.connect(yield* input(music))
    source.start()
    yield* Effect.sleep(300)
    const from = left.length
    for (const now of [true, false, true, false]) {
      playing.now = now
      yield* Effect.sleep(150)
    }
    expect(left.length - from).toBeGreaterThan(4800)
    expect(jump(left.slice(from - 2400))).toBeLessThan(0.005)
  }))
})

it.live("a game is refused, and so is a node of the page that is there because of a guess", () => heard(Effect.void, () => Effect.gen(function*() {
  const { input } = yield* WebAudio.Device, own = Effect.asVoid(input(Audio.master)) as unknown as Effect.Effect<void>
  const failing = (page: Effect.Effect<unknown, never, any>) => Effect.gen(function*() {
    class Wrong extends Node.Service<Wrong>()("Wrong", { make: Effect.asVoid(page) as Effect.Effect<void> }) {}
    const exit = yield* Effect.exit(Effect.scoped(Browser.run(Browser.node(Wrong, h => h.div()), document.createElement("div"))).pipe(Effect.timeoutOption(3000)))
    return Exit.isFailure(exit) ? Cause.pretty(exit.cause) : "nothing"
  })
  class Loud extends Node.Service<Loud>()("Loud", { make: own }) {}
  expect(yield* failing(Session.add("Match", Node.simulation(Loud)))).toContain("only a page can do this")
  class Tank extends Node.Service<Tank>()("Tank", {
    make: Effect.gen(function*() {
      const hit = yield* Node.signal<void>()
      yield* Node.every("100 millis", hit.emit())
      return { hit }
    })
  }) {}
  class TankView extends Node.Service<TankView>()("TankView", {
    make: Effect.fn(function*(tank: Node.Observed<typeof Tank>) {
      const phase = yield* Mode.make<{ Calm: void; Hit: void }>()("Phase", "Calm", () => ({ Calm: Effect.void, Hit: own }))
      yield* Node.connect(tank.hit, () => phase.go("Hit"))
    })
  }) {}
  expect(yield* failing(Effect.gen(function*() {
    const match = yield* Session.add("Match", Node.simulation(Tank))
    yield* Node.follow(Tank, TankView, { in: match })
  }))).toContain("only predicted")
})))

const hide = (hidden: boolean) => Effect.sync(() => {
  if (hidden) Object.defineProperty(document, "hidden", { configurable: true, value: true })
  else Reflect.deleteProperty(document, "hidden")
  document.dispatchEvent(new Event("visibilitychange"))
})

it.live("it stands still with the device: locked until the first gesture, and while the page is hidden", () => {
  const music = Audio.bus("music")
  return heard(Effect.void, ({ left }) => Effect.gen(function*() {
    const { context, input } = yield* WebAudio.Device, scope = yield* Scope.make()
    const out = yield* Scope.provide(input(music), scope), buffer = context.createBuffer(1, content.length, context.sampleRate)
    buffer.copyToChannel(Float32Array.from(content, x => x / 32768), 0)
    const source = new AudioBufferSourceNode(context, { buffer, loop: true })
    source.connect(out)
    source.start()
    const before = context.currentTime
    yield* Effect.sleep(200)
    expect(yield* Audio.stats).toMatchObject({ state: "locked" })
    expect(context.currentTime).toBe(before)
    expect(left.length).toBe(0)
    yield* click
    yield* Effect.sleep(300)
    // It was started 200 ms before the gesture, and is heard from its first sample.
    expect(left.length).toBeGreaterThan(4800)
    expect(left.slice(0, 4)).toEqual(Array.from(content.slice(0, 4), x => Math.fround(x / 32768)))
    yield* hide(true)
    yield* Effect.sleep(100)
    const held = left.length
    yield* Effect.sleep(200)
    expect((yield* Audio.stats).state).toBe("hidden")
    expect(left.length).toBe(held)
    // No fade waits for the device to go on.
    yield* Scope.close(scope, Exit.void)
    yield* hide(false)
    yield* Effect.sleep(300)
    expect((yield* Audio.stats).state).toBe("running")
    expect(left.length).toBe(held)
    expect(wrong(left)).toEqual([])
  }).pipe(Effect.ensuring(hide(false))), { locked: true })
})

it.live("a second bus with the name of one that an input uses is refused, as it is for a sound", () => heard(Effect.void, () => Effect.gen(function*() {
  const { input } = yield* WebAudio.Device
  yield* input(Audio.bus("music"))
  const exit = yield* Effect.exit(input(Audio.bus("music")))
  expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toBeInstanceOf(TypeError)
})))

it.live("a deck and a metronome that are services in a Layer play on their buses, for a page that knows no node of them", () =>
  heard(Stage.add("Stage"), ({ left }) => Effect.gen(function*() {
    yield* Effect.sleep(200)
    // The count-in: ticks of 1, on a bus that nothing turns down.
    expect(loudest(left)).toBeGreaterThan(0.9)
    expect((yield* Audio.stats).buses).toEqual({ music: { voices: 0, gain: 0.4 }, clicks: { voices: 0, gain: 1 } })
    yield* Effect.sleep(600)
    // The song: a stem of 1, on a bus of 0.8 that the page has at half. The metronome went with its mode.
    const song = left.slice(left.length - 4800)
    expect(Math.min(...song)).toBeCloseTo(0.4, 3)
    expect(Math.max(...song)).toBeCloseTo(0.4, 3)
  }), { game: Layer.mergeAll(Deck.live([new Float32Array(4800).fill(1)]), Metronome.live) }))

it.live("known limit: a sample that is no number, from a node of the game, silences a bus with a filter for good", () => {
  const music = Audio.bus("music"), plain = Audio.bus("plain"), lowpass = box<number | undefined>(undefined)
  return heard(Effect.gen(function*() {
    yield* Audio.Sound.add("Noise", { clip, loop: true, bus: music })
    yield* Audio.mix(music, { lowpass: lowpass.get })
  }), ({ left }) => Effect.gen(function*() {
    const { context, input } = yield* WebAudio.Device, buffer = context.createBuffer(1, 480, context.sampleRate)
    buffer.copyToChannel(new Float32Array(480).fill(NaN), 0)
    const spoil = (to: AudioNode) => Effect.gen(function*() {
      const source = new AudioBufferSourceNode(context, { buffer })
      source.connect(to)
      source.start()
      yield* Effect.sleep(400)
      return left.slice(left.length - 4800).filter(x => Number.isNaN(x)).length
    })
    // A bus of gains forgets it, as the speakers of a game without buses do.
    expect(yield* spoil(yield* input(plain))).toBe(0)
    expect(yield* spoil(yield* input(music))).toBe(0)
    // A filter keeps it. A clip cannot do this, because a decoder gives numbers.
    lowpass.now = 5000
    yield* Effect.sleep(100)
    expect(yield* spoil(yield* input(music))).toBe(4800)
  }))
})
