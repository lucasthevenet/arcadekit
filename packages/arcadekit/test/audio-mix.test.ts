/** What a page makes of its buses, and layers that stay in step. On the silent device, where a clip lasts a second and a tick a sixtieth of it. */
import { Cause, Effect, Exit } from "effect"
import { describe, expect, it } from "vitest"
import { Mode, Node, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"

const sound = (name: string) => Asset.sound(`/${name}.ogg`), nameOf = (url: string) => url.replace(/^\/|\.ogg$/g, "")
type Tick = (times?: number) => Effect.Effect<void>
type Heard<T extends Audio.Trace["_tag"]> = Audio.Trace & { readonly _tag: T }
interface Told {
  readonly tick: Tick
  readonly heard: Audio.Trace[]
  /** What each bus was told since the last time somebody asked. */
  readonly buses: () => readonly Omit<Heard<"Bus">, "_tag">[]
}
/** Run a page, and collect what its device is told. */
const heardOn = async (
  make: Effect.Effect<unknown, never, any>, test: (told: Told) => Effect.Effect<unknown, never, Audio.Mixer>, settings: Audio.SilentSettings = {}
) => {
  class Page extends Node.Service<Page>()("Page", { make: Effect.asVoid(make) as Effect.Effect<void, never, Audio.Mixer> }) {}
  const heard: Audio.Trace[] = []
  let read = 0
  await Effect.runPromise(Effect.gen(function*() {
    const story = yield* Story.run(Browser.node(Page, h => h.div()))
    yield* test({
      heard, tick: ((times = 1) => Effect.repeat(story.tick(), { times: times - 1 })) as Tick,
      buses: () => heard.slice(read, read = heard.length).flatMap(it => {
        if (it._tag !== "Bus") return []
        const { _tag, ...said } = it
        return [said]
      })
    })
  }).pipe(Effect.scoped, Effect.provide(Audio.silent({ ...settings, trace: event => void heard.push(event) }))) as Effect.Effect<void>)
}
const refused = async (make: Effect.Effect<unknown, never, any>, says: string) => {
  const exit = await Effect.runPromiseExit(Effect.promise(() => heardOn(make, ({ tick }) => tick(3))))
  expect(Exit.isFailure(exit) && Cause.pretty(exit.cause)).toContain(says)
}
const starts = (heard: readonly Audio.Trace[], name: string) =>
  heard.filter((it): it is Heard<"Start"> => it._tag === "Start" && nameOf(it.url) === name)
const firstStop = (heard: readonly Audio.Trace[], name: string) =>
  heard.find((it): it is Heard<"Stop" | "End"> => it._tag === "Stop" && nameOf(it.url) === name)!
const told = (heard: readonly Audio.Trace[]) => heard.flatMap(it => "url" in it ? [`${nameOf(it.url)} ${it._tag}`] : [])
/** Something that a test changes while the page runs. */
const box = <A>(value: A) => {
  const held = { now: value }
  return Object.assign(held, { get: Effect.sync(() => held.now) })
}
/** A page that is in the mode that a test wants. */
const modes = (names: Readonly<Record<string, Effect.Effect<unknown, never, any>>>, now: { readonly get: Effect.Effect<string> }, first: string) =>
  Effect.gen(function*() {
    const phase = yield* Mode.make<Record<string, void>>()("Phase", first, () => names as never)
    yield* Node.process(Effect.flatMap(Effect.all([now.get, phase.now]), ([to, at]) => to === at ? Effect.void : phase.go(to)) as Effect.Effect<void>)
  })

/** Only `make` has what these need, and a type says so. This is for a program that has no types. */
class Dot extends Node.Service<Dot>()("Dot", { make: Effect.succeed({}) }) {}
it.each<readonly [name: string, call: Effect.Effect<unknown, never, any>]>([
  ["Audio.cue", Audio.cue({} as never, sound("thud"))],
  ["Audio.mix", Audio.mix(Audio.master, { gain: 0.5 })],
  ["Audio.inStep", Audio.inStep()],
  ["Audio.ears2D", Audio.ears2D],
  ["Audio.ears3D", Audio.ears3D]
])("%s names itself and where it belongs when a group or a handler calls it", async (name, call) => {
  const says = `${name} works only in the \`make\` of a node`
  await refused(Effect.gen(function*() {
    const dots = yield* Node.group("Dots", Dot, (() => call) as never)
    yield* Node.after("10 millis", dots.spawn())
  }), says)
  await refused(Node.after("10 millis", call as Effect.Effect<void>), says)
})

describe("a mix", () => {
  const hall = Audio.bus("hall", { reverb: { impulse: sound("hall") } }), room = Audio.bus("room")
  const music = Audio.bus("music", { gain: 0.8, lowpass: 4000, sends: [{ to: room, gain: 0.3 }] })

  it("may ask for all nodes of a class from its first tick on", async () => {
    await heardOn(Effect.gen(function*() {
      yield* Audio.mix(music, { gain: Effect.map(Node.all(Dot), all => all.length === 2 ? 0.5 : 1) })
      yield* Dot.add("One")
      yield* Dot.add("Two")
    }), ({ buses }) => Effect.sync(() => expect(buses()).toMatchObject([{ bus: "music", gain: 0.4 }])))
  })

  it("changes a bus while its node is there, and leaves it as it was", async () => {
    const mode = box("Play")
    await heardOn(modes({
      Play: Effect.void, Menu: Audio.mix(music, { gain: 0.5, lowpass: 500, sends: [{ to: hall, gain: 0.6 }], fade: "250 millis" })
    }, mode, "Play"), ({ tick, buses }) => Effect.gen(function*() {
      yield* tick(3)
      expect(buses()).toEqual([])
      mode.now = "Menu"
      yield* tick(5)
      expect(buses()).toEqual([{ bus: "music", gain: 0.4, lowpass: 500, sends: { room: 0.3, hall: 0.6 }, fade: 0.25 }])
      expect((yield* Audio.stats).buses).toEqual({
        music: { gain: 0.4, voices: 0 }, room: { gain: 1, voices: 0 }, hall: { gain: 1, voices: 0 }
      })
      mode.now = "Play"
      yield* tick(5)
      expect(buses()).toEqual([{ bus: "music", gain: 0.8, lowpass: 4000, sends: { room: 0.3 }, fade: 0.25 }])
      expect((yield* Audio.stats).buses.music).toEqual({ gain: 0.8, voices: 0 })
    }))
  })

  it("counts together with others: gains multiply, and the strongest filter and send count", async () => {
    const volume = box(1), muffled = box<number | undefined>(undefined)
    await heardOn(Effect.gen(function*() {
      yield* Audio.mix(music, { gain: volume.get, sends: [{ to: room, gain: 0.1 }, { to: hall, gain: 0.2 }] })
      yield* Audio.mix(music, { gain: 0.5, lowpass: muffled.get, sends: [{ to: hall, gain: 0.4 }, { to: hall, gain: 0.1 }] })
    }), ({ tick, buses }) => Effect.gen(function*() {
      yield* tick(3)
      expect(buses().at(-1)).toEqual({ bus: "music", gain: 0.4, lowpass: 4000, sends: { room: 0.3, hall: 0.4 }, fade: 0 })
      volume.now = 0.5
      yield* tick(3)
      expect(buses()).toMatchObject([{ gain: 0.2 }])
      muffled.now = 9000
      yield* tick(3)
      expect(buses()).toEqual([])
      muffled.now = 300
      yield* tick(3)
      expect(buses()).toMatchObject([{ gain: 0.2, lowpass: 300 }])
      muffled.now = undefined
      volume.now = 0
      yield* tick(3)
      expect(buses().at(-1)).toMatchObject({ gain: 0, lowpass: 4000 })
    }))
  })

  it("of one mode is followed by that of the next, and nothing is heard between them", async () => {
    const mode = box("Pause"), quiet = { gain: 0.5, fade: "1 second" } as const
    await heardOn(modes({ Pause: Audio.mix(room, quiet), Settings: Audio.mix(room, quiet) }, mode, "Pause"), ({ tick, buses }) => Effect.gen(function*() {
      yield* tick(3)
      expect(buses()).toHaveLength(1)
      mode.now = "Settings"
      // Both are said in one tick, so a device has nothing to play before it has the last word.
      const last: (number | undefined)[] = []
      for (let i = 0; i < 5; i++) {
        yield* tick()
        last.push(buses().at(-1)?.gain)
      }
      expect(last.filter(gain => gain !== undefined)).toEqual([0.5])
    }))
  })

  it("counts from the first tick, before any sound does, and for the master as well", async () => {
    await heardOn(Effect.gen(function*() {
      yield* Audio.Sound.add("Hum", { clip: sound("hum"), loop: true })
      yield* Audio.mix(Audio.master, { gain: 0 })
    }), ({ tick, heard }) => Effect.gen(function*() {
      yield* tick(2)
      expect(heard.map(it => it._tag)).toEqual(["Bus", "Start"])
      expect(heard[0]).toMatchObject({ bus: "master", gain: 0, lowpass: undefined, sends: {} })
    }), { state: () => "locked" })
  })

  it("is asked of the confirmed tick for its gain, so the page cannot decide it by a guess", async () => {
    class Arena extends Node.Service<Arena>()("Arena", {
      make: Effect.gen(function*() {
        const hit = yield* Node.signal()
        yield* Node.after("100 millis", hit.emit())
        return { hit }
      })
    }) {}
    class View extends Node.Service<View>()("View", {
      make: (arena: Node.Observed<typeof Arena>) => Effect.gen(function*() {
        const down = yield* Node.state(false)
        yield* Node.connect(arena.hit, () => down.set(true))
        yield* Audio.mix(room, { gain: Effect.map(down.get, down => down ? 0.1 : 1) })
      }) as Effect.Effect<void, never, Audio.Mixer>
    }) {}
    const exit = await Effect.runPromiseExit(Effect.promise(() => heardOn(
      Effect.gen(function*() { yield* Node.follow(Arena, View, { in: yield* Session.add("Arena", Node.simulation(Arena)) }) }), ({ tick }) => tick(20))))
    expect(Exit.isFailure(exit) && Cause.pretty(exit.cause)).toContain("keeps something that was only predicted")
  })

  it("never sends in a circle, however it comes about", async () => {
    const far = Audio.bus("far"), near = Audio.bus("near", { sends: [{ to: far, gain: 1 }] })
    const send = (from: Audio.Bus, to: Audio.Bus) => Audio.mix(from, { sends: [{ to, gain: 0 }] })
    await refused(send(far, far), "\"far\" cannot send to \"far\"")
    await refused(send(far, near), "\"far\" cannot send to \"near\"")
    await refused(Effect.andThen(send(far, room), send(room, near)), "\"room\" cannot send to \"near\"")
    await refused(Audio.mix(Audio.master as Audio.Bus | Audio.Master, { sends: [{ to: far, gain: 1 }] }), "\"master\" cannot send to \"far\"")
    await heardOn(Effect.andThen(send(near, room), send(far, room)), ({ tick }) => tick(2))
    // Also when the first one is gone already, because the way that it opened stays.
    const mode = box("One")
    const exit = await Effect.runPromiseExit(Effect.promise(() => heardOn(
      modes({ One: send(far, room), Two: Effect.void, Three: send(room, far) }, mode, "One"), ({ tick }) => Effect.gen(function*() {
        for (const next of ["Two", "Three"]) {
          yield* tick(3)
          mode.now = next
        }
        yield* tick(3)
      }))))
    expect(Exit.isFailure(exit) && Cause.pretty(exit.cause)).toContain("\"room\" cannot send to \"far\"")
  })

  it("is of the constant, so a second bus with the name of another one is refused", async () => {
    await refused(Effect.andThen(
      Audio.Sound.add("Hum", { clip: sound("hum"), bus: room }), Audio.mix(Audio.bus("room"), { gain: 0 })
    ), "There are two buses with the name \"room\"")
  })

  it.each([
    [{ gain: -1 }, "`gain` is -1"], [{ lowpass: 5 }, "`lowpass` is 5"], [{ sends: [{ to: hall, gain: NaN }] }, "`gain` is NaN"]
  ] as [Audio.MixProps, string][])("refuses %o", (props, says) => refused(Audio.mix(room, props), says))
  it.each([
    [{ gain: -1 }, "`gain` is -1"], [{ lowpass: 5 }, "`lowpass` is 5"], [{ sends: [{ to: hall, gain: -1 }] }, "`gain` is -1"],
    [{ reverb: { impulse: sound("hall"), wet: -1 } }, "`gain` is -1"], [{ compressor: { threshold: 6 } }, "`threshold` is 6"],
    [{ compressor: { ratio: 0.5 } }, "`ratio` is 0.5"], [{ compressor: { attack: "2 seconds" } }, "`attack` is 2"]
  ] as [Audio.BusSettings, string][])("refuses a bus with %o where it is declared", (settings, says) => {
    expect(() => Audio.bus("wrong", settings)).toThrow(says)
  })
  it("has a master already", () => { expect(() => Audio.bus("master")).toThrow("`Audio.master`") })
})

describe("sounds in step", () => {
  const layer = (name: string) => ({ clip: sound(name), loop: true })
  /** Where in its clip each start is, less the time since the first of all. In step, all of them say the same. */
  const phases = (heard: readonly Audio.Trace[]) => {
    const all = heard.filter((it): it is Heard<"Start"> => it._tag === "Start"), from = all[0]!.at
    return all.map(({ at, offset }) => Math.round(((offset - (at - from)) % 1 + 1) % 1 * 1000) / 1000 % 1)
  }

  it("start together once all of them are loaded, and one that cannot load holds up nobody", async () => {
    let arrive = () => {}
    await heardOn(Effect.gen(function*() {
      const { driver } = yield* Audio.Mixer, { load } = driver
      Object.assign(driver, { load: (clip: Audio.Clip) => clip.source.url === "/late.ogg"
        ? Effect.andThen(Effect.promise(() => new Promise<void>(resolve => { arrive = resolve })), load(clip))
        : clip.source.url === "/gone.ogg" ? Effect.fail(new Audio.AudioError({ reason: "decode" })) : load(clip) })
      yield* Audio.inStep()
      for (const name of ["early", "late", "gone"]) yield* Audio.Sound.add(name, layer(name))
      yield* Audio.Sound.add("Held", { ...layer("held"), playing: false })
    }), ({ tick, heard }) => Effect.gen(function*() {
      yield* tick(10)
      expect(heard).toEqual([])
      arrive()
      yield* Effect.sleep(1)
      yield* tick(10)
      expect(told(heard)).toEqual(["early Start", "late Start"])
      expect(starts(heard, "late")[0]).toMatchObject({ at: starts(heard, "early")[0]!.at, offset: 0 })
    }))
  })

  it("join where the others are, also after silence, and in the mode that follows the only one", async () => {
    const mode = box("Calm"), gain = box(1)
    await heardOn(Effect.gen(function*() {
      // It counts for what is above it here too.
      yield* modes({
        Calm: Audio.Sound.add("Calm", layer("calm")), Wild: Audio.Sound.add("Wild", { ...layer("wild"), gain: gain.get }),
        None: Effect.void
      }, mode, "Calm")
      yield* Audio.inStep()
    }), ({ tick, heard }) => Effect.gen(function*() {
      yield* tick(20)
      mode.now = "Wild"
      yield* tick(20)
      gain.now = 0
      yield* tick(7)
      gain.now = 1
      yield* tick(20)
      expect(told(heard)).toEqual(["calm Start", "calm Stop", "wild Start", "wild Stop", "wild Start"])
      expect(phases(heard)).toEqual([0, 0, 0])
      // Without a layer the clock stands still, and goes on from there.
      mode.now = "None"
      yield* tick(2)
      const { at: stopped } = heard.at(-1) as Heard<"Stop">
      yield* tick(60)
      mode.now = "Calm"
      yield* tick(5)
      const again = starts(heard, "calm")[1]!, first = starts(heard, "calm")[0]!
      expect(again.offset).toBeCloseTo((stopped - first.at) % 1, 5)
    }))
  })

  it("are held together and go on together, in place", async () => {
    const playing = box(true)
    await heardOn(Effect.gen(function*() {
      yield* Audio.inStep()
      for (const name of ["one", "two"]) yield* Audio.Sound.add(name, { ...layer(name), playing: playing.get })
    }), ({ tick, heard }) => Effect.gen(function*() {
      yield* tick(20)
      playing.now = false
      yield* tick(31)
      playing.now = true
      yield* tick(5)
      const [one, two] = [starts(heard, "one"), starts(heard, "two")]
      expect(two).toMatchObject(one.map(({ at, offset }) => ({ at, offset })))
      expect(one[1]!.offset).toBeCloseTo(firstStop(heard, "one").at - one[0]!.at, 5)
    }))
  })

  it("have one rate, and one that comes later has it too", async () => {
    const rate = box(1), mode = box("Alone")
    await heardOn(Effect.gen(function*() {
      yield* Audio.inStep({ rate: rate.get })
      for (const name of ["one", "two"]) yield* Audio.Sound.add(name, layer(name))
      yield* modes({ Alone: Effect.void, Boss: Audio.Sound.add("Three", layer("three")) }, mode, "Alone")
    }), ({ tick, heard }) => Effect.gen(function*() {
      yield* tick(20)
      rate.now = 1.5
      yield* tick(1)
      expect(heard.slice(2)).toEqual([{ _tag: "Rate", id: 0, to: 1.5 }, { _tag: "Rate", id: 1, to: 1.5 }])
      yield* tick(10)
      mode.now = "Boss"
      yield* tick(3)
      const first = starts(heard, "one")[0]!, third = starts(heard, "three")[0]!, before = 19 / 60
      expect(third.rate).toBe(1.5)
      expect(third.offset).toBeCloseTo((before + (third.at - first.at - before) * 1.5) % 1, 5)
    }))
  })

  it("end where their clip does, and leave the others alone", async () => {
    const ends: string[] = []
    await heardOn(Effect.gen(function*() {
      yield* Audio.inStep()
      yield* Audio.Sound.add("Loop", layer("loop"))
      const { ended } = yield* Audio.Sound.add("Once", { clip: sound("once") })
      yield* Node.connect(ended, () => Effect.sync(() => void ends.push("once")))
    }), ({ tick, heard }) => Effect.gen(function*() {
      yield* tick(55)
      expect(ends).toEqual([])
      yield* tick(10)
      expect(ends).toEqual(["once"])
      expect(told(heard)).toEqual(["loop Start", "once Start", "once End"])
    }))
  })

  it("go by the nearest one that says so", async () => {
    const playing = box(false)
    await heardOn(Effect.gen(function*() {
      yield* Audio.inStep()
      yield* Audio.Sound.add("Outer", layer("outer"))
      yield* Node.box("Inner", Audio.inStep({ rate: 2 }), Audio.Sound.add("Own", { ...layer("own"), playing: playing.get }))
    }), ({ tick, heard }) => Effect.gen(function*() {
      yield* tick(20)
      playing.now = true
      yield* tick(5)
      expect(starts(heard, "outer")).toMatchObject([{ rate: 1, offset: 0 }])
      expect(starts(heard, "own")).toMatchObject([{ rate: 2, offset: 0 }])
    }))
  })

  it("wait for the gesture together", async () => {
    let state: Audio.State = "locked"
    const mode = box("Alone")
    await heardOn(Effect.gen(function*() {
      yield* Audio.inStep()
      yield* Audio.Sound.add("One", layer("one"))
      yield* modes({ Alone: Effect.void, Boss: Audio.Sound.add("Two", layer("two")) }, mode, "Alone")
    }), ({ tick, heard }) => Effect.gen(function*() {
      yield* tick(30)
      mode.now = "Boss"
      yield* tick(30)
      state = "running"
      yield* tick(30)
      expect(heard).toMatchObject([{ url: "/one.ogg", at: 0, offset: 0 }, { url: "/two.ogg", at: 0, offset: 0 }])
    }), { state: () => state })
  })

  it("cannot be a stream, have a rate of their own, or be kept in step twice", async () => {
    await refused(Effect.andThen(Audio.inStep(), Audio.Sound.add("Radio", { clip: Audio.stream("/radio.mp3") })), "Page/Radio is a stream")
    await refused(Effect.andThen(Audio.inStep(), Audio.Sound.add("Fast", { clip: sound("fast"), rate: 2 })), "Page/Fast is in step with others")
    await refused(Effect.andThen(Audio.inStep(), Audio.inStep()), "in step already")
    await refused(Audio.inStep({ rate: Effect.succeed(0) }), "`rate` is 0")
  })
})
