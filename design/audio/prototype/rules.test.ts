/** The rules, without a device: what a rollback does, what a locked browser does, and ion-rush as a whole. */
import { inspect } from "node:util"
import { Effect, Logger, Schema } from "effect"
import { describe, expect, it, vi } from "vitest"
import { Input, Message, Node, Node2D, Node3D, Player, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Draw3D } from "@arcadekit/three"
import { Story } from "arcadekit/testing"
import { many } from "../../../packages/arcadekit/test/hosting.ts"
import { inRoom, pressing } from "../../../packages/arcadekit/test/page-room.ts"
import { graphics } from "../../../examples/ion-rush/test/art.ts"
import { MenuKeys, PilotKeys } from "../../../examples/ion-rush/src/web/keys.ts"
import { Audio, Audio2D, Audio3D, type Sounding } from "./nodes/audio.ts"
import type { Trace } from "./engine/output.ts"
import { IonRush } from "./nodes/ion-rush/game/game.ts"
import { Menu } from "../../../examples/ion-rush/src/game/menu.ts"
import { Platform } from "./nodes/ion-rush/game/platform.ts"

const Clips = Asset.bundle("rules", { fanfare: Asset.sound("fanfare"), hum: Asset.sound("hum"), pick: Asset.sound("pick") })
const Pad = Input.actions("Arena", { Grab: Input.button(), Lock: Input.button() })
class Taken extends Message.make("Taken", { by: Schema.String }) {}

const Music = Audio.bus("music")

/** Lives for three ticks, which is less than the way to the host and back. */
class Flash extends Node.Service<Flash>()("Flash", {
  make: () => Effect.as(Node.after("50 millis", Node.free), {})
}) {}

/** One coin, which belongs to the first who grabs it. Its owner then stands on a podium. */
class Coin extends Node.Service<Coin>()("Coin", { make: () => Effect.succeed({ worth: 5 }) }) {}
class Podium extends Node.Service<Podium>()("Podium", { make: ({ by }: { readonly by: string }) => Effect.succeed({ by }) }) {}
class Arena extends Node.Service<Arena>()("Arena", {
  make: Effect.gen(function*() {
    const owner = yield* Node.state<string | null>(null), grabbed = yield* Node.signal<string>()
    const floor = yield* Node.group("Floor", Coin), podium = yield* Node.group("Podium", Podium)
    const flash = yield* Node.group("Flash", Flash)
    yield* floor.spawn()
    yield* Node.connect(Player.anyone.pressed(Pad.Lock), () => owner.set("nobody"))
    yield* Node.connect(Player.anyone.pressed(Pad.Grab), Effect.fnUntraced(function*({ by }) {
      if ((yield* owner.get) !== null) return
      yield* owner.set(by)
      yield* floor.free()
      yield* podium.spawn({ by })
      yield* flash.spawn()
      yield* grabbed.emit(by)
      yield* Node.announce(new Taken({ by }))
    }))
    return { owner: owner.get, grabbed }
  })
}) {}
const arena = many(Node.simulation(Arena, { input: [Pad], emits: [Taken] }), { room: "room", seats: 2 })

class FlashView extends Node.Service<FlashView>()("FlashView", {
  make: (_: Node.Observed<typeof Flash>) => Audio.Sound.add("Cut", { sound: Clips.fanfare, playing: true, loop: false })
}) {}
class FlashEnd extends Node.Service<FlashEnd>()("FlashEnd", {
  make: (_: Node.Observed<typeof Flash>) => Effect.gen(function*() {
    const bang = yield* Audio.Sound.add("Bang", { sound: Clips.fanfare, playing: true, loop: false })
    yield* Node.ending(bang.drain)
  })
}) {}
/** It hums, and the music is quieter near it. */
class CoinView extends Node.Service<CoinView>()("CoinView", {
  make: (_: Node.Observed<typeof Coin>) => Effect.gen(function*() {
    yield* Audio.Sound.add("Hum", { sound: Clips.hum, playing: true })
    yield* Audio.mix(Music, { duck: 0.25 })
  })
}) {}
class PodiumView extends Node.Service<PodiumView>()("PodiumView", {
  make: ({ by }: Node.Observed<typeof Podium>) => Audio.Sound.add(`Fanfare ${by}`, { sound: Clips.fanfare, playing: true, loop: false })
}) {}
class ArenaView extends Node.Service<ArenaView>()("ArenaView", {
  make: Effect.fn(function*({ owner }: Node.Observed<typeof Arena>) {
    yield* Node.follow(Coin, CoinView)
    yield* Node.follow(Podium, PodiumView)
    yield* Node.follow(Flash, FlashView)
    yield* Node.follow(Flash, FlashEnd)
    // How loud it is comes from the confirmed tick too, so a guess cannot open it.
    yield* Audio.Sound.add("Mine", { sound: Clips.hum, playing: Effect.map(owner, owner => owner === "0") })
  })
}) {}
class Page extends Node.Service<Page>()("Page", {
  make: Effect.gen(function*() {
    const match = yield* Session.add("Arena", arena.game, { at: Session.room("room") })
    const pick = yield* Audio.Sound.add("Pick", { sound: Clips.pick })
    yield* Node.connect(match.heard(Taken), () => pick.play())
    yield* Node.follow(Arena, ArenaView, { in: match })
    return { match }
  })
}) {}

const short = (name: string) => name.split("/").filter(part => !part.startsWith("#")).at(-1)!
const said = (events: readonly Trace[]) => events.flatMap(event =>
  event._tag === "Start" ? [`${short(event.name)} starts`] : event._tag === "Stop" ? [`${short(event.name)} stops`]
    : event._tag === "Mix" ? [`${event.bus} at ${event.gain}`] : [])

/** One grabs the coin, and the page guesses that it is theirs. Before that the rival did something, or nothing. */
const grab = (rival?: Input.Action) => {
  const events: Trace[] = [], device = Audio.silent({ trace: event => void events.push(event), seconds: 1 }), guessed: (string | null)[] = []
  let heard: string[] = []
  return inRoom(arena, Story.run(Browser.node(Page, h => h.div())).pipe(
    Effect.provide([Input.layer(Input.bind(Pad, { Grab: [], Lock: [] })), device.layer])
  ), ({ story, beat }) => Effect.gen(function*() {
    yield* story.hold(0, Pad.Grab, true)
    for (let i = 0; i < 20; i++) {
      yield* story.tick()
      guessed.push((yield* story.look(Arena, arena => arena.owner)) ?? null)
      yield* beat(1, rival && i === 0 ? pressing(rival) : Input.neutral)
    }
    heard = said(events)
  })).then(() => ({ said: heard, guessed: guessed.filter((it, i) => it !== guessed[i - 1]) }))
}

describe("a tick that is rolled back", () => {
  it("makes no sound, and what took its place makes its own", async () => {
    const { said, guessed } = await grab(Pad.Grab)
    expect(guessed).toEqual(["0", "1"])
    console.log("guess taken back:", said.join(", "))
    // The flash of the rival was over before this page heard of it, so nothing ever followed it.
    expect([...said].sort()).toEqual(["Fanfare 1 starts", "Hum starts", "Hum stops", "Pick starts", "music at 0.25", "music at 1"])
  })
  it("sounds once when the guess was right", async () => {
    const { said, guessed } = await grab()
    expect(guessed).toEqual(["0"])
    console.log("guess was right:", said.join(", "))
    expect([...said].sort()).toEqual(["Bang starts", "Fanfare 0 starts", "Hum starts", "Hum stops", "Mine starts", "Pick starts", "music at 0.25", "music at 1"])
  })
  it("ends neither a sound nor a mix when the node comes back", async () => {
    const { said, guessed } = await grab(Pad.Lock)
    console.log("coin came back:", said.join(", "))
    expect(guessed).toEqual(["0", "nobody"])
    expect([...said].sort()).toEqual(["Hum starts", "music at 0.25"])
  })
  it("lets a sound that plays its end finish at home", async () => {
    const events: Trace[] = []
    class Home extends Node.Service<Home>()("Home", {
      make: Effect.gen(function*() {
        const match = yield* Session.add("Arena", Node.simulation(Arena, { input: [Pad], emits: [Taken], players: 1 }))
        yield* Node.follow(Arena, ArenaView, { in: match })
      })
    }) {}
    await Effect.runPromise(Effect.gen(function*() {
      const story = yield* Story.run(Browser.node(Home, h => h.div()))
      yield* story.tick(3)
      yield* Effect.sleep(5)
      yield* story.press(0, Pad.Grab)
      for (let i = 0; i < 12; i++) {
        yield* story.tick()
        yield* Effect.sleep(1)
      }
      const heard = said(events)
      console.log("plays its end:", heard.join(", "))
      expect(heard).toContain("Cut stops")
      expect(heard).toContain("Bang starts")
      expect(heard).not.toContain("Bang stops")
    }).pipe(Effect.scoped, Effect.provide([
      Input.layer(Input.bind(Pad, { Grab: [], Lock: [] })), Audio.silent({ trace: event => void events.push(event), seconds: 1 }).layer
    ])) as Effect.Effect<void>)
  })
  type Ways = Record<string, (arena: Node.Observed<typeof Arena>, pick: Sounding<never>) => Effect.Effect<void, never, any>>
  const ways: Ways = {
    "a predicted signal": ({ grabbed }, pick) => Node.connect(grabbed, () => pick.play()),
    "a fork in one": ({ grabbed }, pick) => Node.connect(grabbed, () => Node.fork(pick.play())),
    "a signal of the page that one emits": ({ grabbed }, pick) => Effect.gen(function*() {
      const mine = yield* Node.signal()
      yield* Node.connect(mine, () => pick.play())
      yield* Node.connect(grabbed, () => mine.emit())
    }),
    "a process that reads what is shown": ({ owner }, pick) => Node.process(Effect.flatMap(owner, owner => owner === null ? Effect.void : pick.play()))
  }
  it.each(Object.entries(ways))("is refused, also at home, for %s", async (way, connect) => {
    const events: Trace[] = [], errors: string[] = []
    class Eager extends Node.Service<Eager>()("Eager", {
      make: Effect.fn(function*(arena: Node.Observed<typeof Arena>) {
        yield* connect(arena, yield* Audio.Sound.add("Pick", { sound: Clips.pick })) as Effect.Effect<void, never, Node.Making>
      })
    }) {}
    class Home extends Node.Service<Home>()("Home", {
      make: Effect.gen(function*() {
        const match = yield* Session.add("Arena", Node.simulation(Arena, { input: [Pad], emits: [Taken], players: 1 }))
        yield* Node.follow(Arena, Eager, { in: match })
      })
    }) {}
    const exit = await Effect.runPromise(Effect.gen(function*() {
      const story = yield* Story.run(Browser.node(Home, h => h.div()))
      yield* story.tick(3)
      yield* story.press(0, Pad.Grab)
      yield* story.tick(3)
      yield* Effect.sleep(5)
    }).pipe(
      Effect.scoped, Effect.exit,
      Effect.provide([
        Input.layer(Input.bind(Pad, { Grab: [], Lock: [] })), Audio.silent({ trace: event => void events.push(event) }).layer,
        Logger.layer([Logger.make(({ cause }) => void errors.push(inspect(cause, { depth: 9 })))])
      ])
    ) as Effect.Effect<unknown>)
    const [line] = /TypeError: .*/.exec(inspect(exit, { depth: 9 }) + errors.join()) ?? []
    console.log(`${way}:`, line)
    expect(line).toMatch(/a rollback can take back/)
    expect(said(events)).toEqual([])
  })
  it("does not see a guess that a state of the page or a fork has read", async () => {
    const events: Trace[] = []
    class Copy extends Node.Service<Copy>()("Copy", {
      make: Effect.fn(function*({ owner, grabbed }: Node.Observed<typeof Arena>) {
        const state = yield* Audio.Sound.add("FromState", { sound: Clips.pick })
        const fork = yield* Audio.Sound.add("FromFork", { sound: Clips.pick })
        const mine = yield* Node.state(false)
        yield* Node.connect(grabbed, () => mine.set(true))
        yield* Node.process(Effect.flatMap(mine.get, mine => mine ? state.play() : Effect.void))
        yield* Node.fork(Effect.forever(Effect.andThen(Effect.sleep(1), Effect.flatMap(owner, owner => owner === null ? Effect.void : fork.play()))))
      })
    }) {}
    class Home extends Node.Service<Home>()("Home", {
      make: Effect.gen(function*() {
        const match = yield* Session.add("Arena", Node.simulation(Arena, { input: [Pad], emits: [Taken], players: 1 }))
        yield* Node.follow(Arena, Copy, { in: match })
      })
    }) {}
    await Effect.runPromise(Effect.gen(function*() {
      const story = yield* Story.run(Browser.node(Home, h => h.div()))
      yield* story.tick(3)
      yield* story.press(0, Pad.Grab)
      yield* story.tick(2)
      yield* Effect.sleep(10)
    }).pipe(Effect.scoped, Effect.provide([
      Input.layer(Input.bind(Pad, { Grab: [], Lock: [] })), Audio.silent({ trace: event => void events.push(event) }).layer
    ])) as Effect.Effect<void>)
    expect(said(events)).toContain("FromState starts")
    expect(said(events)).toContain("FromFork starts")
  })
  it("plays for what is confirmed, and may look where that is", async () => {
    const events: Trace[] = []
    class Late extends Node.Service<Late>()("Late", {
      make: Effect.fn(function*({ grabbed, owner }: Node.Observed<typeof Arena>) {
        const pick = yield* Audio.Sound.add("Pick", { sound: Clips.pick })
        yield* Node.connect(grabbed.confirmed, () => Effect.andThen(owner, pick.play()))
      })
    }) {}
    class Home extends Node.Service<Home>()("Home", {
      make: Effect.gen(function*() {
        const match = yield* Session.add("Arena", Node.simulation(Arena, { input: [Pad], emits: [Taken], players: 1 }))
        yield* Node.follow(Arena, Late, { in: match })
      })
    }) {}
    await Effect.runPromise(Effect.gen(function*() {
      const story = yield* Story.run(Browser.node(Home, h => h.div()))
      yield* story.tick(3)
      yield* story.press(0, Pad.Grab)
    }).pipe(Effect.scoped, Effect.provide([
      Input.layer(Input.bind(Pad, { Grab: [], Lock: [] })), Audio.silent({ trace: event => void events.push(event), seconds: 0 }).layer
    ])) as Effect.Effect<void>)
    expect(said(events)[0]).toBe("Pick starts")
  })
})

describe("a locked device", () => {
  it("starts what is on, together, and forgets what was played", () => {
    const events: Trace[] = [], device = Audio.silent({ locked: true, seconds: 1, trace: event => void events.push(event) }), ends: string[] = []
    class Title extends Node.Service<Title>()("Title", {
      make: Effect.gen(function*() {
        yield* Audio.Sound.add("Music", { sound: Clips.hum, playing: true })
        yield* Audio.Sound.add("Wind", { sound: Clips.fanfare, playing: true })
        const click = yield* Audio.Sound.add("Click", { sound: Clips.pick })
        yield* Node.connect(click.ended, end => Effect.sync(() => void ends.push(end)))
        return { click: click.play(), locked: yield* Audio.locked }
      })
    }) {}
    return Effect.runPromise(Effect.gen(function*() {
      const story = yield* Story.run(Browser.node(Title, h => h.div()))
      yield* story.tick(10)
      yield* story.click(Title, title => title.click)
      yield* Effect.sleep(5)
      expect(events.filter(({ _tag }) => _tag === "Start")).toEqual([])
      expect(yield* story.read(title => title.locked)).toBe(true)
      device.unlock()
      yield* Effect.sleep(5)
      yield* story.click(Title, title => title.click)
      const starts = events.flatMap(event => event._tag === "Start" ? [{ name: short(event.name), at: event.at }] : [])
      expect(starts).toEqual([{ name: "Music", at: 0 }, { name: "Wind", at: 0 }, { name: "Click", at: undefined }])
      expect(ends).toEqual(["missed"])
    }).pipe(Effect.scoped, Effect.provide(device.layer)) as Effect.Effect<void>)
  })
})

describe("a sound in the plane", () => {
  it("does not jump from one side to the other, and is heard from the listener", () => {
    const events: Trace[] = [], device = Audio.silent({ trace: event => void events.push(event) })
    class Source extends Node.Service<Source>()("Source", {
      make: Effect.gen(function*() {
        const x = yield* Node.state(-3)
        yield* Node2D.bind(Effect.map(x.get, x => ({ x, y: 0 })))
        yield* Audio2D.Sound.add("Hum", { sound: Clips.hum, playing: true, range: 100 })
        return { x }
      })
    }) {}
    class Ear extends Node.Service<Ear>()("Ear", {
      make: Effect.gen(function*() {
        const x = yield* Node.state(0)
        yield* Node2D.bind(Effect.map(x.get, x => ({ x, y: 0 })))
        yield* Audio2D.Listener.add("Listener")
        return { x }
      })
    }) {}
    class Field extends Node.Service<Field>()("Field", {
      make: Effect.gen(function*() { return { source: yield* Source.add("Source"), ear: yield* Ear.add("Ear") } })
    }) {}
    return Effect.runPromise(Effect.gen(function*() {
      const story = yield* Story.run(Browser.node(Field, h => h.div())), pans: string[] = []
      const at = (source: number, ear: number) => Effect.gen(function*() {
        yield* story.click(Field, field => Effect.andThen(field.source.x.set(source), field.ear.x.set(ear)))
        yield* story.tick()
        yield* Effect.sleep(2)
        const last = events.findLast(event => event._tag === "Levels")
        if (last?._tag === "Levels") pans.push(`${source - ear}: gain ${last.levels.near.toFixed(3)} pan ${last.levels.pan.toFixed(3)}`)
      })
      yield* story.tick(2)
      yield* Effect.sleep(2)
      for (const [source, ear] of [[-0.1, 0], [0.1, 0], [3, 0], [3, 53], [3, 203]] as const) yield* at(source, ear)
      console.log("source seen from the ear,", pans.join(" | "))
      expect(pans).toEqual([
        "-0.1: gain 0.999 pan -0.002", "0.1: gain 0.999 pan 0.002", "3: gain 0.970 pan 0.060",
        "-50: gain 0.500 pan -1.000", "-200: gain 0.000 pan -1.000"
      ])
    }).pipe(Effect.scoped, Effect.provide(device.layer)) as Effect.Effect<void>)
  })
})

describe("the ear", () => {
  const start = async (page: Browser.Root<any>) => {
    const events: Trace[] = []
    await Effect.runPromise(Effect.gen(function*() {
      const story = yield* Story.run(page)
      yield* story.tick(2)
      yield* Effect.sleep(2)
    }).pipe(Effect.scoped, Effect.provide([
      graphics, Canvas.layer, Audio.silent({ trace: event => void events.push(event) }).layer
    ])) as Effect.Effect<void>)
    return events.flatMap(event => event._tag === "Start" ? [{ near: event.levels.near, pan: Number(event.levels.pan.toFixed(2)) }] : [])
  }
  it("looks where the camera looks", async () => {
    class Eye extends Node.Service<Eye>()("Eye", {
      make: Effect.gen(function*() {
        yield* Node3D.place({ x: 20, y: 0, z: 0 })
        yield* Draw3D.Camera.add("Camera", { lookAt: [0, 0, 0] })
      })
    }) {}
    class Around extends Node.Service<Around>()("Around", {
      make: Effect.gen(function*() {
        yield* Eye.add("Eye")
        yield* Audio3D.Sound.add("Ahead", { sound: Clips.hum, playing: true })
      })
    }) {}
    expect(await start(Browser.node(Around, h => h.div()))).toEqual([{ near: 0.5, pan: 0 }])
  })
  it("is upright in the plane, whatever carries the camera", async () => {
    class Tank extends Node.Service<Tank>()("Tank", {
      make: Effect.gen(function*() {
        yield* Node2D.place({ x: 0, y: 0, angle: Math.PI })
        yield* Draw2D.Camera.add("Camera")
      })
    }) {}
    class Right extends Node.Service<Right>()("Right", {
      make: Effect.gen(function*() {
        yield* Node2D.place({ x: 300, y: 0 })
        yield* Audio2D.Sound.add("Hum", { sound: Clips.hum, playing: true })
      })
    }) {}
    class Field extends Node.Service<Field>()("Field", {
      make: Effect.gen(function*() {
        yield* Tank.add("Tank")
        yield* Right.add("Right")
      })
    }) {}
    expect(await start(Browser.node(Field, h => h.div()))).toEqual([{ near: 0.85, pan: 0.3 }])
  })
  it("is everywhere on a page without one", async () => {
    class Bare extends Node.Service<Bare>()("Bare", {
      make: Effect.gen(function*() {
        yield* Audio2D.Sound.add("Plane", { sound: Clips.hum, playing: true })
        yield* Audio3D.Sound.add("Space", { sound: Clips.hum, playing: true })
      })
    }) {}
    expect(await start(Browser.node(Bare, h => h.div()))).toEqual([{ near: 1, pan: 0 }, { near: 1, pan: 0 }])
  })
})

describe("ion-rush", () => {
  vi.stubGlobal("window", { innerWidth: 1440, innerHeight: 810 })
  const open = (events: Trace[]) => {
    const device = Audio.silent({ seconds: 0.5, trace: event => void events.push(event) })
    return Story.run(Browser.node(IonRush, h => h.main())).pipe(
      Effect.provideService(Platform, { best: null, save: () => Effect.void }),
      Effect.provide([graphics, device.layer, Input.layer(MenuKeys, PilotKeys)])
    )
  }
  it("pauses, resumes, starts over and leaves", () => {
    const events: Trace[] = []
    let seen = 0
    const step = (label: string) => Effect.andThen(Effect.sleep(2), Effect.sync(() => {
      const news = events.slice(seen)
      seen = events.length
      const lines = news.flatMap(event => {
        switch (event._tag) {
          case "Start": return [`${short(event.name)} starts`]
          case "Stop": return [`${short(event.name)} stops over ${event.fade.toFixed(2)} s`]
          case "Pause": return event.paused || label === "resume" ? [`${short(event.name)} ${event.paused ? "stands still" : "goes on"}`] : []
          case "Mix": return [`bus ${event.bus} at gain ${event.gain}`]
          case "Levels": return []
          default: {
            const never: never = event
            throw new TypeError(String(never))
          }
        }
      }).filter((line, i, all) => all.indexOf(line) === i)
      console.log(label.padEnd(8), lines.join(", "))
      return lines
    }))
    return Effect.runPromise(Effect.gen(function*() {
      const story = yield* open(events)
      yield* story.tick(5)
      yield* step("title")
      yield* story.tap(0, Input.key("Enter"))
      yield* story.tick(190)
      yield* story.tap(0, Input.key("Space"))
      yield* story.tick(2)
      expect((yield* step("race")).sort()).toEqual(["Music starts", "Rush starts", "Signal starts", "Turbine starts"])
      yield* story.tap(0, Input.key("Escape"))
      yield* story.tick(10)
      expect(yield* step("pause")).toEqual(expect.arrayContaining(["Turbine stands still", "bus music at gain 0"]))
      yield* story.tap(0, Input.key("Enter"))
      yield* story.tick(10)
      expect(yield* step("resume")).toEqual(expect.arrayContaining(["Turbine goes on", "bus music at gain 0.26"]))
      yield* story.tap(0, Input.key("KeyR"))
      yield* story.tick(5)
      yield* step("restart")
      yield* story.tap(0, Input.key("KeyM"))
      yield* story.tick(2)
      yield* step("mute")
      yield* story.click(IonRush, Menu.Leave)
      yield* story.tick(3)
      yield* step("leave")
    }).pipe(Effect.scoped) as Effect.Effect<void>)
  })
})
