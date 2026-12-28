/** What is heard of a `Sound`, on the silent device and its exact time. A clip lasts one second, and a tick a sixtieth of it. */
import { Cause, Effect, Exit, Layer, Logger } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Mode, Node, Player, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { Browser, WebAudio } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { many } from "./hosting.ts"
import { inRoom, pressing } from "./page-room.ts"

const sound = (name: string) => Asset.sound(`/${name}.ogg`), nameOf = (url: string) => url.replace(/^\/|\.ogg$/g, "")
type Tick = (times?: number) => Effect.Effect<void>
/** Run a page, and collect what its device is told. */
const heardOn = async (
  make: Effect.Effect<unknown, never, any>, test: (tick: Tick, heard: Audio.Trace[]) => Effect.Effect<void, never, Audio.Mixer>,
  settings: Audio.SilentSettings = {}
) => {
  class Page extends Node.Service<Page>()("Page", { make: Effect.asVoid(make) as Effect.Effect<void, never, Audio.Mixer> }) {}
  const heard: Audio.Trace[] = []
  await Effect.runPromise(Effect.gen(function*() {
    const story = yield* Story.run(Browser.node(Page, h => h.div()))
    yield* test(((times = 1) => Effect.repeat(story.tick(), { times: times - 1 })) as Tick, heard)
  }).pipe(Effect.scoped, Effect.provide(Audio.silent({ ...settings, trace: event => void heard.push(event) }))) as Effect.Effect<void>)
}
const of = <T extends Audio.Trace["_tag"]>(heard: readonly Audio.Trace[], tag: T) =>
  heard.filter((it): it is Extract<Audio.Trace, { readonly _tag: T }> => it._tag === tag)
const starts = (heard: readonly Audio.Trace[], name: string) => of(heard, "Start").filter(it => nameOf(it.url) === name)
const told = (heard: readonly Audio.Trace[]) =>
  heard.flatMap(it => "url" in it ? [`${nameOf(it.url)} ${it._tag}`] : [])
/** Something that a test changes while the page runs. */
const box = <A>(value: A) => {
  const held = { now: value }
  return Object.assign(held, { get: Effect.sync(() => held.now) })
}
/** Its place in a loop of one second is the time since it began, less the time that it was held. */
const isInPlace = ([first, again]: readonly { readonly at: number; readonly offset: number }[], held = 0) =>
  expect(again!.offset).toBeCloseTo((again!.at - first!.at - held) % 1, 5)

describe("a sound", () => {
  it("plays from its start while its node is there, and goes with it", async () => {
    const on = box(true)
    await heardOn(Effect.gen(function*() {
      const phase = yield* Mode.make<{ On: void; Off: void }>()("Phase", "On", () => ({
        On: Audio.Sound.add("Hum", { clip: sound("hum"), loop: true, gain: 0.5, rate: 2, pan: -1, lowpass: 900 }), Off: Effect.void
      }))
      yield* Node.process(Effect.suspend(() => on.now ? Effect.void : phase.go("Off")))
    }), (tick, heard) => Effect.gen(function*() {
      yield* tick(100)
      expect(heard).toHaveLength(1)
      expect(heard[0]).toMatchObject({
        _tag: "Start", url: "/hum.ogg", offset: 0, gain: 0.5, rate: 2, loop: true, bus: "master", look: { near: 1, pan: -1, lowpass: 900 }
      })
      on.now = false
      yield* tick(100)
      expect(told(heard)).toEqual(["hum Start", "hum Stop"])
    }))
  })

  it("says when it came to its end, also when it cannot be heard, and at the rate it had", async () => {
    const ends: string[] = [], at = box(1)
    await heardOn(Effect.gen(function*() {
      for (const [name, props] of Object.entries({ Loud: {}, Silent: { gain: 0 }, Fast: { rate: 2 }, Turned: { rate: at.get }, Loop: { loop: true } })) {
        const { ended } = yield* Audio.Sound.add(name, { clip: sound(name), ...props })
        yield* Node.connect(ended, () => Effect.sync(() => void ends.push(name)))
      }
    }), (tick, heard) => Effect.gen(function*() {
      yield* tick(28)
      expect(ends).toEqual([])
      yield* tick(5)
      expect(ends).toEqual(["Fast"])
      // Half of it is over, and the rest takes a second.
      at.now = 0.5
      yield* tick(26)
      expect(ends).toEqual(["Fast"])
      yield* tick(5)
      expect(ends).toEqual(["Fast", "Loud", "Silent"])
      yield* tick(24)
      expect(ends).toEqual(["Fast", "Loud", "Silent"])
      yield* tick(5)
      expect(ends).toEqual(["Fast", "Loud", "Silent", "Turned"])
      yield* tick(100)
      expect(ends).toHaveLength(4)
      expect(told(heard)).toEqual(["Loud Start", "Fast Start", "Turned Start", "Loop Start", "Fast End", "Loud End", "Turned End"])
      expect((yield* Audio.stats).voices).toBe(1)
    }))
  })

  it("holds its place while it does not play, and moves on while it is silent", async () => {
    const playing = box(true), gain = box(1)
    await heardOn(Effect.gen(function*() {
      yield* Audio.Sound.add("Held", { clip: sound("held"), loop: true, playing: playing.get })
      yield* Audio.Sound.add("Mute", { clip: sound("mute"), loop: true, gain: gain.get })
    }), (tick, heard) => Effect.gen(function*() {
      yield* tick(20)
      playing.now = false
      gain.now = 0
      yield* tick(21)
      expect(told(heard).slice(2)).toEqual(["held Stop", "mute Stop"])
      expect((yield* Audio.stats).voices).toBe(0)
      playing.now = true
      gain.now = 1
      yield* tick(20)
      isInPlace(starts(heard, "held"), 21 / 60)
      isInPlace(starts(heard, "mute"))
      expect(starts(heard, "mute")[1]!.offset).toBeCloseTo(41 / 60, 5)
    }))
  })

  it("is heard the same while the time of its node stands still, as a cue, a mix and sounds in step are", async () => {
    const music = Audio.bus("music", { gain: 0.8 })
    const heardAt = async (scale: number) => {
      const gain = box(1), rate = box(1), loud = box(1), ends: string[] = [], all: Audio.Trace[] = []
      class Still extends Node.Service<Still>()("Still", {
        make: Effect.fnUntraced(function*({ rang }: { readonly rang: Node.Heard<void> }) {
          const { ended } = yield* Audio.Sound.add("Hum", { clip: sound("hum"), gain: gain.get })
          yield* Node.connect(ended, () => Effect.sync(() => void ends.push("hum")))
          yield* Audio.cue(rang, sound("bell"))
          yield* Audio.mix(music, { gain: loud.get })
          yield* Audio.inStep({ rate: rate.get })
          for (const name of ["one", "two"]) yield* Audio.Sound.add(name, { clip: sound(name), loop: true, bus: music })
        })
      }) {}
      await heardOn(Effect.gen(function*() {
        const rang = yield* Node.signal()
        yield* Node.after("200 millis", rang.emit())
        yield* Node.box("Slow", Node.timeScale(scale), Still.add("Still", { rang }))
      }), (tick, heard) => Effect.gen(function*() {
        yield* tick(20)
        gain.now = 0.5
        rate.now = 2
        loud.now = 0.25
        yield* tick(100)
        all.push(...heard)
      }))
      return { all, ends }
    }
    const still = await heardAt(0)
    expect(still).toEqual(await heardAt(1))
    expect(still.ends).toEqual(["hum"])
    expect(told(still.all)).toEqual(expect.arrayContaining(["hum Start", "hum End", "bell Start", "bell End", "one Start", "two Start"]))
    expect(new Set(still.all.map(({ _tag }) => _tag))).toEqual(new Set(["Start", "Bus", "Gain", "Rate", "End"]))
  })

  it("tells its voice what changed, and only that", async () => {
    const gain = box(1), rate = box(1), pan = box(0), lowpass = box<number>(20_000)
    await heardOn(Audio.Sound.add("Hum", {
      clip: sound("hum"), loop: true, gain: gain.get, rate: rate.get, pan: pan.get, lowpass: lowpass.get
    }), (tick, heard) => Effect.gen(function*() {
      yield* tick(3)
      gain.now = 0.5
      yield* tick(3)
      rate.now = 1.5
      yield* tick(3)
      pan.now = 1
      yield* tick(3)
      lowpass.now = 500
      yield* tick(3)
      expect(heard.slice(1)).toEqual([
        { _tag: "Gain", id: 0, to: 0.5 }, { _tag: "Rate", id: 0, to: 1.5 },
        { _tag: "Look", id: 0, look: { near: 1, pan: 1, lowpass: 20_000 } }, { _tag: "Look", id: 0, look: { near: 1, pan: 1, lowpass: 500 } }
      ])
    }))
  })

  it.each([
    [{ gain: -1 }, "`gain` is -1"], [{ gain: NaN }, "`gain` is NaN"], [{ rate: 0 }, "`rate` is 0"], [{ pan: 2 }, "`pan` is 2"],
    [{ lowpass: 5 }, "`lowpass` is 5"]
  ])("refuses %o, given or bound", async (props, says) => {
    const [[key, value]] = Object.entries(props) as [[string, number]]
    for (const given of [value, Effect.succeed(value)]) {
      const exit = await Effect.runPromiseExit(Effect.promise(() =>
        heardOn(Audio.Sound.add("Hum", { clip: sound("hum"), [key]: given }), tick => tick(2))))
      expect(Exit.isFailure(exit) && Cause.pretty(exit.cause)).toContain(says)
    }
  })
})

describe("voices", () => {
  it("go to what matters more, and a sound comes back where it would be", async () => {
    const boom = box(0)
    await heardOn(Effect.gen(function*() {
      yield* Audio.Sound.add("Hum", { clip: sound("hum"), loop: true })
      yield* Audio.Sound.add("Boom", { clip: sound("boom"), priority: 1, gain: boom.get })
    }), (tick, heard) => Effect.gen(function*() {
      yield* tick(30)
      boom.now = 1
      yield* tick(60)
      expect(told(heard)).toEqual(["hum Start", "hum Stop", "boom Start", "boom End", "hum Start"])
      isInPlace(starts(heard, "hum"))
    }), { maxVoices: 1 })
  })

  it("go to the newest of equals, and the one that lost its own waits for room", async () => {
    const third = box(false)
    await heardOn(Effect.gen(function*() {
      yield* Audio.Sound.add("One", { clip: sound("one"), loop: true })
      yield* Audio.Sound.add("Two", { clip: sound("two"), loop: true })
      yield* Audio.Sound.add("Three", { clip: sound("three"), loop: true, playing: third.get })
    }), (tick, heard) => Effect.gen(function*() {
      yield* tick(10)
      third.now = true
      yield* tick(50)
      expect(told(heard)).toEqual(["one Start", "two Start", "one Stop", "three Start"])
      third.now = false
      yield* tick(10)
      expect(told(heard).slice(4)).toEqual(["three Stop", "one Start"])
      isInPlace(starts(heard, "one"))
    }), { maxVoices: 2 })
  })

  it("of a bus are not more than it has, whatever is free", async () => {
    const steps = Audio.bus("steps", { maxVoices: 1, gain: 0.5 })
    await heardOn(Effect.gen(function*() {
      yield* Audio.Sound.add("Music", { clip: sound("music"), loop: true })
      yield* Audio.Sound.add("Left", { clip: sound("left"), loop: true, bus: steps })
      yield* Audio.Sound.add("Right", { clip: sound("right"), loop: true, bus: steps })
    }), (tick, heard) => Effect.gen(function*() {
      yield* tick(10)
      expect(told(heard)).toEqual(["music Start", "left Start", "left Stop", "right Start"])
      expect(yield* Audio.stats).toEqual({
        state: "running", voices: 2, buses: { master: { voices: 1, gain: 1 }, steps: { voices: 1, gain: 0.5 } }
      })
    }))
    expect(() => Audio.bus("steps", { maxVoices: 0 })).toThrow("`maxVoices` is 0")
    expect(() => Audio.bus("steps", { gain: -1 })).toThrow("`gain` is -1")
  })
})

describe("a device that is locked", () => {
  it("lets time stand still for a sound, until the gesture and while the page is hidden", async () => {
    const state = box<Audio.State>("locked"), ends: number[] = []
    let ticks = 0
    await heardOn(Effect.gen(function*() {
      const { ended } = yield* Audio.Sound.add("Voice", { clip: sound("voice") })
      yield* Node.connect(ended, () => Effect.sync(() => void ends.push(ticks)))
    }), (tick, heard) => Effect.gen(function*() {
      const run = (times: number) => Effect.repeat(Effect.andThen(Effect.sync(() => void ticks++), tick()), { times: times - 1 })
      yield* run(200)
      expect((yield* Audio.stats).state).toBe("locked")
      state.now = "running"
      yield* run(30)
      state.now = "hidden"
      yield* run(200)
      state.now = "running"
      yield* run(40)
      expect(starts(heard, "voice")).toMatchObject([{ offset: 0 }])
      expect(told(heard)).toEqual(["voice Start", "voice End"])
      expect(ends).toHaveLength(1)
      expect(Math.abs(ends[0]! - 460)).toBeLessThanOrEqual(1)
    }), { state: () => state.now })
  })
})

describe("a clip that cannot be loaded", () => {
  it("is reported once, and its sounds end", async () => {
    const said: string[] = []
    let ends = 0
    const broken = { load: () => Effect.fail(new Audio.AudioError({ reason: "decode", cause: "no sound" })) }
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.gen(function*() {
        for (const name of ["One", "Two"]) {
          const { ended } = yield* Audio.Sound.add(name, { clip: sound("gone"), loop: true })
          yield* Node.connect(ended, () => Effect.sync(() => void ends++))
        }
      })
    }) {}
    await Effect.runPromise(Effect.gen(function*() {
      const desk = yield* Audio.Mixer
      Object.assign(desk.driver, broken)
      const story = yield* Story.run(Browser.node(Page, h => h.div()))
      yield* Effect.repeat(story.tick(), { times: 5 })
      expect(yield* Effect.flip(Effect.scoped(Audio.prepare(sound("gone"))))).toMatchObject({ reason: "decode" })
    }).pipe(
      Effect.scoped, Effect.provide(Audio.silent()),
      Effect.provide(Logger.layer([Logger.make(({ message }) => void said.push(String((message as readonly unknown[])[0])))]))
    ) as Effect.Effect<void>)
    expect(ends).toBe(2)
    expect(said).toEqual(["/gone.ogg stays silent"])
  })
})

const Pad = Input.actions("Table", { Grab: Input.button() }), PadKeys = Input.bind(Pad, { Grab: [Input.key("KeyE")] })
/** It belongs to the first member who grabs it. */
class Prize extends Node.Service<Prize>()("Prize", {
  make: Effect.gen(function*() {
    const owner = yield* Node.state<string | null>(null), taken = yield* Node.signal<string>()
    yield* Node.connect(Player.anyone.pressed(Pad.Grab), Effect.fnUntraced(function*({ by }) {
      if ((yield* owner.get) !== null) return
      yield* owner.set(by)
      yield* taken.emit(by)
    }))
    return { owner: owner.get, taken }
  })
}) {}

describe("a prediction", () => {
  /** Both players grab the prize. The rival was first, and the page hears of that some ticks later. */
  const rivalled = async (make: (prize: Node.Observed<typeof Prize>) => Effect.Effect<unknown, never, any>) => {
    const table = many(Node.simulation(Prize, { input: [Pad] }), { room: "room", seats: 2 }), heard: Audio.Trace[] = []
    class PrizeView extends Node.Service<PrizeView>()("PrizeView", {
      make: (prize: Node.Observed<typeof Prize>) => Effect.asVoid(make(prize)) as Effect.Effect<void, never, Audio.Mixer>
    }) {}
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.gen(function*() {
        yield* Node.follow(Prize, PrizeView, { in: yield* Session.add("Table", table.game, { at: Session.room("room") }) })
      })
    }) {}
    let failed = ""
    const device = Audio.silent({ trace: event => void heard.push(event) })
    await inRoom(table, Story.run(Browser.node(Page, h => h.div())).pipe(Effect.provide(Input.layer(PadKeys)), Effect.provide(device)) as never,
      ({ story, beat, host }) => Effect.gen(function*() {
        yield* story.hold(0, Pad.Grab, true)
        for (let i = 0; i < 20 && !failed; i++) {
          yield* Effect.catchCause(story.tick() as Effect.Effect<void>, cause => Effect.sync(() => { failed = Cause.pretty(cause) }))
          yield* beat(1, i === 0 ? pressing(Pad.Grab) : Input.neutral)
        }
        if (!failed) expect(host.session.read((prize: any) => prize.owner)).toBe("1")
      }) as never)
    return { heard, failed }
  }
  const alarm = sound("alarm"), hum = sound("hum")

  it("starts no sound, and turns none up, but is heard in how one sounds", async () => {
    const { heard, failed } = await rivalled(prize => Effect.gen(function*() {
      const mine = Effect.map(prize.owner, owner => owner === "0"), theirs = Effect.map(prize.owner, owner => owner === "1")
      yield* Audio.Sound.add("Mine", { clip: alarm, loop: true, playing: mine })
      yield* Audio.Sound.add("Loud", { clip: alarm, loop: true, gain: Effect.map(mine, Number) })
      yield* Audio.Sound.add("Theirs", { clip: sound("theirs"), loop: true, playing: theirs })
      yield* Audio.Sound.add("Hum", { clip: hum, loop: true, pan: Effect.map(mine, Number) })
    }))
    expect(failed).toBe("")
    expect(starts(heard, "alarm")).toEqual([])
    expect(starts(heard, "theirs")).toHaveLength(1)
    expect([starts(heard, "hum")[0]!, ...of(heard, "Look")].map(it => it.look.pan)).toEqual([0, 1, 0])
  })

  it("cannot decide about a sound through the state of the page", async () => {
    const cell = await rivalled(prize => Effect.gen(function*() {
      const on = yield* Node.state(false)
      yield* Node.connect(prize.taken, () => on.set(true))
      yield* Audio.Sound.add("Alarm", { clip: alarm, loop: true, playing: on.get })
    }))
    expect(cell.failed).toContain("keeps something that was only predicted")
    const mode = await rivalled(prize => Effect.gen(function*() {
      const phase = yield* Mode.make<{ Calm: void; Alarm: void }>()("Phase", "Calm", () => ({
        Calm: Effect.void, Alarm: Audio.Sound.add("Alarm", { clip: alarm, loop: true })
      }))
      yield* Node.connect(prize.taken, () => phase.go("Alarm"))
    }))
    expect(mode.failed).toContain("Alarm is there because of something that was only predicted")
    expect([...cell.heard, ...mode.heard]).toEqual([])
  })

  it("does not mark what follows from the end of a sound", async () => {
    const counted: number[] = []
    const { failed } = await rivalled(prize => Effect.gen(function*() {
      const ends = yield* Node.state(0)
      const { ended } = yield* Audio.Sound.add("Blip", { clip: sound("blip"), rate: Effect.map(prize.owner, owner => owner === "0" ? 8 : 16) })
      yield* Node.connect(ended, () => ends.update(ends => ends + 1))
      yield* Node.process(Effect.map(Node.confirmed(ends.get), ends => void counted.push(ends!)))
    }))
    expect(failed).toBe("")
    expect(counted.at(-1)).toBe(1)
  })
})

it("needs a browser for the device of a browser, and says so", async () => {
  const error = await Effect.runPromise(Effect.flip(Effect.scoped(Layer.build(Layer.provide(WebAudio.layer(), Asset.layer())))))
  expect(error).toMatchObject({ _tag: "AudioError", reason: "unavailable" })
})
