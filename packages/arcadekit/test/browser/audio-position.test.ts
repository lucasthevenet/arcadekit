/**
 * Where a sound is as it is heard, against what the device really played. A recorder writes down each block with the
 * second of the device that it is, so the noise in it says where in the clip any second was.
 *
 * What a speaker does with a second of the device nobody here can hear. The clock of the browser is taken for that, and how
 * steady the answer is from frame to frame.
 */
import { afterEach, expect, it, vi } from "@effect/vitest"
import { Effect, Layer, type Scope } from "effect"
import { Input, Node, Seat } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { Browser, WebAudio } from "arcadekit/browser"
import { keyboard, mouse } from "../controls.ts"
import { Deck, Frets as Guitar, Metronome, Stage, TapTest } from "../fixtures/audio/heard.ts"
import { noise, wav } from "../fixtures/audio/recorded.ts"
import { userEvent } from "vitest/browser"

afterEach(() => { vi.restoreAllMocks() })

const length = 132_300, content = noise(length)
const clip = Asset.sound("/noise.wav"), Frets = Input.actions("Frets", { Green: Input.button() })
const keys = Input.layer(Input.bind(Frets, { Green: [Input.key("KeyA")] }))

const worklet = `registerProcessor("tape", class extends AudioWorkletProcessor {
  process([[left]]) {
    if (left) this.port.postMessage([currentFrame, left.slice()])
    return true
  }
})`
const taped = Effect.gen(function*() {
  const context = yield* Effect.acquireRelease(Effect.sync(() => new AudioContext()), context => Effect.promise(() => context.close()))
  const url = URL.createObjectURL(new Blob([worklet], { type: "text/javascript" })), tape: number[] = []
  yield* Effect.promise(() => context.audioWorklet.addModule(url))
  const node = new AudioWorkletNode(context, "tape", { channelCount: 1, channelCountMode: "explicit" })
  node.port.onmessage = ({ data: [frame, left] }: MessageEvent<[number, Float32Array]>) => left.forEach((sample, i) => { tape[frame + i] = sample })
  node.connect(context.destination)
  Object.defineProperty(context, "destination", { value: node })
  const device = Layer.provideMerge(WebAudio.layer({ context }), Asset.layer({ fetch: async () => new Response(wav(content, context.sampleRate).slice(0)) }))
  return { context, tape, device }
})
type Taped = Effect.Success<typeof taped>
/** The second of the clip that the device played in this second of its own. A mono clip in the middle is at 0.707 of itself on each side. */
function played({ context, tape }: Taped, second: number, guess: number, gain: number) {
  const { sampleRate } = context, frame = Math.round(second * sampleRate)
  let best = Infinity, found: number | undefined
  const around = Math.round(guess * sampleRate)
  for (let place = Math.max(0, around - 9000); place < Math.min(length - 32, around + 9000); place++) {
    let off = 0
    for (let i = 0; i < 32 && off < best; i++) off = Math.max(off, Math.abs((tape[frame + i] ?? 0) - gain * content[place + i]! / 32768))
    if (off < best) [best, found] = [off, place]
  }
  return best < 0.01 ? found! / sampleRate : undefined
}
const quantile = (all: readonly number[], q: number) => [...all].sort((a, b) => a - b)[Math.floor(q * (all.length - 1))]!
/**
 * Three of four of these are at most this far off, in ms. Chromium loses 10 ms now and then when the machine is busy. What
 * is heard follows that within some frames, and what a test compares it with is off for some more.
 */
const most = (ms: readonly number[]) => quantile(ms.map(Math.abs), 0.75)
/** What the answers of the 300 ms around an event say for its moment. All of it is in ms. */
const between = (answers: readonly { readonly moment: number; readonly answer: number }[], stamp: number) =>
  quantile(answers.flatMap(({ moment, answer }) => Math.abs(moment - stamp) < 300 ? [answer - moment] : []), 0.5) + stamp
const worst = (ms: readonly number[]) => Math.max(...ms.map(Math.abs))

const open = (make: Effect.Effect<unknown, never, any>) => Effect.gen(function*() {
  class Page extends Node.Service<Page>()("Page", { make: Effect.asVoid(make) as Effect.Effect<void, never, Audio.Mixer> }) {}
  const target = document.body.appendChild(document.createElement("div"))
  yield* Effect.addFinalizer(() => Effect.sync(() => target.remove()))
  yield* Effect.forkScoped(Browser.run(Browser.node(Page, h => h.div()), target))
}) as Effect.Effect<void, never, Audio.Mixer | Scope.Scope>
interface Asked { readonly moment: number; readonly place: number; readonly second: number }
/** Ask for the place of a sound and the second of the device at each displayed frame. */
const watching = (song: { readonly position: (ago?: number) => Node.Reading<number> }, into: Asked[]) => Effect.gen(function*() {
  const { heard } = yield* WebAudio.Device
  yield* Node.frame(() => Effect.map(Effect.all([song.position(), heard()]), ([place, second]) =>
    void into.push({ moment: Number(document.timeline.currentTime), place, second })))
})
const click = Effect.promise(() => userEvent.click(document.body))
/**
 * How far off each answer is, in ms, wherever the tape has the clip at its full loudness. One that is held stands still at
 * once, and its last 20 ms fade out after that, so those do not count.
 */
const errors = (on: Taped, asked: readonly Asked[], gain = Math.SQRT1_2) => asked.flatMap(({ place, second }, i) => {
  if (place > 0 && place === asked[i + 1]?.place) return []
  const really = played(on, second, place, gain)
  return really === undefined ? [] : [(place - really) * 1000]
})
/** How far each answer is from a line through all answers of half a second around it. */
const unsteady = (moments: readonly number[], answers: readonly number[]) => answers.map((answer, i) => {
  const near = moments.flatMap((moment, j) => Math.abs(moment - moments[i]!) < 500 ? [answers[j]! - moment] : [])
  return answer - moments[i]! - quantile(near, 0.5)
})

it.live("is the sample that the device played, through starts, speeds, holds, silence and a compressor", () => Effect.gen(function*() {
  yield* click
  for (const [name, bus] of [["plain", undefined], ["compressor", Audio.bus("squeezed", { compressor: { threshold: 0, ratio: 1, knee: 0 } })]] as const) {
    const on = yield* taped, asked: Asked[] = [], now = { rate: 1, playing: true, gain: 1 }
    yield* Effect.gen(function*() {
      yield* open(Effect.gen(function*() {
        const song = yield* Audio.Sound.add("Song", {
          clip, ...bus && { bus }, rate: Effect.sync(() => now.rate), playing: Effect.sync(() => now.playing), gain: Effect.sync(() => now.gain)
        })
        yield* watching(song, asked)
      }))
      yield* Effect.sleep(700)
      now.playing = false
      yield* Effect.sleep(300)
      now.playing = true
      yield* Effect.sleep(500)
      now.gain = 0
      yield* Effect.sleep(200)
      now.gain = 1
      yield* Effect.sleep(700)
    }).pipe(Effect.scoped, Effect.provide(on.device))
    const off = errors(on, asked)
    expect(off.length, name).toBeGreaterThan(60)
    // One sample is 0.023 ms.
    expect(worst(off), name).toBeLessThan(0.1)
  }
}))

/** A clip that only rises, so each sample says where it is from, at any speed. */
const rising = (seconds: number, rate: number) => Float32Array.from({ length: seconds * rate }, (_, i) => (i + 1) / (seconds * rate))

it.live("is the sample that the device played, at other speeds too", () => Effect.gen(function*() {
  yield* click
  const on = yield* taped, asked: Asked[] = [], { sampleRate } = on.context
  let rate = 1
  const ramp = Int16Array.from(rising(3, sampleRate), it => it * 32767)
  const device = Layer.provideMerge(WebAudio.layer({ context: on.context }), Asset.layer({ fetch: async () => new Response(wav(ramp, sampleRate)) }))
  yield* Effect.gen(function*() {
    yield* open(Effect.flatMap(Audio.Sound.add("Song", { clip, rate: Effect.sync(() => rate) }), song => watching(song, asked)))
    for (const next of [1, 1.5, 0.7, 2, 0.25, 1]) {
      rate = next
      yield* Effect.sleep(300)
    }
  }).pipe(Effect.scoped, Effect.provide(device))
  const { tape } = on, off = asked.flatMap(({ place, second }) => {
    const really = (tape[Math.round(second * sampleRate)] ?? 0) / Math.SQRT1_2 * 3
    return really > 0 && place < 2.99 ? [(place - really) * 1000] : []
  })
  expect(off.length).toBeGreaterThan(80)
  // One step of a sample with 16 bits is 0.09 ms here.
  expect(worst(off)).toBeLessThan(0.3)
}))

it.live("lets a deck of the game follow a match, and judges a tap by the click that was heard", () => Effect.gen(function*() {
  yield* click
  const on = yield* taped, { sampleRate } = on.context, { tape } = on
  const asked: { readonly wanted: number; readonly second: number; readonly tick: number }[] = []
  class Show extends Node.Service<Show>()("Show", {
    make: Effect.gen(function*() {
      const stage = yield* Stage.add("Stage"), { heard } = yield* WebAudio.Device
      yield* Node.process(Effect.map(Effect.all([stage.second, Node.delta, heard(), Node.tick]), ([at, dt, second, tick]) => void asked.push({ wanted: at - dt, second, tick })))
    })
  }) {}
  yield* Effect.gen(function*() {
    const target = document.body.appendChild(document.createElement("div"))
    yield* Effect.addFinalizer(() => Effect.sync(() => target.remove()))
    yield* Effect.forkScoped(Browser.run(Browser.node(Show, h => h.div()), target))
    yield* Effect.sleep(4000)
  }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(Deck.live(rising(8, sampleRate)), on.device)))
  const off = asked.slice(60).map(({ wanted, second }) => ((tape[Math.round(second * sampleRate)] ?? 0) * 8 - wanted) * 1000)
  // A device that loses 10 ms puts it off by that, and at 1.2 % it takes a second to be back.
  expect(quantile(off.map(Math.abs), 0.25)).toBeLessThan(1)

  const taps: number[] = [], stamps: number[] = [], answers: { readonly moment: number; readonly answer: number }[] = [], listening = new AbortController()
  yield* Effect.addFinalizer(() => Effect.sync(() => listening.abort()))
  window.addEventListener("keydown", ({ timeStamp }) => { stamps.push(timeStamp) }, { capture: true, signal: listening.signal })
  const other = yield* taped
  yield* Effect.gen(function*() {
    const target = document.body.appendChild(document.createElement("div"))
    yield* Effect.addFinalizer(() => Effect.sync(() => target.remove()))
    const handle = yield* Browser.attach(Browser.node(TapTest, h => h.div()), target)
    yield* Effect.forkScoped(Browser.drive(handle, target))
    const { heard } = yield* WebAudio.Device
    for (let i = 0; i < 20; i++) {
      yield* Effect.sleep(40 + (i * 37) % 61)
      yield* keyboard("t")
      const moment = performance.now()
      answers.push({ moment, answer: 1000 * (yield* heard()) })
    }
    yield* Effect.sleep(200)
    taps.push(...yield* Effect.sync(() => handle.read(page => page.taps)))
  }).pipe(Effect.scoped, Effect.provide(Layer.provideMerge(Metronome.live, other.device)), Effect.provide(Input.layer(Input.bind(Guitar, { Green: [], Tap: [Input.key("KeyT")] }))))
  expect(taps.length).toBe(20)
  // By the tape: the last click that begins before what is heard, or the next one.
  const begins = other.tape.flatMap((sample, i) => sample !== 0 && !other.tape.slice(Math.max(0, i - 2000), i).some(it => it !== 0) ? [i / sampleRate] : [])
  const late = stamps.map(stamp => between(answers, stamp) / 1000).map(at => begins.map(it => at - it).reduce((best, it) => Math.abs(it) < Math.abs(best) ? it : best, Infinity))
  const wrong = taps.flatMap((tap, i) => Math.abs(late[i]!) < 0.2 ? [(tap - late[i]!) * 1000] : [])
  expect(wrong.length).toBeGreaterThan(10)
  expect(most(wrong)).toBeLessThan(2)
}))

it.live("goes as evenly as the frames do", () => Effect.gen(function*() {
  yield* click
  const on = yield* taped, asked: Asked[] = []
  yield* Effect.gen(function*() {
    yield* open(Effect.gen(function*() {
      const song = yield* Audio.Sound.add("Song", { clip, loop: true, gain: 0.1 })
      yield* watching(song, asked)
    }))
    yield* Effect.sleep(3000)
  }).pipe(Effect.scoped, Effect.provide(on.device))
  const moments = asked.slice(30).map(it => it.moment), mine = unsteady(moments, asked.slice(30).map(it => it.second * 1000))
  // The clock of the device goes in steps of 3 to 23 ms.
  expect(most(mine)).toBeLessThan(1)
}))

it.live("says for a press what was heard when the key went down", () => Effect.gen(function*() {
  yield* click
  const on = yield* taped, asked: Asked[] = [], pressed: { readonly place: number; readonly second: number }[] = [], stamps: number[] = []
  const listening = new AbortController()
  yield* Effect.addFinalizer(() => Effect.sync(() => listening.abort()))
  window.addEventListener("keydown", ({ timeStamp }) => { stamps.push(timeStamp) }, { capture: true, signal: listening.signal })
  yield* Effect.gen(function*() {
    yield* open(Effect.gen(function*() {
      const song = yield* Audio.Sound.add("Song", { clip, loop: true }), { heard } = yield* WebAudio.Device
      yield* watching(song, asked)
      yield* Node.connect(Seat.anyone.pressed(Frets.Green), ({ ago }) => Effect.map(Effect.all([song.position(ago), heard(ago)]), ([place, second]) => void pressed.push({ place, second })))
    }))
    yield* Effect.sleep(500)
    for (let i = 0; i < 40; i++) {
      yield* keyboard("a")
      yield* Effect.sleep(30 + (i * 37) % 29)
    }
  }).pipe(Effect.scoped, Effect.provide([on.device, keys]))
  expect(pressed.length).toBe(40)
  const frames = asked.map(({ moment, second }) => ({ moment, answer: second * 1000 }))
  const off = pressed.map(({ second }, i) => second * 1000 - between(frames, stamps[i]!))
  expect(worst(errors(on, pressed.map(it => ({ ...it, moment: 0 }))))).toBeLessThan(0.1)
  expect(most(off)).toBeLessThan(2)
}))

it.live("stands still with the device, and goes on from there", () => Effect.gen(function*() {
  yield* click
  const on = yield* taped, asked: Asked[] = []
  let held = 0
  yield* Effect.gen(function*() {
    yield* open(Effect.flatMap(Audio.Sound.add("Song", { clip }), song => watching(song, asked)))
    yield* Effect.sleep(700)
    yield* Effect.promise(() => on.context.suspend())
    held = on.context.currentTime
    const from = asked.length
    yield* Effect.sleep(500)
    const still = asked.slice(from + 10)
    expect(still.length).toBeGreaterThan(10)
    expect(still.every(({ second }) => second === held)).toBe(true)
    const { heard } = yield* WebAudio.Device
    yield* Effect.promise(() => on.context.resume())
    // It runs, and its event is not there yet.
    expect(yield* heard(0.03)).toBeLessThanOrEqual(on.context.currentTime)
    yield* Effect.sleep(700)
  }).pipe(Effect.scoped, Effect.provide(on.device))
  // Chromium loses up to 9 ms as it stops, in about one of twenty pauses. No voice says so.
  const later = errors(on, asked.filter(({ second }) => second > held + 0.2))
  expect(later.length).toBeGreaterThan(20)
  expect(worst(later)).toBeLessThan(10)
}))

it.live("says where a stream is, which begins late, is held and comes to its end", () => Effect.gen(function*() {
  yield* click
  const on = yield* taped, asked: Asked[] = [], now = { playing: true }, seconds = length / on.context.sampleRate
  let ended = false
  // A server takes a moment to answer.
  const { play } = HTMLMediaElement.prototype
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function(this: HTMLMediaElement) {
    return new Promise(resolve => setTimeout(resolve, 100)).then(() => play.call(this))
  })
  const url = yield* Effect.acquireRelease(
    Effect.sync(() => URL.createObjectURL(new Blob([wav(content, on.context.sampleRate)], { type: "audio/wav" }))), url => Effect.sync(() => URL.revokeObjectURL(url))
  )
  yield* Effect.gen(function*() {
    yield* open(Effect.gen(function*() {
      const song = yield* Audio.Sound.add("Song", { clip: Audio.stream(url), playing: Effect.sync(() => now.playing) })
      yield* watching(song, asked)
      yield* Node.connect(song.ended, () => Effect.sync(() => { ended = true }))
    }))
    yield* Effect.sleep(900)
    now.playing = false
    yield* Effect.sleep(300)
    const held = asked.slice(-8).map(it => it.place)
    expect(new Set(held).size).toBe(1)
    const back = asked.length
    now.playing = true
    yield* Effect.sleep(700)
    // It goes on from there, and never says that it is before that.
    expect(Math.min(...asked.slice(back).map(it => it.place))).toBeGreaterThanOrEqual(held[0]!)
    // Nor does it jump back anywhere else. Its element is off by some ms now and then.
    expect(Math.min(...asked.slice(1).map((it, i) => it.place - asked[i]!.place))).toBeGreaterThan(-0.015)
    const off = errors(on, asked)
    expect(off.length).toBeGreaterThan(60)
    expect(most(off)).toBeLessThan(5)
    while (!ended) yield* Effect.sleep(50)
    yield* Effect.sleep(200)
  }).pipe(Effect.scoped, Effect.provide(on.device))
  expect(asked.at(-1)!.place).toBeCloseTo(seconds, 3)
}))

it.live("says where a stream is that starts over, and that has another speed", () => Effect.gen(function*() {
  yield* click
  const on = yield* taped, { sampleRate } = on.context, asked: (Asked & { readonly before: number })[] = []
  let rate = 0.5
  const ramp = Int16Array.from(rising(1, sampleRate), it => it * 32767)
  const url = yield* Effect.acquireRelease(
    Effect.sync(() => URL.createObjectURL(new Blob([wav(ramp, sampleRate)], { type: "audio/wav" }))), url => Effect.sync(() => URL.revokeObjectURL(url))
  )
  yield* Effect.gen(function*() {
    yield* open(Effect.gen(function*() {
      const song = yield* Audio.Sound.add("Song", { clip: Audio.stream(url), loop: true, rate: Effect.sync(() => rate) }), { heard } = yield* WebAudio.Device
      yield* Node.frame(() => Effect.map(Effect.all([song.position(), song.position(0.1), heard()]), ([place, before, second]) =>
        void asked.push({ moment: 0, place, before, second })))
    }))
    yield* Effect.sleep(700)
    rate = 1
    yield* Effect.sleep(3000)
  }).pipe(Effect.scoped, Effect.provide(on.device))
  // At another speed than 1 a browser stretches a stream, and at a restart it leaves a gap. So this is not to the sample.
  const really = (second: number) => (on.tape[Math.round(second * sampleRate)] ?? 0) / Math.SQRT1_2
  const off = (says: (it: typeof asked[number]) => number, ago: number) => asked.flatMap(it => {
    const place = really(it.second - ago), apart = Math.abs(says(it) - place)
    return place > 0.02 && it.second > 1 ? [1000 * Math.min(apart, 1 - apart)] : []
  })
  expect(off(it => it.place, 0).length).toBeGreaterThan(100)
  for (const all of [off(it => it.place, 0), off(it => it.before, 0.1)]) {
    expect(most(all)).toBeLessThan(5)
    expect(quantile(all, 0.97)).toBeLessThan(30)
  }
}))

it.live("says for a click in a view what was heard when it was", () => Effect.gen(function*() {
  yield* click
  const on = yield* taped, asked: Asked[] = [], clicked: number[] = [], stamps: number[] = [], listening = new AbortController()
  yield* Effect.addFinalizer(() => Effect.sync(() => listening.abort()))
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.gen(function*() {
      const song = yield* Audio.Sound.add("Song", { clip })
      yield* watching(song, asked)
      return { tap: Effect.map(song.position(), at => void clicked.push(at)) }
    })
  }) {}
  yield* Effect.gen(function*() {
    const target = document.body.appendChild(document.createElement("div"))
    target.style.cssText = "position:fixed;left:0;top:0"
    yield* Effect.addFinalizer(() => Effect.sync(() => target.remove()))
    yield* Effect.forkScoped(Browser.run(Browser.node(Page, (h, page) =>
      h.button.attr("style", "width:100px;height:60px").on("click", page.tap).children("Tap")), target))
    yield* Effect.sleep(500)
    // The page is busy when it hears of the click, so what is heard by then is later.
    window.addEventListener("click", ({ timeStamp }) => {
      stamps.push(timeStamp)
      while (performance.now() < timeStamp + 10) { /* It takes its time. */ }
    }, { capture: true, signal: listening.signal })
    for (let i = 0; i < 25; i++) {
      yield* mouse("mousePressed", 40, 30, 1)
      yield* mouse("mouseReleased", 40, 30)
      yield* Effect.sleep(30 + (i * 37) % 29)
    }
  }).pipe(Effect.scoped, Effect.provide(on.device))
  expect(clicked.length).toBe(25)
  const frames = asked.map(({ moment, place }) => ({ moment, answer: place * 1000 }))
  const off = clicked.map((at, i) => at * 1000 - between(frames, stamps[i]!))
  expect(most(off)).toBeLessThan(2)
}))
