/**
 * The nodes of the prototype in a browser. The page runs its programs before the first gesture, records every sample that
 * they play, and says what it heard. `page.evaluate` of Playwright counts as a gesture, so the page does all of it itself.
 */
import { Draw3D, Three } from "@arcadekit/three"
import { Effect, Layer } from "effect"
import { Input, Mode, Node, Node3D, Seat } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser } from "arcadekit/browser"
import * as Audio from "./audio/Audio.ts"
import * as WebAudio from "./audio/WebAudio.ts"

const say = (name: string, value: string | Readonly<Record<string, unknown>>) => console.log(JSON.stringify([name, value]))
const failed: string[] = []
/** Say it, and fail when it is not as the design promises. */
const check = (name: string, ok: boolean, value: Readonly<Record<string, unknown>>) => {
  if (!ok) failed.push(name)
  say(`${ok ? "ok  " : "FAIL"} ${name}`, value)
}
const wait = (ms: number) => new Promise(done => setTimeout(done, ms))
const round = (value: number, digits = 3) => +value.toFixed(digits)

// ---------------------------------------------------------------------------------------------------------------------
// What is heard, sample by sample
// ---------------------------------------------------------------------------------------------------------------------

const recorder = URL.createObjectURL(new Blob([`registerProcessor("recorder", class extends AudioWorkletProcessor {
  process([input]) {
    const silence = new Float32Array(128)
    this.port.postMessage([currentFrame, input.length ? input.map(side => side.slice()) : [silence, silence]])
    return true
  }
})`], { type: "text/javascript" }))
/** A context that nobody hears. `left` and `right` have every sample it played, by its frame. */
async function open() {
  const context = new AudioContext({ sampleRate: 48_000 }), left: number[] = [], right: number[] = []
  await context.audioWorklet.addModule(recorder)
  const out = new AudioWorkletNode(context, "recorder", { channelCount: 2, channelCountMode: "explicit" })
  out.port.onmessage = ({ data: [frame, [l, r]] }: MessageEvent<[number, [Float32Array, Float32Array]]>) => {
    for (let i = 0; i < l.length; i++) {
      left[frame + i] = l[i]!
      right[frame + i] = r[i]!
    }
  }
  out.connect(context.destination)
  Object.defineProperty(context, "destination", { value: out })
  return { context, left, right }
}
type Deck = Awaited<ReturnType<typeof open>>
const first = (side: readonly number[]) => side.findIndex(sample => Math.abs(sample ?? 0) > 1e-4)
const loudest = (side: readonly number[]) => side.reduce((most, sample) => Math.max(most, Math.abs(sample ?? 0)), 0)
/** How far the two sides are from being the same. One layer plays on each. */
function apart({ left, right }: Deck, from: number, to = left.length) {
  let different = 0, most = 0
  for (let i = from; i < to; i++) {
    const by = Math.abs(left[i]! - right[i]!)
    most = Math.max(most, by)
    if (by > 1e-3) different++
  }
  return { compared: to - from, different, "largest difference": round(most, 5) }
}

/** A file, so that a sound goes the way of every other: fetched, decoded and played. */
function wav(length: number, write: (i: number) => number) {
  const view = new DataView(new ArrayBuffer(44 + length * 2)), text = (at: number, text: string) => [...text].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))
  text(0, "RIFF"); view.setUint32(4, 36 + length * 2, true); text(8, "WAVEfmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true)
  view.setUint16(22, 1, true); view.setUint32(24, 48_000, true); view.setUint32(28, 96_000, true); view.setUint16(32, 2, true)
  view.setUint16(34, 16, true); text(36, "data"); view.setUint32(40, length * 2, true)
  for (let i = 0; i < length; i++) view.setInt16(44 + i * 2, Math.round(write(i) * 32767), true)
  return URL.createObjectURL(new Blob([view.buffer], { type: "audio/wav" }))
}
let seed = 1
const samples = Array.from({ length: 24_000 }, () => { seed = Math.imul(seed, 48271) >>> 0; return ((seed >>> 16) - 32768) / 65536 })
const noise = Asset.sound(wav(samples.length, i => samples[i]!))
/** Always at the same height, so what is heard of it is its gain. */
const level = Asset.sound(wav(4800, () => 0.5)), thud = Asset.sound(wav(2400, () => 0.1)), long = Audio.stream(wav(96_000, () => 0.5))

/** Where in the clip the output is. */
const head = (deck: Deck, side: "left" | "right", at: number) => {
  const heard = deck[side].slice(at, at + 64)
  for (let place = 0; place < samples.length; place++) {
    let i = 0
    while (i < 64 && Math.abs(heard[i]! - samples[(place + i) % samples.length]!) < 0.001) i++
    if (i === 64) return place
  }
  return undefined
}

// ---------------------------------------------------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------------------------------------------------

const Ui = Input.actions("Ui", { Press: Input.button() }), keys = Input.layer(Input.bind(Ui, { Press: [Input.key("Enter")] }))

const music = Audio.bus("music"), loop = { loop: true, bus: music } as const
/** What the test turns while a page runs. */
const now = { chase: 0, rate: 1, playing: true, boss: false, menu: false, right: 5, turn: 0 }
const asked = <K extends keyof typeof now>(key: K) => Effect.sync(() => now[key])

/** One layer on each side. */
class Score extends Node.Service<Score>()("Score", {
  make: Effect.gen(function*() {
    yield* Audio.inStep({ rate: asked("rate") })
    yield* Audio.Sound.add("Calm", { ...loop, clip: noise, pan: -1, playing: asked("playing") })
    yield* Audio.Sound.add("Chase", { ...loop, clip: noise, pan: 1, gain: asked("chase"), playing: asked("playing") })
    const guest = yield* Mode.make<{ Alone: void; Boss: void }>()("Guest", "Alone", () => ({
      Alone: Effect.void,
      Boss: Audio.Sound.add("Drums", { ...loop, clip: noise, pan: 1 })
    }))
    yield* Node.process(Effect.gen(function*() {
      const next = (yield* asked("boss")) ? "Boss" : "Alone"
      if ((yield* guest.now) !== next) yield* guest.go(next)
    }))
  })
}) {}
/** A shot on every sixth tick, and one for the press. */
class Shots extends Node.Service<Shots>()("Shots", {
  make: Effect.gen(function*() {
    const fired = yield* Node.signal()
    yield* Node.every("100 millis", fired.emit())
    yield* Audio.cue(fired, thud, { pan: -1 })
    yield* Audio.cue(Seat.anyone.pressed(Ui.Press), thud, { pan: 1 })
  })
}) {}
class Narrator extends Node.Service<Narrator>()("Narrator", { make: Audio.Sound.add("Voice", { clip: long }) }) {}

/** It has its sound for half a second, which is over before the gesture. */
class Early extends Node.Service<Early>()("Early", {
  make: Effect.gen(function*() {
    const phase = yield* Mode.make<{ Splash: void; Title: void }>()("Phase", "Splash", () => ({
      Splash: Audio.Sound.add("Splash", { ...loop, clip: noise, fade: "1 second" }), Title: Effect.void
    }))
    yield* Node.after("500 millis", phase.go("Title"))
  })
}) {}

/** Music on the right goes on behind the menu, and wind on the left is held. */
class Paused extends Node.Service<Paused>()("Paused", {
  make: Effect.gen(function*() {
    const phase = yield* Mode.make<{ Play: void; Menu: void }>()("Phase", "Play", () => ({
      Play: Effect.void,
      Menu: Audio.mix(music, { lowpass: 500, fade: 100 })
    }))
    yield* Node.process(Effect.gen(function*() {
      const next = (yield* asked("menu")) ? "Menu" : "Play"
      if ((yield* phase.now) !== next) yield* phase.go(next)
    }))
    yield* Audio.Sound.add("Music", { ...loop, clip: noise, pan: 1 })
    yield* Audio.Sound.add("Wind", { clip: noise, loop: true, pan: -1, playing: Effect.map(phase.now, now => now === "Play") })
  })
}) {}
/** A source that moves, and a camera at the origin that turns. */
class Space extends Node.Service<Space>()("Space", {
  make: Effect.gen(function*() {
    yield* Node.box("Engine", Node3D.bind(Effect.map(asked("right"), x => ({ x, y: 0, z: 0 }))),
      Audio.Sound.add("Sound", { clip: level, loop: true, from: Audio.point3D({ near: 5 }) }))
    yield* Node.box("Crane", Node3D.bind(Effect.map(asked("turn"), turn => ({
      x: 0, y: 0, z: 0, rotation: { x: 0, y: Math.sin(turn / 2), z: 0, w: Math.cos(turn / 2) }
    }))), Draw3D.Camera.add("Camera", {}))
  })
}) {}

const errors: string[] = []
function start(page: Effect.Effect<any, any, any>, { context }: Deck, input = Layer.empty as Layer.Layer<any>) {
  const services = Layer.mergeAll(input, Layer.provide(WebAudio.layer({ context }), Asset.layer()), Asset.layer(), Three.layer)
  Effect.runFork((page as Effect.Effect<never>).pipe(
    Effect.scoped, Effect.provide(services), Effect.catchCause(cause => Effect.sync(() => void errors.push(String(cause))))
  ))
}
const div = () => document.body.appendChild(document.createElement("div"))

// ---------------------------------------------------------------------------------------------------------------------
// 1. Five pages play before the first gesture.
// ---------------------------------------------------------------------------------------------------------------------

const [score, shots, voice, menu, early] = await Promise.all([open(), open(), open(), open(), open()])
now.chase = 1
start(Browser.run(Browser.node(Score, h => h.div("Score")), div()), score)
start(Browser.run(Browser.node(Shots, h => h.div("Shots")), div()), shots, keys)
start(Browser.run(Browser.node(Narrator, h => h.div("Narrator")), div()), voice)
start(Browser.run(Browser.node(Early, h => h.div("Early")), div()), early)
start(Browser.run(Browser.node(Paused, h => h.div("Paused")), div()), menu)
await wait(1500)
check("before the first gesture: nodes that have played for 1.5 s", score.context.state === "suspended" && errors.length === 0, {
  state: score.context.state, "samples that the device played": [score, shots, voice, menu, early].reduce((sum, { left }) => sum + left.length, 0), errors: errors.length
})
const pressed = new Promise(done => addEventListener("keydown", done, { once: true }))
console.log("KEY")
await pressed
await wait(400)
const began = first(score.left), place = head(score, "left", began + 1000), together = apart(score, began)
check("the gesture: two layers in step begin at their first sample", place === 1000 && began === first(score.right) && together.different === 0, {
  state: score.context.state, "1000 samples later the clip is at": place, "samples apart": Math.abs(began - first(score.right)), ...together
})
// The last one before the gesture waits, and can meet the next one, which is on time. The others are gone.
check("the gesture: of fifteen shots of 0.1 before it, at most the last one is heard", loudest(shots.left) < 0.21, {
  loudest: round(loudest(shots.left)), "all of them together": 1.5
})
check("the gesture: the shot of the very press that unlocked the device", loudest(shots.right) > 0.09, {
  loudest: round(loudest(shots.right)), "ms after the device ran": round(first(shots.right) / 48, 1)
})
check("the gesture: a sound whose node was gone before it", early.left.length > 4800 && loudest(early.left) === 0, { loudest: loudest(early.left) })
check("the gesture: a stream", loudest(voice.left) > 0.2, { loudest: round(loudest(voice.left)) })

// ---------------------------------------------------------------------------------------------------------------------
// 2. Layers that come and go.
// ---------------------------------------------------------------------------------------------------------------------

const least = 10_000, tail = (side: readonly number[]) => round(loudest(side.slice(-4800)))
/** The layer on the right comes in for 20 ms, and from then on both sides have to be the same. */
async function joins(change: () => void, name: string) {
  const from = score.right.length
  change()
  await wait(500)
  const it = apart(score, from + first(score.right.slice(from)) + 1200)
  check(`in step: ${name}`, it.compared > least && it.different === 0 && tail(score.right) > 0.3, it)
}
/** What takes no voice is silent. The clip has another length than the time that passes, so this place is a new one. */
async function leaves(change: () => void, name: string, left: boolean) {
  change()
  await wait(290)
  check(`in step: ${name}`, tail(score.right) === 0 && tail(score.left) > 0.3 === left, { "left layer": tail(score.left), "right layer": tail(score.right) })
}
await leaves(() => { now.chase = 0 }, "one goes to gain 0", true)
await joins(() => { now.chase = 1 }, "it comes back, as a new voice")
const slow = score.left.length
now.rate = 1.25
await wait(500)
const fast = apart(score, slow)
check("in step: both go to 1.25, compared from before the change", fast.different === 0 && fast.compared > least, fast)
await leaves(() => { now.chase = 0 }, "one goes to gain 0 at 1.25", true)
await joins(() => { now.chase = 1 }, "it comes back at 1.25")
await leaves(() => { now.playing = false }, "both are held", false)
await joins(() => { now.playing = true; now.rate = 1 }, "both go on, at 1")
await leaves(() => { now.chase = 0 }, "one goes to gain 0 once more", true)
await joins(() => { now.boss = true }, "a layer of a mode, made just now")
await leaves(() => { now.boss = false }, "the mode is left", true)
now.chase = 1
await wait(200)
const hide = (hidden: boolean) => {
  Object.defineProperty(document, "hidden", { configurable: true, value: hidden })
  document.dispatchEvent(new Event("visibilitychange"))
}
hide(true)
await wait(200)
const stood = score.context.currentTime
await wait(300)
const gone = score.context.currentTime - stood, seen = score.left.length
hide(false)
await wait(500)
const whole = apart(score, seen - 4800)
check("the page was hidden for half a second (the event is made up, the device is real)", gone === 0 && whole.different === 0 && whole.compared > least, {
  "the clock moved by": gone, ...whole
})

// ---------------------------------------------------------------------------------------------------------------------
// 3. A menu that muffles the music and holds the wind.
// ---------------------------------------------------------------------------------------------------------------------

/** Loudness of what changes from one sample to the next, which is mostly what is high. */
const high = (side: readonly number[]) => Math.sqrt(side.slice(-9600).reduce((sum, x, i, all) => sum + (i ? (x - all[i - 1]!) ** 2 : 0), 0) / 9600)
const bright = high(menu.right), share = () => high(menu.right) / bright * 100
now.menu = true
await wait(500)
let end = menu.left.length - 1
while (end > 0 && Math.abs(menu.left[end]!) < 1e-5) end--
check("the menu opens", share() < 2 && tail(menu.right) > 0.005 && tail(menu.left) === 0, {
  "high part of the music": `${round(share(), 1)} %`, "the music goes on at": tail(menu.right), "the wind": tail(menu.left)
})
const back = menu.left.length
now.menu = false
await wait(500)
const again = back + first(menu.left.slice(back)), held = head(menu, "left", end - 2400), resumed = head(menu, "left", again + 2400)
const twice = held === undefined || resumed === undefined ? NaN : ((held + 4800 - resumed + 48_000) % 24_000) / 48
check("the menu closes", share() > 98 && twice >= 0 && twice < 45, {
  "high part of the music": `${round(share(), 1)} %`, "what the wind plays twice, because it faded out": `${round(twice, 1)} ms`
})

// ---------------------------------------------------------------------------------------------------------------------
// 4. A source and a camera that move.
// ---------------------------------------------------------------------------------------------------------------------

const space = await open()
start(Browser.run(Browser.surface(Space, { size: [64, 64] }), div()), space)
await wait(1200)
const sides = () => ({ left: round(space.left.at(-1)! / 0.5), right: round(space.right.at(-1)! / 0.5) })
const heard = (name: string, left: number, right: number) => {
  const is = sides()
  check(`in space: ${name}`, Math.abs(is.left - left) < 0.01 && Math.abs(is.right - right) < 0.01, is)
}
heard("a source 5 m to the right of the camera", 0, 1)
now.right = 10
await wait(200)
heard("it is at 10 m", 0, 0.5)
now.right = 5
await wait(200)
const from = space.left.length
for (let i = 0; i <= 60; i++) {
  now.turn = Math.PI * i / 60
  await wait(16)
}
await wait(150)
heard("the camera has turned around", 1, 0)
let step = 0
for (let i = from + 1; i < space.left.length; i++) step = Math.max(step, Math.abs(space.left[i]! - space.left[i - 1]!), Math.abs(space.right[i]! - space.right[i - 1]!))
check("in space: no clicks while it turned", step < 0.002, { "largest step from one sample to the next": round(step, 5) })
check("errors of the pages", errors.length === 0, { count: errors.length, ...errors.length > 0 && { first: errors[0]!.slice(0, 600) } })
say("result", failed.length === 0 ? "all as designed" : `${failed.length} failed`)
console.log(failed.length === 0 ? "DONE" : "FAILED")
