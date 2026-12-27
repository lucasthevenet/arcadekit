/** What is heard of a `cue`, on the silent device and its exact time. A clip lasts one second, and a tick a sixtieth of it. */
import { Cause, Effect, Exit, Logger } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Message, Mode, Node, Player, Seat, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import * as Audio from "../dist/internal/audio/Audio.js"
import { many } from "./hosting.ts"
import { inRoom, pressing } from "./page-room.ts"

const sound = (name: string) => Asset.sound(`/${name}.ogg`), nameOf = (url: string) => url.replace(/^\/|\.ogg$/g, "")
const Ui = Input.actions("Ui", { Open: Input.button(), Close: Input.button() })
const Keys = Input.bind(Ui, { Open: [Input.key("KeyO")], Close: [Input.key("KeyC")] })
interface Told {
  readonly tick: (times?: number) => Effect.Effect<void>
  readonly press: (button: keyof typeof Ui) => Effect.Effect<void>
  readonly heard: readonly Audio.Trace[]
  /** What was said since the last time somebody asked. */
  readonly said: () => readonly string[]
}
/** Run a page, and collect what its device is told. */
const heardOn = (
  make: Effect.Effect<unknown, never, any>, test: (told: Told) => Effect.Effect<unknown, never, Audio.Mixer>, settings: Audio.SilentSettings = {}
) => {
  class Page extends Node.Service<Page>()("Page", { make: Effect.asVoid(make) as Effect.Effect<void, never, Audio.Mixer> }) {}
  const heard: Audio.Trace[] = []
  let read = 0
  return Effect.runPromise(Effect.gen(function*() {
    const story = yield* Story.run(Browser.node(Page, h => h.div()))
    yield* test({
      heard, tick: ((times = 1) => Effect.repeat(story.tick(), { times: times - 1 })) as Told["tick"],
      press: (button => story.press(0, Ui[button])) as Told["press"],
      said: () => told(heard.slice(read, read = heard.length))
    })
  }).pipe(
    Effect.scoped, Effect.provide(Input.layer(Keys)),
    Effect.provide(Audio.silent({ ...settings, trace: event => void heard.push(event) }))
  ) as Effect.Effect<void>)
}
const told = (heard: readonly Audio.Trace[]) => heard.flatMap(it => "url" in it ? [`${nameOf(it.url)} ${it._tag}`] : [])
const starts = (heard: readonly Audio.Trace[]) => heard.filter((it): it is Extract<Audio.Trace, { _tag: "Start" }> => it._tag === "Start")
/** Something that a test changes while the page runs. */
const box = <A>(value: A) => {
  const held = { now: value }
  return Object.assign(held, { get: Effect.sync(() => held.now) })
}
/** A signal that tells what a test puts here, one value a tick. */
const teller = <A>() => {
  const next: A[] = []
  const signal = Effect.gen(function*() {
    const signal = yield* Node.signal<A>()
    yield* Node.process(Effect.suspend(() => next.length > 0 ? signal.emit(next.shift()!) : Effect.void))
    return signal
  })
  return { tell: (value: A) => void next.push(value), signal }
}
/** Do the loads of the device differently. */
const loading = (load: (url: string, now: ReturnType<Audio.Mixer["Service"]["driver"]["load"]>) => Effect.Effect<any, any, any>) => Effect.map(Audio.Mixer, ({ driver }) => {
  const usual = driver.load
  Object.assign(driver, { load: (clip: Audio.Clip) => load(clip.source.url, usual(clip)) })
})

describe("a cue", () => {
  it("plays its clip each time, as it was said once", async () => {
    const { tell, signal } = teller<void>()
    await heardOn(Effect.gen(function*() {
      yield* Audio.cue(yield* signal, sound("thud"), { gain: 0.5, rate: 2, pan: -1, lowpass: 900, bus: Audio.bus("effects") })
    }), ({ tick, heard, said }) => Effect.gen(function*() {
      yield* tick(3)
      expect(heard).toEqual([])
      tell()
      yield* tick(2)
      tell()
      yield* tick(2)
      expect(said()).toEqual(["thud Start", "thud Start"])
      expect(heard[0]).toMatchObject({
        url: "/thud.ogg", offset: 0, gain: 0.5, rate: 2, loop: false, bus: "effects", look: { near: 1, pan: -1, lowpass: 900 }
      })
      expect((yield* Audio.stats)).toMatchObject({ voices: 2, buses: { effects: { voices: 2 } } })
      // One second at twice the speed.
      yield* tick(24)
      expect(said()).toEqual([])
      yield* tick(6)
      expect(said()).toEqual(["thud End", "thud End"])
      expect((yield* Audio.stats).voices).toBe(0)
    }))
  })

  it("asks a function about what was told, which may say that there is no shot", async () => {
    const { tell, signal } = teller<number>(), volume = box(1)
    await heardOn(Effect.gen(function*() {
      const signals = yield* signal
      yield* Audio.cue(signals, sound("plain"), force => force > 1 ? { gain: force } : undefined)
      yield* Audio.cue(signals, sound("effect"), force => Effect.map(volume.get, volume => ({ gain: force * volume })))
    }), ({ tick, heard, said }) => Effect.gen(function*() {
      for (const [force, louder] of [[1, 1], [2, 3], [2, 0]] as const) {
        volume.now = louder
        tell(force)
        yield* tick()
      }
      expect(said()).toEqual(["effect Start", "plain Start", "effect Start", "plain Start"])
      expect(starts(heard).map(it => it.gain)).toEqual([1, 2, 6, 2])
    }))
  })

  it("plays another one of its clips each time", async () => {
    const { tell, signal } = teller<void>(), names = ["one", "two", "three"] as const
    await heardOn(Effect.gen(function*() {
      yield* Audio.cue(yield* signal, [sound("one"), sound("two"), sound("three")])
    }), ({ tick, heard }) => Effect.gen(function*() {
      for (let i = 0; i < 60; i++) tell()
      yield* tick(60)
      const all = starts(heard).map(it => nameOf(it.url))
      expect(all).toHaveLength(60)
      expect(all.filter((name, i) => name === all[i - 1])).toEqual([])
      expect(new Set(all)).toEqual(new Set(names))
    }))
  })

  it("finds the signal of a node that is made after it", async () => {
    class Bell extends Node.Service<Bell>()("Bell", {
      make: Effect.gen(function*() {
        const rung = yield* Node.signal()
        yield* Node.after("100 millis", rung.emit())
        return { rung }
      })
    }) {}
    const bell = box<Node.Heard<void> | undefined>(undefined)
    await heardOn(Effect.gen(function*() {
      yield* Audio.cue(Effect.map(bell.get, rung => rung!), sound("bell"))
      bell.now = (yield* Bell.add("Bell")).rung
    }), ({ tick, said }) => Effect.gen(function*() {
      yield* tick(10)
      expect(said()).toEqual(["bell Start"])
    }))
  })

  it("plays to its end when its node is gone, and gives its voice back", async () => {
    const { tell, signal } = teller<void>(), on = box(true)
    await heardOn(Effect.gen(function*() {
      const signals = yield* signal
      const phase = yield* Mode.make<{ On: void; Off: void }>()("Phase", "On", () => ({ On: Audio.cue(signals, sound("boom")), Off: Effect.void }))
      yield* Node.process(Effect.suspend(() => on.now ? Effect.void : phase.go("Off")))
    }), ({ tick, said }) => Effect.gen(function*() {
      tell()
      yield* tick(2)
      on.now = false
      yield* tick(20)
      tell()
      yield* tick(20)
      expect(said()).toEqual(["boom Start"])
      yield* tick(30)
      expect(said()).toEqual(["boom End"])
      expect((yield* Audio.stats).voices).toBe(0)
    }))
  })

  it("stops with its page", async () => {
    const { tell, signal } = teller<void>()
    let all: readonly Audio.Trace[] = []
    await heardOn(Effect.gen(function*() { yield* Audio.cue(yield* signal, sound("boom")) }), ({ tick, heard }) => {
      all = heard
      tell()
      return tick(2)
    })
    expect(told(all)).toEqual(["boom Start", "boom Stop"])
  })

  it.each([
    ["a gain below 0", { gain: -1 }, "`gain` is -1"], ["a rate of 0", { rate: 0 }, "`rate` is 0"], ["a side beyond 1", { pan: 2 }, "`pan` is 2"],
    ["a filter that is not a number", { lowpass: NaN }, "`lowpass` is NaN"]
  ])("refuses %s", async (_, shot, says) => {
    const { tell, signal } = teller<void>()
    tell()
    await heardOn(Effect.gen(function*() { yield* Audio.cue(yield* signal, sound("thud"), shot) }), ({ tick }) => Effect.gen(function*() {
      const exit = yield* Effect.exit(tick(2))
      expect(Exit.isFailure(exit) && Cause.pretty(exit.cause)).toContain(says)
    }))
  })
})

describe("a press", () => {
  /** A menu that holds back all input while it is open, and closes itself. */
  const go = box((_: "Play" | "Menu"): Effect.Effect<void> => Effect.void)
  class Game extends Node.Service<Game>()("Game", { make: Effect.gen(function*() {
    const phase = yield* Mode.make<{ Play: void; Menu: void }>()("Phase", "Play", () => ({
      Play: Effect.gen(function*() {
        yield* Node.connect(Seat.anyone.pressed(Ui.Open), () => go.now("Menu"))
        yield* Audio.cue(Seat.anyone.pressed(Ui.Open), sound("open"))
      }),
      Menu: Effect.gen(function*() {
        yield* Seat.anyone.capture("all")
        yield* Node.connect(Seat.anyone.pressed(Ui.Close), () => go.now("Play"))
        yield* Audio.cue(Seat.anyone.pressed(Ui.Close), sound("close"))
      })
    }))
    go.now = to => phase.go(to) as Effect.Effect<void>
  }) as Effect.Effect<void, never, any> }) {}
  const page = Effect.andThen(Game.add("Game"), Node.box("Outside", Effect.void, Audio.cue(Seat.anyone.pressed(Ui.Close), sound("outside"))))
  it("is heard where it goes, also when it ends the node of its cue", () => heardOn(page, ({ tick, press, said }) => Effect.gen(function*() {
    yield* press("Open")
    expect(said()).toEqual(["open Start"])
    yield* tick(2)
    yield* press("Close")
    expect(said()).toEqual(["close Start"])
    yield* tick(2)
    yield* press("Close")
    expect(said()).toEqual(["outside Start"])
  })))

  it("goes where it would go without a cue", async () => {
    // One key for two things. Only a cue listens in the panel that holds one of them back.
    const both = Input.bind(Ui, { Open: [Input.key("KeyO")], Close: [Input.key("KeyO")] })
    let opened = 0
    class Panel extends Node.Service<Panel>()("Panel", {
      make: Effect.andThen(Seat.anyone.capture([Ui.Close]), Audio.cue(Seat.anyone.pressed(Ui.Close), sound("close")))
    }) {}
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.gen(function*() {
        yield* Panel.add("Panel")
        yield* Node.connect(Seat.anyone.pressed(Ui.Open), () => Effect.sync(() => void opened++))
      })
    }) {}
    await Effect.runPromise(Effect.gen(function*() {
      const story = yield* Story.run(Browser.node(Page, h => h.div()))
      yield* story.tick(2)
      yield* story.tap(0, Input.key("KeyO"))
    }).pipe(Effect.scoped, Effect.provide(Input.layer(both)), Effect.provide(Audio.silent())) as Effect.Effect<void>)
    expect(opened).toBe(1)
  })
})

describe("the voices", () => {
  it("go to a shot that matters more, and one that matters less is not heard", async () => {
    const loud = teller<void>(), quiet = teller<void>()
    await heardOn(Effect.gen(function*() {
      yield* Audio.Sound.add("Hum", { clip: sound("hum"), loop: true, priority: 1 })
      yield* Audio.cue(yield* loud.signal, sound("boom"), { priority: 2 })
      yield* Audio.cue(yield* quiet.signal, sound("step"))
    }), ({ tick, said }) => Effect.gen(function*() {
      yield* tick(5)
      quiet.tell()
      yield* tick(5)
      expect(said()).toEqual(["hum Start"])
      loud.tell()
      yield* tick(5)
      expect(said()).toEqual(["hum Stop", "boom Start"])
      yield* tick(60)
      expect(said()).toEqual(["boom End", "hum Start"])
    }), { maxVoices: 1 })
  })

  it("go to the newest of equal shots, and one that lost its own does not come back", async () => {
    const { tell, signal } = teller<string>()
    await heardOn(Effect.gen(function*() {
      const signals = yield* signal, steps = Audio.bus("steps", { maxVoices: 2 })
      for (const name of ["one", "two", "three"]) yield* Audio.cue(signals, sound(name), told => told === name ? { bus: steps } : undefined)
    }), ({ tick, said }) => Effect.gen(function*() {
      for (const name of ["one", "two", "three"]) tell(name)
      yield* tick(5)
      expect(said()).toEqual(["one Start", "two Start", "one Stop", "three Start"])
      yield* tick(80)
      expect(said()).toEqual(["two End", "three End"])
      expect((yield* Audio.stats).voices).toBe(0)
    }))
  })
})

describe("a shot that cannot be heard yet", () => {
  it("waits for the device a fifth of a second, and only the last one of a cue", async () => {
    const state = box<Audio.State>("locked"), bell = teller<number>(), other = teller<void>()
    await heardOn(Effect.gen(function*() {
      yield* Audio.cue(yield* bell.signal, sound("bell"), gain => ({ gain }))
      yield* Audio.cue(yield* other.signal, sound("other"))
    }), ({ tick, heard, said }) => Effect.gen(function*() {
      // Fourteen that nobody hears, one of them too long ago and the others before the last one.
      for (let i = 1; i <= 14; i++) {
        bell.tell(i)
        yield* tick(5)
      }
      other.tell()
      yield* tick()
      expect(heard).toEqual([])
      state.now = "running"
      yield* tick()
      expect(said()).toEqual(["bell Start", "other Start"])
      expect(starts(heard)[0]).toMatchObject({ gain: 14, offset: 0 })
      yield* tick(20)
      state.now = "locked"
      bell.tell(15)
      yield* tick(12)
      expect(said()).toEqual([])
      state.now = "running"
      yield* tick()
      expect(said()).toEqual(["bell Start"])
      state.now = "locked"
      bell.tell(16)
      yield* tick(14)
      state.now = "running"
      yield* tick(5)
      expect(said()).toEqual([])
    }), { state: () => state.now })
  })

  it("is dropped when a later one is heard at once", async () => {
    const state = box<Audio.State>("locked"), { tell, signal } = teller<number>()
    await heardOn(Effect.gen(function*() { yield* Audio.cue(yield* signal, sound("bell"), gain => ({ gain })) }), ({ tick, heard }) => Effect.gen(function*() {
      tell(1)
      yield* tick(2)
      state.now = "running"
      yield* tick(4)
      tell(2)
      yield* tick(4)
      expect(starts(heard).map(it => it.gain)).toEqual([1, 2])
    }), { state: () => state.now })
  })

  it("is never heard when the page is hidden", async () => {
    const state = box<Audio.State>("hidden"), { tell, signal } = teller<void>()
    await heardOn(Effect.gen(function*() { yield* Audio.cue(yield* signal, sound("bell")) }), ({ tick, heard }) => Effect.gen(function*() {
      tell()
      yield* tick(2)
      state.now = "running"
      yield* tick(5)
      expect(heard).toEqual([])
    }), { state: () => state.now })
  })

  it("does not outlive its page", async () => {
    const state = box<Audio.State>("locked"), { tell, signal } = teller<void>(), heard: Audio.Trace[] = []
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.gen(function*() { yield* Audio.cue(yield* signal, sound("bell")) }) as Effect.Effect<void, never, Audio.Mixer>
    }) {}
    class Next extends Node.Service<Next>()("Next", { make: Audio.Sound.add("Silent", { clip: sound("next"), gain: 0 }) }) {}
    const run = (page: typeof Page | typeof Next, ticks: number) => Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(Browser.node(page as typeof Page, h => h.div()))
      yield* Effect.repeat(story.tick(), { times: ticks - 1 })
    }))
    tell()
    await Effect.runPromise(Effect.gen(function*() {
      yield* run(Page, 2)
      state.now = "running"
      yield* run(Next, 8)
    }).pipe(Effect.provide(Audio.silent({ state: () => state.now, trace: event => void heard.push(event) }))) as Effect.Effect<void>)
    expect(heard).toEqual([])
  })

  it("waits for its clip as long, which loads with the node", async () => {
    const { tell, signal } = teller<void>(), ready = box(false), loads: string[] = []
    const late = loading((url, now) => {
      loads.push(url)
      return Effect.andThen(Effect.sleep("1 millis").pipe(Effect.repeat({ until: () => ready.now })), now)
    })
    await heardOn(Effect.gen(function*() {
      yield* late
      yield* Audio.cue(yield* signal, sound("bell"))
    }), ({ tick, said }) => Effect.gen(function*() {
      yield* tick()
      expect(loads).toEqual(["/bell.ogg"])
      tell()
      yield* tick(15)
      tell()
      yield* tick(3)
      ready.now = true
      yield* Effect.sleep("20 millis")
      yield* tick(2)
      expect(said()).toEqual(["bell Start"])
      expect(loads).toHaveLength(1)
    }))
  })

  it("is given up when its clip is broken, which is reported once, and the others play", async () => {
    const { tell, signal } = teller<void>(), said: string[] = []
    const broken = loading((url, now) => url === "/gone.ogg" ? Effect.fail(new Audio.AudioError({ reason: "decode" })) : now)
    await heardOn(Effect.gen(function*() {
      yield* broken
      const signals = yield* signal
      yield* Audio.cue(signals, sound("gone"))
      yield* Audio.cue(signals, [sound("gone"), sound("bell"), sound("gone")])
    }), ({ tick, heard }) => Effect.gen(function*() {
      yield* tick()
      for (let i = 0; i < 4; i++) tell()
      yield* tick(8)
      expect(told(heard)).toEqual(Array.from({ length: 4 }, () => "bell Start"))
    }))
    // The log of the page is that of the runtime, so it is read on another page.
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.gen(function*() {
        yield* broken
        yield* Audio.cue(yield* signal, [sound("gone"), sound("gone")])
      }) as Effect.Effect<void, never, Audio.Mixer>
    }) {}
    await Effect.runPromise(Effect.gen(function*() {
      const story = yield* Story.run(Browser.node(Page, h => h.div()))
      yield* Effect.repeat(story.tick(), { times: 4 })
    }).pipe(
      Effect.scoped, Effect.provide(Audio.silent()),
      Effect.provide(Logger.layer([Logger.make(({ message }) => void said.push(String((message as readonly unknown[])[0])))]))
    ) as Effect.Effect<void>)
    expect(said).toEqual(["/gone.ogg stays silent"])
  })
})

const Pad = Input.actions("Yard", { Hit: Input.button() }), PadKeys = Input.bind(Pad, { Hit: [Input.key("KeyE")] })
class Bell extends Message.make("Bell") {}
class Yard extends Node.Service<Yard>()("Yard", {
  make: Effect.gen(function*() {
    const hits = yield* Node.state(0), hit = yield* Node.signal<string>()
    yield* Node.connect(Player.anyone.pressed(Pad.Hit), Effect.fnUntraced(function*(press) {
      yield* hits.update(hits => hits + 1)
      yield* hit.emit(press.by)
      yield* Node.announce(new Bell())
    }))
    return { hits: hits.get, hit }
  })
}) {}

describe("a prediction", () => {
  /** The rival hits a moment before the player of the page, who hears of that some ticks later. */
  const rivalled = async (make: (yard: Node.Observed<typeof Yard>, match: Session.Match<any>) => Effect.Effect<unknown, never, any>) => {
    const yard = many(Node.simulation(Yard, { input: [Pad], emits: [Bell] }), { room: "room", seats: 2 }), heard: { readonly at: number; readonly trace: Audio.Trace }[] = []
    let at = -1, failed = ""
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.gen(function*() {
        const match = yield* Session.add("Yard", yard.game, { at: Session.room("room") })
        class YardView extends Node.Service<YardView>()("YardView", {
          make: (it: Node.Observed<typeof Yard>) => Effect.asVoid(make(it, match as never)) as Effect.Effect<void, never, Audio.Mixer>
        }) {}
        yield* Node.follow(Yard, YardView, { in: match })
      }) as Effect.Effect<void, never, any>
    }) {}
    const device = Audio.silent({ trace: trace => void heard.push({ at, trace }) })
    await inRoom(yard, Story.run(Browser.node(Page, h => h.div())).pipe(Effect.provide(Input.layer(PadKeys)), Effect.provide(device)) as never,
      ({ story, beat }) => Effect.gen(function*() {
        for (at = 0; at < 20 && !failed; at++) {
          // The page hits again before it knows of the first time.
          yield* story.hold(0, Pad.Hit, at !== 1)
          yield* Effect.catchCause(story.tick() as Effect.Effect<void>, cause => Effect.sync(() => { failed = Cause.pretty(cause) }))
          yield* beat(1, at === 0 ? pressing(Pad.Hit) : Input.neutral)
        }
      }) as never)
    return { failed, shots: heard.flatMap(({ at, trace }) => trace._tag === "Start" ? [{ at, url: trace.url, gain: trace.gain }] : []) }
  }

  it("is not heard, and what every machine agrees on is, as it was then", async () => {
    const asked: (readonly [by: string, hits: number])[] = []
    const { failed, shots } = await rivalled((yard, match) => Effect.gen(function*() {
      yield* Audio.cue(yard.hit.confirmed, sound("hit"), Effect.fnUntraced(function*(by) {
        asked.push([by, yield* yard.hits])
        return { gain: Number(by) + 1 }
      }))
      yield* Audio.cue(match.heard(Bell), sound("bell"))
    }))
    expect(failed).toBe("")
    expect(shots.map(it => it.url).toSorted()).toEqual([...Array(3).fill("/bell.ogg"), ...Array(3).fill("/hit.ogg")])
    // The page saw its own hit in the first tick, and the room agrees some ticks later.
    for (const { at } of shots) expect(at).toBeGreaterThanOrEqual(3)
    expect(asked.map(([by]) => by).toSorted()).toEqual(["0", "0", "1"])
    // The page showed all three by then.
    expect(asked[0]![1]).toBeLessThan(3)
    expect(asked[2]![1]).toBe(3)
  })

  it("cannot reach a cue through a signal of the page", async () => {
    const { failed, shots } = await rivalled(yard => Effect.gen(function*() {
      const flash = yield* Node.signal()
      yield* Node.connect(yard.hit, () => flash.emit())
      yield* Audio.cue(flash, sound("flash"))
    }))
    expect(failed).toContain("is told something because of something that was only predicted")
    expect(shots).toEqual([])
  })

  it("cannot add a cue", async () => {
    const { failed } = await rivalled(yard => Effect.gen(function*() {
      const phase = yield* Mode.make<{ Calm: void; Wild: void }>()("Phase", "Calm", () => ({
        Calm: Effect.void, Wild: Audio.cue(yard.hit.confirmed, sound("hit"))
      }))
      yield* Node.connect(yard.hit, () => phase.go("Wild"))
    }))
    expect(failed).toContain("is there because of something that was only predicted")
  })
})
