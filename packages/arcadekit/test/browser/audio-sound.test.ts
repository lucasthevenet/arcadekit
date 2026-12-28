/** Sounds of a page on the device of the browser, heard sample by sample. The first test needs a page that nobody has touched. */
import { afterEach, expect, it, vi } from "@effect/vitest"
import { Effect, Layer, type Scope } from "effect"
import { userEvent } from "vitest/browser"
import { Mode, Node, Node2D, Node3D } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { Browser, WebAudio } from "arcadekit/browser"
import { noise, recorded, wav } from "../fixtures/audio/recorded.ts"

afterEach(() => { vi.restoreAllMocks() })

type Output = Effect.Success<typeof recorded>
const length = 24_000, content = noise(length)
/** At another place it is another sound, so a stretch of it says where in the clip it is from. */
const clip = Asset.sound("/noise.wav"), short = Asset.sound("/short.wav"), one = Asset.sound("/one.wav")
const files = (rate: number): Readonly<Record<string, ArrayBuffer>> => ({
  "/noise.wav": wav(content, rate), "/short.wav": wav(content.slice(0, 4800), rate), "/one.wav": wav(new Int16Array(4800).fill(32767), rate)
})
const layer = ({ context }: Output, settings: WebAudio.Settings = {}) => Layer.provideMerge(
  WebAudio.layer({ context, ...settings }),
  Asset.layer({ fetch: async url => new Response(files(context.sampleRate)[String(url)]!.slice(0)) })
)
/** Run a page until the scope closes. */
const open = (make: Effect.Effect<unknown, never, any>, name = "Page") => Effect.gen(function*() {
  class Page extends Node.Service<Page>()(name, { make: Effect.asVoid(make) as Effect.Effect<void, never, Audio.Mixer> }) {}
  const target = document.body.appendChild(document.createElement("div"))
  yield* Effect.addFinalizer(() => Effect.sync(() => target.remove()))
  yield* Effect.forkScoped(Browser.run(Browser.node(Page, h => h.div()), target))
}) as Effect.Effect<void, never, Audio.Mixer | Scope.Scope>
/** The same on another device than the one of the test. */
const openOn = (output: Output, make: Effect.Effect<unknown, never, any>, name: string) =>
  Effect.flatMap(Layer.build(layer(output)), device => Effect.provide(open(make, name), device))
const click = Effect.promise(() => userEvent.click(document.body))
const box = <A>(value: A) => {
  const held = { now: value }
  return Object.assign(held, { get: Effect.sync(() => held.now) })
}
const address = (file: ArrayBuffer) => Effect.acquireRelease(
  Effect.sync(() => URL.createObjectURL(new Blob([file], { type: "audio/wav" }))),
  url => Effect.sync(() => URL.revokeObjectURL(url))
)
const url = (rate: number, name: string) => address(files(rate)[name]!)
/** Five seconds of the same value. */
const tone = (rate: number) => address(wav(new Int16Array(5 * rate).fill(32767), rate))

const first = (side: readonly number[], from = 0) => side.findIndex((sample, i) => i >= from && Math.abs(sample) > 1e-4)
const loudest = (side: readonly number[]) => side.reduce((most, x) => Math.max(most, Math.abs(x)), 0)
const jump = (side: readonly number[]) => side.reduce((most, x, i) => i ? Math.max(most, Math.abs(x - side[i - 1]!)) : 0, 0)
/** Where in the noise this stretch of an output is from, or nothing when it is no part of it. */
function head(side: readonly number[], at: number, gain = 1) {
  const heard = side.slice(at, at + 64)
  for (let place = 0; place < length; place++) {
    let i = 0
    while (i < 64 && Math.abs(heard[i]! - gain * content[(place + i) % length]! / 32768) < 0.001) i++
    if (i === 64) return place
  }
  return undefined
}
/** How many samples of the two sides differ from here on. */
const apart = ({ left, right }: Output, from: number) => left.slice(from).filter((x, i) => Math.abs(x - (right[from + i] ?? x)) > 1e-3).length

it.live("before the first gesture time stands still, and with it a sound plays from its first sample", () => Effect.gen(function*() {
  const music = yield* recorded, gone = yield* recorded, song = yield* recorded, shots = yield* recorded
  expect(music.context.state).toBe("suspended")
  let ends = 0, down = false
  // Some ticks pass between the click and a device that runs, on some machines more than on others.
  const resume = shots.context.resume.bind(shots.context)
  shots.context.resume = () => new Promise(resolve => setTimeout(resolve, 60)).then(resume)
  document.addEventListener("pointerdown", () => { down = true }, { once: true })
  yield* Effect.gen(function*() {
    yield* open(Effect.gen(function*() {
      yield* Audio.Sound.add("Left", { clip, loop: true, pan: -1 })
      const { ended } = yield* Audio.Sound.add("Short", { clip: short, pan: 1 })
      yield* Node.connect(ended, () => Effect.sync(() => void ends++))
    }))
    yield* openOn(gone, Effect.gen(function*() {
      const phase = yield* Mode.make<{ Splash: void; Title: void }>()("Phase", "Splash", () => ({
        Splash: Audio.Sound.add("Splash", { clip, loop: true, fade: "2 seconds" }), Title: Effect.void
      }))
      yield* Node.after("300 millis", phase.go("Title"))
    }), "Early")
    const address = yield* url(song.context.sampleRate, "/noise.wav")
    yield* openOn(song, Audio.Sound.add("Song", { clip: Audio.stream(address), loop: true, pan: -1 }), "Radio")
    // A bell on the left twenty times a second, until just before the click, and what the click itself does on the right.
    yield* openOn(shots, Effect.gen(function*() {
      const rung = yield* Node.signal(), pressed = yield* Node.signal(), ringing = yield* Node.every("50 millis", rung.emit())
      yield* Node.after("800 millis", ringing.stop)
      yield* Audio.cue(rung, short, { pan: -1 })
      yield* Audio.cue(pressed, short, { pan: 1 })
      yield* Node.process(Effect.suspend(() => {
        if (!down) return Effect.void
        down = false
        return pressed.emit()
      }))
    }), "Shots")
    yield* Effect.sleep(1300)
    expect((yield* Audio.stats)).toMatchObject({ state: "locked", voices: 2 })
    expect(music.context.currentTime + music.left.length + ends).toBe(0)
    yield* click
    yield* Effect.sleep(700)
    expect((yield* Audio.stats)).toMatchObject({ state: "running", voices: 1 })
  }).pipe(Effect.scoped, Effect.provide(layer(music)))
  const start = first(music.left)
  expect(head(music.left, start + 1000)).toBe(1000)
  expect(first(music.right)).toBe(start)
  expect(ends).toBe(1)
  // It would have faded out for two seconds.
  expect(gone.context.currentTime).toBeGreaterThan(0.3)
  expect(loudest(gone.left)).toBe(0)
  // The shot of the press is there from its first sample, and once. The bells were too long ago.
  const shot = first(shots.right)
  expect(shot).toBeGreaterThan(-1)
  expect(shots.context.currentTime).toBeGreaterThan(0.3)
  expect(head(shots.right, shot)).toBeLessThan(8)
  expect(loudest(shots.right.slice(shot + 4800 + 128))).toBe(0)
  expect(loudest(shots.left)).toBeLessThan(1e-6)
  // A stream has no exact start, and still nothing of it is lost.
  const began = first(song.left)
  expect(began).toBeGreaterThan(-1)
  expect(head(song.left, began + 4800)).toBeLessThan(4800 + 480)
}))

/** A loop on the left that plays all the time, and one on the right that a test changes. */
const beside = (props: Partial<Omit<Audio.SoundProps, "from">>, change: (output: Output) => Effect.Effect<void>) => Effect.gen(function*() {
  const output = yield* recorded
  yield* Effect.gen(function*() {
    yield* click
    yield* open(Effect.gen(function*() {
      yield* Audio.Sound.add("Left", { clip, loop: true, pan: -1, ...props.rate !== undefined && { rate: props.rate } })
      yield* Audio.Sound.add("Right", { clip, loop: true, pan: 1, ...props })
    }))
    yield* Effect.sleep(300)
    yield* change(output)
  }).pipe(Effect.scoped, Effect.provide(layer(output)))
})

it.live("a sound that was silent is on the same sample as one that was not, also at another rate", () => {
  const gain = box(1), rate = box(1)
  return beside({ gain: gain.get, rate: rate.get }, output => Effect.gen(function*() {
    const { right } = output
    for (const next of [1, 1.25]) {
      rate.now = next
      yield* Effect.sleep(150)
      gain.now = 0
      yield* Effect.sleep(250)
      expect(loudest(right.slice(-2400))).toBe(0)
      const from = right.length
      gain.now = 1
      yield* Effect.sleep(300)
      const back = first(right, from)
      expect(back).toBeGreaterThan(-1)
      // It comes in for 20 ms.
      expect(output.left.length - back).toBeGreaterThan(4800)
      expect(apart(output, back + 1200)).toBe(0)
    }
  }))
})

it.live("all sounds of a tick go by one time, however long the tick takes", () => {
  const playing = box(true)
  // The device goes on for some blocks between the left one and the right one.
  const slow = Effect.sync(() => {
    const from = performance.now()
    while (performance.now() - from < 12) { /* It takes its time. */ }
    return 1
  })
  return Effect.gen(function*() {
    const output = yield* recorded, { left, right } = output
    yield* Effect.gen(function*() {
      yield* click
      yield* open(Effect.gen(function*() {
        yield* Audio.Sound.add("Left", { clip, loop: true, pan: -1, playing: playing.get })
        yield* Audio.Sound.add("Right", { clip, loop: true, pan: 1, playing: playing.get, gain: slow })
      }))
      yield* Effect.sleep(400)
      playing.now = false
      yield* Effect.sleep(300)
      const held = left.length
      playing.now = true
      yield* Effect.sleep(400)
      const start = first(left), again = first(left, held)
      expect(Math.min(start, again)).toBeGreaterThan(-1)
      // It comes in for 20 ms.
      for (const from of [start, again + 1200]) expect(left.slice(from, from + 4800).filter((x, i) => Math.abs(x - right[from + i]!) > 1e-3)).toEqual([])
    }).pipe(Effect.scoped, Effect.provide(layer(output)))
  })
})

it.live("a sound that was held goes on where it was", () => {
  const playing = box(true)
  return beside({ playing: playing.get }, ({ right }) => Effect.gen(function*() {
    yield* Effect.sleep(100)
    playing.now = false
    yield* Effect.sleep(300)
    let end = right.length - 1
    while (Math.abs(right[end]!) < 1e-5) end--
    const from = right.length
    playing.now = true
    yield* Effect.sleep(200)
    const held = head(right, end - 2400), again = head(right, first(right, from) + 2400)
    // Neither is in the 20 ms of a fade, and what faded out is played again.
    const twice = (held! + 4800 - again! + length) % length / 48
    expect(twice).toBeGreaterThanOrEqual(0)
    expect(twice).toBeLessThan(60)
  }))
})

/** The event is made up, and the device is real. */
const hide = (hidden: boolean) => Effect.sync(() => {
  if (hidden) Object.defineProperty(document, "hidden", { configurable: true, value: true })
  else Reflect.deleteProperty(document, "hidden")
  document.dispatchEvent(new Event("visibilitychange"))
})

it.live("a hidden page stands still, and goes on where it was", () => Effect.gen(function*() {
  const output = yield* recorded, address = yield* url(output.context.sampleRate, "/noise.wav"), { context, left, right } = output
  yield* Effect.gen(function*() {
    yield* click
    yield* open(Effect.gen(function*() {
      yield* Audio.Sound.add("Left", { clip, loop: true, pan: -1 })
      yield* Audio.Sound.add("Right", { clip: Audio.stream(address), loop: true, pan: 1 })
    }))
    yield* Effect.sleep(600)
    yield* hide(true)
    yield* Effect.sleep(100)
    const time = context.currentTime, heard = left.length
    expect((yield* Audio.stats).state).toBe("hidden")
    yield* Effect.sleep(700)
    expect(context.currentTime).toBe(time)
    yield* hide(false)
    yield* Effect.sleep(400)
    expect((yield* Audio.stats).state).toBe("running")
    const place = head(left, heard - 4800)!
    expect(head(left, heard + 4800)).toBe((place + 9600) % length)
    // The stream did not run ahead for the 700 ms.
    const before = head(right, heard - 4800)!, after = head(right, heard + 9600)!
    expect(Math.abs((after - before + length) % length - 14_400)).toBeLessThan(2400)
  }).pipe(Effect.scoped, Effect.ensuring(hide(false)), Effect.provide(layer(output)))
}))

it.live("a sound that goes while a call has the device is not heard after it", () => Effect.gen(function*() {
  const output = yield* recorded, { left } = output, on = box(true)
  yield* Effect.gen(function*() {
    yield* click
    yield* open(Effect.gen(function*() {
      const phase = yield* Mode.make<{ On: void; Off: void }>()("Phase", "On", () => ({
        On: Audio.Sound.add("Tone", { clip: one, loop: true, fade: "2 seconds" }), Off: Effect.void
      }))
      yield* Node.process(Effect.suspend(() => on.now ? Effect.void : phase.go("Off")))
    }))
    yield* Effect.sleep(500)
    expect(loudest(left)).toBeGreaterThan(0.05)
    // The page is still shown, so it goes on.
    yield* Effect.promise(() => output.context.suspend())
    on.now = false
    yield* Effect.sleep(100)
    const from = left.length
    yield* Effect.promise(() => output.context.resume())
    yield* Effect.sleep(300)
    expect((yield* Audio.stats).state).toBe("running")
    expect(loudest(left.slice(from))).toBe(0)
  }).pipe(Effect.scoped, Effect.provide(layer(output)))
}))

it.live("a stream ends once, goes on where it was held, and says when there is none", () => Effect.gen(function*() {
  const output = yield* recorded, { right } = output, address = yield* url(output.context.sampleRate, "/noise.wav")
  const ends: string[] = [], playing = box(true)
  yield* Effect.gen(function*() {
    yield* click
    yield* open(Effect.gen(function*() {
      for (const [name, props] of Object.entries({
        Song: { clip: Audio.stream(address), pan: 1, playing: playing.get }, Missing: { clip: Audio.stream(address + "-gone"), loop: true }
      })) {
        const { ended } = yield* Audio.Sound.add(name, props)
        yield* Node.connect(ended, () => Effect.sync(() => void ends.push(name)))
      }
    }))
    yield* Effect.sleep(300)
    expect(ends).toEqual(["Missing"])
    playing.now = false
    yield* Effect.sleep(500)
    let end = right.length - 1
    while (Math.abs(right[end]!) < 1e-5) end--
    const from = right.length, held = head(right, end - 2400)!
    playing.now = true
    yield* Effect.sleep(200)
    const again = head(right, first(right, from) + 2400)!
    expect(Math.abs(held + 4800 - again) / 48).toBeLessThan(100)
    expect(ends).toEqual(["Missing"])
    yield* Effect.sleep(600)
    expect(ends).toEqual(["Missing", "Song"])
    expect((yield* Audio.stats).voices).toBe(0)
  }).pipe(Effect.scoped, Effect.provide(layer(output)))
}))

it.live("a stream that the browser refuses plays with the next gesture", () => Effect.gen(function*() {
  const output = yield* recorded, address = yield* url(output.context.sampleRate, "/noise.wav"), play = HTMLMediaElement.prototype.play
  let allowed = false
  // Some let an element play only from a gesture, although the device runs already.
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function(this: HTMLMediaElement) {
    return allowed ? play.call(this) : Promise.reject(new DOMException("Not from here", "NotAllowedError"))
  })
  yield* Effect.gen(function*() {
    yield* click
    yield* open(Audio.Sound.add("Song", { clip: Audio.stream(address), loop: true }))
    yield* Effect.sleep(300)
    expect(loudest(output.left)).toBe(0)
    allowed = true
    yield* click
    yield* Effect.sleep(300)
    expect(loudest(output.left)).toBeGreaterThan(0.1)
  }).pipe(Effect.scoped, Effect.provide(layer(output)))
}))

it.live("a sound fades in, to a new gain and out, through the gain of its bus, and never clicks", () => Effect.gen(function*() {
  const output = yield* recorded, { left } = output, { sampleRate } = output.context, gain = box(1), on = box(true)
  const music = Audio.bus("music", { gain: 0.5 })
  yield* Effect.gen(function*() {
    yield* click
    yield* open(Effect.gen(function*() {
      const phase = yield* Mode.make<{ On: void; Off: void }>()("Phase", "On", () => ({
        On: Audio.Sound.add("Tone", { clip: one, loop: true, pan: -1, bus: music, gain: gain.get, fade: "200 millis" }), Off: Effect.void
      }))
      yield* Node.process(Effect.suspend(() => on.now ? Effect.void : phase.go("Off")))
    }))
    yield* Effect.sleep(400)
    expect(left[first(left) + sampleRate / 10]).toBeCloseTo(0.25, 1)
    expect(left.at(-1)).toBeCloseTo(0.5, 3)
    gain.now = 0.4
    // Another one in the middle of the first.
    yield* Effect.sleep(100)
    gain.now = 0.6
    yield* Effect.sleep(400)
    expect(left.at(-1)).toBeCloseTo(0.3, 3)
    on.now = false
    yield* Effect.sleep(100)
    expect(left.at(-1)).toBeGreaterThan(0.01)
    yield* Effect.sleep(300)
    expect(left.at(-1)).toBe(0)
    expect((yield* Audio.stats)).toMatchObject({ voices: 0, buses: { music: { gain: 0.5 } } })
    expect(jump(left)).toBeLessThan(0.02)
  }).pipe(Effect.scoped, Effect.provide(layer(output)))
}))

it.live("a filter and a side that move while it plays do not click, and leave the sample where it is", () => {
  const lowpass = box<number>(20_000), pan = box(1)
  return beside({ lowpass: lowpass.get, pan: pan.get }, ({ right }) => Effect.gen(function*() {
    const high = () => Math.sqrt(right.slice(-4800).reduce((sum, x, i, all) => sum + (i ? (x - all[i - 1]!) ** 2 : 0), 0) / 4800)
    const bright = high()
    lowpass.now = 500
    yield* Effect.sleep(300)
    expect(high() / bright).toBeLessThan(0.02)
    pan.now = -1
    yield* Effect.sleep(200)
    expect(loudest(right.slice(-2400))).toBeLessThan(1e-3)
  }))
})

it.live("a shot starts at once on a device that runs, plays to its end without its node, and gives its voice back", () => Effect.gen(function*() {
  const output = yield* recorded, { left, right } = output
  yield* Effect.gen(function*() {
    yield* click
    yield* open(Effect.gen(function*() {
      const now = yield* Node.signal()
      const phase = yield* Mode.make<{ There: void; Gone: void }>()("Phase", "There", () => ({
        There: Audio.cue(now, short, () => ({ pan: -1, rate: 0.5 })), Gone: Effect.void
      }))
      yield* Audio.Sound.add("Beside", { clip, loop: true, pan: 1 })
      yield* Node.after("300 millis", Effect.andThen(now.emit(), phase.go("Gone")))
    }))
    yield* Effect.sleep(400)
    expect((yield* Audio.stats).voices).toBe(2)
    yield* Effect.sleep(400)
    expect((yield* Audio.stats).voices).toBe(1)
  }).pipe(Effect.scoped, Effect.provide(layer(output)))
  const start = first(left), end = left.length - [...left].reverse().findIndex(sample => Math.abs(sample) > 1e-4)
  expect(start).toBeGreaterThan(-1)
  expect(first(right)).toBeGreaterThan(-1)
  // A tenth of a second at half the speed.
  expect(Math.abs(end - start - 9600)).toBeLessThan(32)
}))

it.live("a decoded clip is shared, and prepare loads it on a device that stands still", () => Effect.gen(function*() {
  const output = yield* recorded, { context } = output
  yield* Effect.promise(() => context.suspend())
  let decodes = 0
  const decode = context.decodeAudioData.bind(context)
  context.decodeAudioData = (...args: Parameters<typeof decode>) => {
    decodes++
    return decode(...args)
  }
  yield* Effect.gen(function*() {
    yield* Audio.prepare(clip, short)
    yield* open(Effect.andThen(Audio.Sound.add("One", { clip }), Audio.Sound.add("Two", { clip })))
    yield* Effect.sleep(200)
    expect((yield* Audio.stats).voices).toBe(2)
    expect(decodes).toBe(2)
    expect((yield* Asset.stats).leases).toBeGreaterThan(0)
  }).pipe(Effect.scoped, Effect.andThen(Effect.gen(function*() {
    // The page is gone, and with it what it had loaded.
    expect((yield* Audio.stats).voices).toBe(0)
    expect((yield* Asset.stats).leases).toBe(0)
  })), Effect.provide(layer(output)))
}))

it.live("a gesture that the browser leaves waiting does not hold back the next one, and none counts once the device is gone", () => Effect.gen(function*() {
  const output = yield* recorded, { context } = output, resume = context.resume.bind(context)
  // The tests before this one have clicked already, so the browser would let it run.
  yield* Effect.promise(() => context.suspend())
  let asked = 0
  context.resume = () => ++asked === 1 ? new Promise(() => {}) : resume()
  const press = Effect.sync(() => void document.body.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true })))
  yield* Effect.gen(function*() {
    yield* press
    yield* Effect.sleep(50)
    expect((yield* Audio.stats).state).toBe("locked")
    yield* click
    yield* Effect.sleep(200)
    expect((yield* Audio.stats).state).toBe("running")
    // A device that runs is left alone.
    const before = asked
    yield* press
    expect(asked).toBe(before)
  }).pipe(Effect.scoped, Effect.provide(layer(output)))
  yield* Effect.promise(() => context.suspend())
  const before = asked
  yield* press
  expect(asked).toBe(before)
}))

it.live("a device that is not there is a failure", () => Effect.gen(function*() {
  const context = new AudioContext()
  yield* Effect.promise(() => context.close())
  const error = yield* Effect.flip(Effect.scoped(Layer.build(Layer.provide(WebAudio.layer({ context }), Asset.layer()))))
  expect(error).toMatchObject({ _tag: "AudioError", reason: "unavailable" })
}))

it.live("a sound is at the side and as loud as its place says, and moves there without a click", () => Effect.gen(function*() {
  const output = yield* recorded, { left, right } = output, at = box({ x: 0, y: 0, z: -2 }), marks: number[] = []
  const settle = (next: typeof at.now) => Effect.gen(function*() {
    at.now = next
    yield* Effect.sleep(300)
    marks.push(left.length - 1)
  })
  yield* Effect.gen(function*() {
    yield* click
    // Without a camera the ears are at the origin, and look along -z.
    yield* open(Node.box("Source", Node3D.bind(at.get), Audio.Sound.add("One", { clip: one, loop: true, from: Audio.point3D({ near: 2, far: 42 }) })))
    // How long it takes to load and start is up to the machine.
    yield* Effect.promise(() => vi.waitFor(() => expect(first(left)).toBeGreaterThan(-1), 5000))
    for (const next of [{ x: 0, y: 0, z: -2 }, { x: 4, y: 0, z: 0 }, { x: -4, y: 0, z: 0 }]) yield* settle(next)
    expect((yield* Audio.stats).voices).toBe(1)
    yield* settle({ x: 42, y: 0, z: 0 })
    expect((yield* Audio.stats).voices).toBe(0)
  }).pipe(Effect.scoped, Effect.provide(layer(output)))
  // The panner gives each side of a middle sound the same power, and all of it to one side at the end.
  const half = 0.5 * 38 / 40, middle = Math.SQRT1_2, sides = marks.map(at => [left[at]!, right[at]!])
  for (const [i, [l, r]] of [[middle, middle], [0, half], [half, 0]].entries()) {
    expect(sides[i]![0]).toBeCloseTo(l!, 2)
    expect(sides[i]![1]).toBeCloseTo(r!, 2)
  }
  // Nothing is recorded while nothing plays, so the end of it is the end of the way out.
  expect(Math.max(loudest(left.slice(-8)), loudest(right.slice(-8)))).toBeLessThan(0.01)
  // The clip has the same value all along, so every step in the output is one that a move made.
  const from = first(left) + 100
  expect(Math.max(jump(left.slice(from)), jump(right.slice(from)))).toBeLessThan(0.01)
}))

it.live("a stream is as loud as its place says from its first sample", () => Effect.gen(function*() {
  const output = yield* recorded, { context: { sampleRate }, left } = output
  const address = yield* tone(sampleRate), { setValueAtTime } = AudioParam.prototype
  // As if the device came late to every change.
  vi.spyOn(AudioParam.prototype, "setValueAtTime").mockImplementation(function(this: AudioParam, value, at) {
    return Reflect.apply(setValueAtTime, this, [value, at + 0.1])
  })
  yield* Effect.gen(function*() {
    yield* click
    yield* open(Node.box("Source", Node3D.bind(Effect.succeed({ x: -4, y: 0, z: 0 })), Audio.Sound.add("One", {
      clip: Audio.stream(address), loop: true, from: Audio.point3D({ near: 2, far: 42 })
    })))
    yield* Effect.promise(() => vi.waitFor(() => expect(first(left)).toBeGreaterThan(-1), 5000))
  }).pipe(Effect.scoped, Effect.provide(layer(output)))
  expect(loudest(left)).toBeCloseTo(0.5 * 38 / 40, 2)
}))

it.live.each(["clip", "stream"])("a %s that plays changes after what the device has rendered, so it goes without a click", kind => Effect.gen(function*() {
  const output = yield* recorded, { context, left } = output, { sampleRate } = context, x = box(-4)
  const address = yield* tone(sampleRate)
  /** How far ahead of the clock each change begins. The device renders a whole block while the clock says when that began. */
  const ahead: number[] = [], { setValueAtTime } = AudioParam.prototype
  yield* Effect.gen(function*() {
    yield* click
    yield* open(Effect.gen(function*() {
      const phase = yield* Mode.make<{ On: void; Off: void }>()("Phase", "On", () => ({
        On: Node.box("Source", Node3D.bind(Effect.map(x.get, x => ({ x, y: 0, z: 0 }))), Audio.Sound.add("One", {
          clip: kind === "clip" ? one : Audio.stream(address), loop: true, from: Audio.point3D({ near: 2, far: 42 })
        })),
        Off: Effect.void
      }))
      yield* Node.process(Effect.suspend(() => x.now === 0 ? phase.go("Off") : Effect.void))
    }))
    yield* Effect.promise(() => vi.waitFor(() => expect(loudest(left)).toBeGreaterThan(0.47), 5000))
    vi.spyOn(AudioParam.prototype, "setValueAtTime").mockImplementation(function(this: AudioParam, value, at) {
      ahead.push(at - context.currentTime)
      return Reflect.apply(setValueAtTime, this, [value, at])
    })
    for (const next of [-20, 0]) {
      const before = ahead.length
      x.now = next
      yield* Effect.sleep(300)
      expect(ahead.length).toBeGreaterThan(before)
    }
  }).pipe(Effect.scoped, Effect.provide(layer(output)))
  expect(Math.min(...ahead)).toBeGreaterThan(128 / sampleRate)
  expect(Math.abs(left.at(-1)!)).toBeLessThan(0.01)
  // It has the same value all along once it is there.
  expect(jump(left.slice(left.findIndex(sample => sample > 0.47)))).toBeLessThan(0.02)
}))

it.live("a hidden source that comes near is on the same sample as one that was near all along", () => Effect.gen(function*() {
  const output = yield* recorded, x = box(-900)
  yield* Effect.gen(function*() {
    yield* click
    yield* open(Effect.gen(function*() {
      yield* Audio.ears2D
      yield* Audio.Sound.add("Left", { clip, loop: true, pan: -1 })
      yield* Node.box("Source", Node2D.bind(Effect.map(x.get, x => ({ x, y: 0 }))), Audio.Sound.add("Right", { clip, loop: true, from: Audio.point2D({ near: 100, far: 800 }) }))
    }))
    yield* Effect.sleep(300)
    expect(loudest(output.right)).toBe(0)
    x.now = 100
    yield* Effect.sleep(400)
  }).pipe(Effect.scoped, Effect.provide(layer(output)))
  const start = first(output.right)
  expect(start).toBeGreaterThan(0)
  expect(apart(output, start + 4800)).toBe(0)
}))
