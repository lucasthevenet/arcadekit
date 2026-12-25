import { expect, it, vi } from "@effect/vitest"
import { Input, type Scene, Session } from "arcadekit"
import { Canvas } from "arcadekit/browser"
import { Story, TestDevices } from "arcadekit/testing"
import { Effect, Layer } from "effect"
import { HtmlServer } from "effect/ui/html"
import { HtmlPlay } from "effect/ui/html/testing"
import { Locator, TestHost } from "effect/ui/testing"
import { free } from "../src/fight/bout.ts"
import { Bit, Duelist } from "../src/fight/controls.ts"
import { sparring } from "../src/fight/cpu.ts"
import { Duel } from "../src/fight/duel.ts"
import { type Look, maxGold, roundTicks } from "../src/fight/model.ts"
import { begin, blank } from "../src/fight/rules.ts"
import { drilled, frames, undrilled } from "../src/game/drill.ts"
import { defaults, Game, Menu, type Services, type Settings } from "../src/game/game.ts"
import { focused, loudest } from "../src/game/menu.ts"
import { longestDelay } from "../src/net/match.ts"
import { enter as step, hall } from "./dojo.ts"
import { rooms } from "../src/net/room.ts"
import { Lens, Theatre, TheatreLogic } from "../src/game/theatre.ts"
import type { World } from "../src/view/world.ts"
import { spokenNews } from "../src/web/calls.ts"
import { entries } from "../src/web/catalogue.ts"
import { verdict } from "../src/web/results.ts"
import { screens } from "../src/web/screens.ts"

// The local tree, the bindings and the page are the real ones. Only the picture, the sounds and the storage are not.
vi.stubGlobal("window", { location: { search: "" } })
const dark = {
  view: Canvas.scene(TheatreLogic).make({ size: [16, 9], view: () => null }),
  picture: "low", exposed: 0, project: () => undefined
} as unknown as World

const open = Effect.fn(function* (settings: Settings = defaults, wins = 0) {
  const heard: string[] = []
  const watched = { count: 0, delay: -1 }
  const saved: { settings: Settings; wins: number } = { settings, wins }
  const note = (what: string) => Effect.sync(() => void heard.push(what))
  const services: Services = {
    settings, wins,
    save: settings => Effect.sync(() => void (saved.settings = settings)),
    win: Effect.sync(() => void saved.wins++),
    mix: ({ muted }) => note(muted ? "muted" : "mixed"),
    music: note, call: note, strike: ({ kind }) => note(kind),
    watch: () => Effect.sync(() => void watched.count++), thunder: () => note("thunder"),
    seed: 1, slow: ticks => Effect.sync(() => void (watched.delay = ticks))
  }
  const page = screens(services, dark)
  const story = yield* Story.run(page, { actions: [Menu, Duelist, Lens], seats: 2 })
  const shown = Effect.map(story.view(Game), snapshot => snapshot!)
  /** A snapshot brings the scenes that its view reads. */
  const drawn = <A, E, R>(drawing: Effect.Effect<A, E, R>) =>
    drawing as Effect.Effect<A, E, Exclude<R, Scene.InScope<"Bindings">>>
  const game = Effect.map(story.model(Game), model => model!)
  return {
    ...story, game, watched,
    // The effects of a tick run in fibers of their own, right after it.
    heard: Effect.as(Effect.yieldNow, heard),
    saved: Effect.as(Effect.yieldNow, saved),
    duel: Effect.map(story.model(Duel), model => model!),
    at: Effect.map(game, model => focused(model)?.id),
    /** What the page shows, as the HTML that a browser gets. */
    html: drawn(Effect.flatMap(shown, it => HtmlServer.renderToHtml(page.component, it))).pipe(Effect.map(it => it.html)),
    /** Click something on the page, as a mouse does. */
    push: (target: string | Locator.Locator) =>
      Effect.gen(function* () {
        const play = yield* drawn(HtmlPlay.make(page.component, yield* shown))
        yield* play.click(target)
        for (const { message } of play.root.emitted) yield* story.click(Game, message as Input.Pressable)
        yield* story.tick()
      }).pipe(Effect.provide(TestHost.layer())),
    key: (code: string, seat = 0) => story.tap(seat, Input.key(code)),
    pad: (button: Parameters<typeof Input.pad>[0], seat = 0) => story.tap(seat, Input.pad(button))
  }
})
type Page = Effect.Success<ReturnType<typeof open>>

/** No room answers, which only the lab would notice. */
const alone = Layer.succeed(Session.Transport, Session.Transport.of({ join: () => Effect.never }))
type Needs = Effect.Services<ReturnType<typeof open>>
const duel = <E>(name: string, body: () => Effect.Effect<void, E, Needs>, patience?: number) =>
  it.effect(name, () => Effect.provide(body(), alone), patience)

/** From the title into a match of some mode, past the entrance and the call. */
const enter = Effect.fn(function* (page: Page, mode: "cpu" | "versus" | "training" | "link") {
  yield* page.click(Game, Menu.Open({ mode }))
  yield* page.tick()
  yield* page.click(Game, Menu.Begin)
  yield* page.tick()
  while ((yield* page.duel).phase !== "fight") yield* page.tick(10)
})
/** Let the match run until somebody has won it. */
const finish = Effect.fn(function* (page: Page) {
  for (let i = 0; i < 400 && (yield* page.game).screen === "duel"; i++) yield* page.tick(100)
})

duel("two presses of Enter start a duel against the machine", () =>
  Effect.gen(function* () {
    const page = yield* open()
    yield* page.tick()
    expect(yield* page.game).toMatchObject({ screen: "title" })
    expect(yield* page.at).toBe("cpu")
    // Behind the menu two machines fight, whatever the player presses.
    yield* page.key("Enter")
    expect(yield* page.game).toMatchObject({ screen: "setup", mode: "cpu" })
    expect(yield* page.at).toBe("begin")
    yield* page.key("Enter")
    expect(yield* page.game).toMatchObject({ screen: "duel", attempt: 1 })
    expect(yield* page.duel).toMatchObject({ phase: "enter", round: 1 })
    expect(yield* page.heard).toEqual(["confirm", "confirm", "duel"])
  }))

duel("the menus can be walked with keys, a pad and a stick", () =>
  Effect.gen(function* () {
    const page = yield* open()
    yield* page.key("KeyS")
    expect(yield* page.at).toBe("versus")
    yield* page.pad("Down")
    yield* page.pad("Down")
    yield* page.pad("Down")
    expect(yield* page.at).toBe("help")
    yield* page.key("KeyD")
    expect(yield* page.at).toBe("settings")
    yield* page.key("KeyS")
    expect(yield* page.at).toBe("cpu")
    yield* page.hold(0, Menu.Along, 1)
    yield* page.tick(2)
    expect(yield* page.at).toBe("versus")
    yield* page.tick(30)
    yield* page.hold(0, Menu.Along, 0)
    expect(yield* page.at).not.toBe("versus")
    // The arrows belong to a second player and move the same menu.
    yield* page.click(Game, Menu.Point({ id: "training" }))
    yield* page.tick()
    yield* page.key("ArrowDown", 1)
    expect(yield* page.at).toBe("link")
    yield* page.pad("South", 1)
    expect(yield* page.game).toMatchObject({ screen: "setup", mode: "link" })
    yield* page.pad("East")
    expect(yield* page.game).toMatchObject({ screen: "title" })
    expect(yield* page.at).toBe("link")
  }))

duel("each player turns their own page of the catalogue", () =>
  Effect.gen(function* () {
    const page = yield* open()
    yield* page.click(Game, Menu.Open({ mode: "versus" }))
    yield* page.tick()
    yield* page.key("KeyA")
    expect((yield* page.game).looks).toEqual([1, 1])
    yield* page.key("ArrowRight", 1)
    expect((yield* page.game).looks).toEqual([1, 0])
    yield* page.key("Enter")
    expect((yield* page.duel).fighters.map(f => f.look)).toEqual([1, 0])
  }))

duel("against the machine the arrows of the first seat also choose the rival and its strength", () =>
  Effect.gen(function* () {
    const page = yield* open()
    yield* page.key("Enter")
    yield* page.key("KeyW")
    expect(yield* page.at).toBe("level")
    yield* page.key("KeyD")
    yield* page.key("KeyD")
    expect((yield* page.game).level).toBe(2)
    yield* page.key("KeyW")
    expect(yield* page.at).toBe("seat1")
    yield* page.key("Enter")
    expect((yield* page.game).looks).toEqual([0, 0])
  }))

duel("a pause freezes the duel, and coming back goes on from the same tick", () =>
  Effect.gen(function* () {
    const page = yield* open()
    yield* enter(page, "versus")
    yield* page.key("Escape")
    expect(yield* page.game).toMatchObject({ screen: "pause" })
    expect(yield* page.at).toBe("resume")
    const still = yield* page.duel
    yield* page.tick(90)
    expect(yield* page.duel).toEqual(still)
    yield* page.key("Enter")
    expect(yield* page.game).toMatchObject({ screen: "duel", attempt: 1 })
    yield* page.tick(5)
    const { clock, tick } = yield* page.duel
    expect(tick).toBeGreaterThan(still.tick)
    expect(clock).toBeLessThan(still.clock)
    expect((yield* page.heard).filter(cue => cue === "round" || cue === "fight")).toEqual(["round", "fight"])
  }))

duel("panels over the pause close back to the item that opened them", () =>
  Effect.gen(function* () {
    const page = yield* open()
    yield* enter(page, "cpu")
    yield* page.key("Escape")
    yield* page.click(Game, Menu.Point({ id: "help" }))
    yield* page.tick()
    yield* page.key("Enter")
    expect(yield* page.game).toMatchObject({ screen: "pause", panel: "help", page: 0 })
    yield* page.key("KeyD")
    expect(yield* page.game).toMatchObject({ page: 1 })
    expect(yield* page.at).toBe("page1")
    // Escape closes one thing at a time.
    yield* page.key("Escape")
    expect(yield* page.game).toMatchObject({ screen: "pause", panel: null })
    expect(yield* page.at).toBe("help")
    yield* page.key("Escape")
    expect(yield* page.game).toMatchObject({ screen: "duel" })
  }))

duel("leaving a duel returns to the title and its own fight", () =>
  Effect.gen(function* () {
    const page = yield* open()
    yield* enter(page, "cpu")
    yield* page.key("Escape")
    yield* page.key("KeyW")
    expect(yield* page.at).toBe("leave")
    yield* page.key("Enter")
    expect(yield* page.game).toMatchObject({ screen: "title", panel: null })
    expect((yield* page.duel).tick).toBeLessThan(10)
    expect((yield* page.heard).slice(-2)).toEqual(["back", "title"])
    const { length } = yield* page.heard
    yield* page.tick(900)
    // The fight behind the menu makes no sound and ends without a result.
    expect(yield* page.heard).toHaveLength(length)
    expect(yield* page.game).toMatchObject({ screen: "title", wins: 0 })
  }))

duel("settings are applied and saved as they change", () =>
  Effect.gen(function* () {
    const page = yield* open({ ...defaults, music: 9 }, 4)
    yield* page.click(Game, Menu.Panel({ panel: "settings" }))
    yield* page.tick()
    expect(yield* page.at).toBe("music")
    yield* page.key("KeyD")
    yield* page.key("KeyD")
    expect((yield* page.game).settings.music).toBe(loudest)
    yield* page.key("KeyS")
    yield* page.key("KeyS")
    yield* page.key("Enter")
    yield* page.key("KeyS")
    yield* page.key("KeyA")
    const { settings } = yield* page.game
    expect(settings).toEqual({ ...defaults, music: loudest, muted: true, picture: "ultra" })
    expect(yield* page.saved).toEqual({ settings, wins: 4 })
    expect(yield* page.heard).toContain("muted")
    yield* page.key("KeyM")
    expect((yield* page.game).settings.muted).toBe(false)
    const again = yield* open((yield* page.saved).settings, 4)
    expect(yield* again.game).toMatchObject({ settings: { picture: "ultra" }, wins: 4 })
  }))

duel("photo mode stops time and leaves for the screen it came from", () =>
  Effect.gen(function* () {
    const page = yield* open()
    yield* page.key("KeyP")
    expect(yield* page.game).toMatchObject({ screen: "title" })
    yield* enter(page, "versus")
    yield* page.key("KeyP")
    const { tick } = yield* page.duel
    yield* page.tick(30)
    expect((yield* page.duel).tick).toBe(tick)
    yield* page.key("Escape")
    expect(yield* page.game).toMatchObject({ screen: "duel" })
    yield* page.key("Escape")
    yield* page.click(Game, Menu.Photo)
    yield* page.tick()
    expect(yield* page.game).toMatchObject({ screen: "photo", behind: "pause" })
    yield* page.key("Enter")
    expect(yield* page.game).toMatchObject({ screen: "pause" })
  }))

duel("training shows its boxes, remembers the last move and starts over at once", () =>
  Effect.gen(function* () {
    const page = yield* open()
    yield* enter(page, "training")
    expect(yield* page.game).toMatchObject({ boxes: true })
    yield* page.hold(0, Duelist.Light, true)
    yield* page.tick(3)
    yield* page.hold(0, Duelist.Light, false)
    yield* page.tick(20)
    const { drill } = yield* page.game
    expect(drill.move).toEqual({ look: 0, id: "jab" })
    expect(drill.inputs.slice(0, 2).map(line => line.held)).toEqual([0, Bit.Light])
    expect(drill.inputs[1]!.ticks).toBe(3)
    yield* page.key("KeyR")
    expect(yield* page.game).toMatchObject({ screen: "duel", attempt: 2, drill: { move: null } })
    yield* page.key("KeyB")
    expect(yield* page.game).toMatchObject({ boxes: false, drill: { inputs: [] } })
  }))

it("getting up from the ground is not remembered as an attack", () => {
  const { fighters: [one, two], ...rest } = begin({ looks: [0, 1], cpu: [null, null], training: true, quick: true })
  const seen = (action: "rise" | "down" | "wake") =>
    drilled(undrilled, { ...rest, fighters: [{ ...one, action }, two] }).move
  expect([seen("down"), seen("wake"), seen("rise")]).toEqual([null, null, { look: 0, id: "rise" }])
})

duel("walking, jumping and turning the camera are not heard as steps through a menu", () =>
  Effect.gen(function* () {
    const page = yield* open()
    yield* enter(page, "versus")
    const { length } = yield* page.heard
    for (const code of ["KeyD", "KeyW", "KeyS", "KeyA"]) yield* page.key(code)
    yield* page.hold(0, Menu.Across, 1)
    yield* page.tick(60)
    yield* page.hold(0, Menu.Across, 0)
    yield* page.key("KeyP")
    yield* page.key("KeyA")
    yield* page.key("KeyW")
    expect(yield* page.game).toMatchObject({ screen: "photo" })
    expect((yield* page.heard).slice(length)).not.toContain("select")
  }))

duel("Heavy on a gamepad is a blow in training and not a new start", () =>
  Effect.gen(function* () {
    const page = yield* open()
    yield* enter(page, "training")
    yield* page.pad("North")
    yield* page.tick(3)
    expect((yield* page.duel).fighters[0].action).toBe("palm")
    expect(yield* page.game).toMatchObject({ screen: "duel", attempt: 1 })
  }))

duel("the pad button that closes a menu does not strike", () =>
  Effect.gen(function* () {
    const page = yield* open()
    yield* enter(page, "versus")
    const action = Effect.map(page.duel, ({ fighters }) => fighters[0].action)
    /** South and East each drive two actions, and a thumb stays down for some ticks. */
    const thumb = Effect.fn(function* (button: "South" | "East", down: boolean) {
      yield* page.hold(0, button === "South" ? Menu.Confirm : Menu.Cancel, down)
      yield* page.hold(0, button === "South" ? Duelist.Mend : Duelist.Special, down)
      yield* page.tick(6)
    })
    for (const [opens, button] of [["Escape", "South"], ["Escape", "East"], ["KeyP", "South"]] as const) {
      yield* page.key(opens)
      yield* thumb(button, true)
      expect(yield* page.game).toMatchObject({ screen: "duel" })
      yield* thumb(button, false)
      expect(yield* action).toBe("idle")
    }
    // Once it was let go, the same button is an attack again.
    yield* thumb("East", true)
    expect(yield* action).toBe("wave")
  }))

duel("the fight behind the title begins again when it is over", () =>
  Effect.gen(function* () {
    const page = yield* open()
    yield* page.tick()
    let before = 0
    for (let i = 0; i < 300; i++) {
      yield* page.tick(50)
      const { phase, tick } = yield* page.duel
      expect(phase).not.toBe("over")
      if (tick < before) break
      before = tick
    }
    expect((yield* page.duel).tick).toBeLessThan(before)
    expect(yield* page.game).toMatchObject({ screen: "title", wins: 0 })
  }), 60_000)

duel("boxes and an instant rematch are not for a match that counts", () =>
  Effect.gen(function* () {
    const page = yield* open()
    yield* enter(page, "cpu")
    yield* page.key("KeyB")
    yield* page.key("KeyR")
    expect(yield* page.game).toMatchObject({ boxes: false, attempt: 1, screen: "duel" })
  }))

duel("the delay of the lab stays within what the slider shows", () =>
  Effect.gen(function* () {
    const page = yield* open()
    yield* page.click(Game, Menu.Open({ mode: "link" }))
    yield* page.tick()
    yield* page.key("KeyW")
    expect(yield* page.at).toBe("delay")
    const { delay } = yield* page.game
    yield* page.key("KeyD")
    expect((yield* page.game).delay).toBe(delay + 1)
    yield* page.click(Game, Menu.Delay({ ticks: 99 }))
    yield* page.tick()
    expect((yield* page.game).delay).toBe(longestDelay)
    yield* Effect.yieldNow
    expect(page.watched.delay).toBe(longestDelay)
  }))

it.live("a rematch in the lab is another match", () =>
  Effect.gen(function* () {
    const page = yield* open()
    yield* page.click(Game, Menu.Open({ mode: "link" }))
    yield* page.tick()
    yield* page.click(Game, Menu.Begin)
    const until = (tick: number) => Effect.gen(function* () {
      for (let i = 0; i < 400 && ((yield* page.duel)?.tick ?? 0) < tick; i++) {
        yield* page.tick()
        yield* Effect.sleep(8)
      }
      return (yield* page.duel).tick
    })
    expect(yield* until(60)).toBeGreaterThanOrEqual(60)
    yield* page.key("Escape")
    yield* page.key("KeyR")
    expect((yield* page.duel)?.tick ?? 0).toBeLessThan(30)
    expect(yield* until(10)).toBeLessThan(60)
  }).pipe(Effect.provide(rooms({ delay: 10, jitter: 0, felt: 0 }, () => () => 0))), 15_000)

it.live("the lab plays across a network, and the menus hear what both ends agree on", () =>
  Effect.gen(function* () {
    const page = yield* open()
    yield* page.click(Game, Menu.Open({ mode: "link" }))
    yield* page.tick()
    yield* page.click(Game, Menu.Begin)
    for (let i = 0; i < 300 && (yield* page.duel)?.phase !== "fight"; i++) {
      yield* page.tick()
      yield* Effect.sleep(8)
    }
    expect(yield* page.duel).toMatchObject({ phase: "fight" })
    expect(page.watched.count).toBeGreaterThan(20)
    const { tick } = yield* page.duel
    /** Let both ends go on for a while, and tell where the duel is then. */
    const later = Effect.gen(function* () {
      for (let i = 0; i < 60; i++) {
        yield* page.tick()
        yield* Effect.sleep(8)
        expect((yield* page.duel).fighters[0].action).toBe("idle")
      }
      return (yield* page.duel).tick
    })
    // The match goes on until the referee has told both ends where to stop.
    yield* page.key("Escape")
    expect((yield* page.game).screen).toBe("pause")
    expect(yield* page.html).toContain("Rollback lab. The match goes on.")
    const stopped = yield* later
    expect(stopped).toBeGreaterThan(tick)
    expect(yield* page.html).toMatch(/Rollback lab\. The far end waits, \d+ s left\./)
    // The keys that walk through the pause menu do not reach the fighter.
    yield* page.key("KeyW")
    expect(yield* page.at).toBe("leave")
    expect(yield* later).toBe(stopped)
    yield* page.key("Escape")
    expect((yield* page.game).screen).toBe("duel")
    expect(yield* later).toBeGreaterThan(stopped)
  }).pipe(Effect.provide(rooms({ delay: 30, jitter: 5, felt: 0 }, () => () => 0))), 15_000)

duel("a lost match shows what happened, ends the streak and offers a rematch", () =>
  Effect.gen(function* () {
    const page = yield* open(defaults, 2)
    yield* page.push("Versus CPU")
    // Tetsu against Tetsu: only whose he is tells who won.
    yield* page.key("KeyA")
    yield* page.key("Enter")
    yield* finish(page)
    const html = yield* page.html
    for (const text of ["The machine’s Tetsu stands.", "Your Tetsu lies in pieces", ">You<", ">The machine<"])
      expect(html).toContain(text)
    const { attempt, screen, streak, tally, winner, wins } = yield* page.game
    expect({ attempt, screen, streak, winner, wins })
      .toEqual({ attempt: 1, screen: "results", streak: 0, winner: 1, wins: 2 })
    expect(tally[1].hits).toBeGreaterThan(0)
    expect(tally[1].damage).toBeGreaterThanOrEqual(28)
    expect(tally[0]).toMatchObject({ hits: 0, combo: 0 })
    expect(yield* page.heard).toContain("victory")
    yield* page.key("Enter")
    expect(yield* page.game).toMatchObject({ screen: "duel", attempt: 2, winner: -1 })
    yield* page.tick(3)
    expect((yield* page.game).tally[1]).toMatchObject({ hits: 0, combo: 0, damage: 0 })
    expect(yield* page.duel).toMatchObject({ round: 1, phase: "enter" })
  }), 60_000)

const buttons = ["Up", "Down", "Light", "Heavy", "Special", "Mend", "Grab", "Art", "Dash"] as const
duel("a win is saved, and the next one makes a streak", () =>
  Effect.gen(function* () {
    const page = yield* open(defaults, 2)
    yield* page.key("Enter")
    yield* page.click(Game, Menu.Grade({ level: 0 }))
    yield* page.tick()
    // Seat 0 plays with the hands of a master, so nothing here depends on luck.
    let seed = 1
    const roll = () => (seed = seed * 48271 % 2147483647) / 2147483647
    for (const streak of [1, 2]) {
      yield* page.key("Enter")
      const play = sparring(0, 2, roll, blank)
      for (let i = 0; i < 30_000 && (yield* page.game).screen === "duel"; i++) {
        const pad = play(yield* page.duel)
        yield* page.hold(0, Duelist.Move, Number((pad & Bit.Right) !== 0) - Number((pad & Bit.Left) !== 0))
        for (const button of buttons) yield* page.hold(0, Duelist[button], (pad & Bit[button]) !== 0)
        yield* page.tick()
      }
      yield* page.hold(0, Duelist.Move, 0)
      for (const button of buttons) yield* page.hold(0, Duelist[button], false)
      yield* page.tick()
      expect(yield* page.game).toMatchObject({ screen: "results", winner: 0, streak, wins: 2 + streak })
      expect(yield* page.saved).toEqual({ settings: defaults, wins: 2 + streak })
    }
  }), 60_000)

duel("the first touch puts the thumbs on the screen without taking the keys away", () =>
  Effect.gen(function* () {
    const page = yield* open()
    yield* page.click(Game, Menu.Touch)
    yield* page.tick(2)
    expect(yield* page.game).toMatchObject({ touch: true })
    yield* enter(page, "versus")
    yield* page.key("KeyJ")
    yield* page.tick(3)
    expect((yield* page.duel).fighters[0].action).toBe("jab")
    yield* page.click(Game, Menu.Mouse)
    yield* page.tick(2)
    expect(yield* page.game).toMatchObject({ touch: false })
  }))

duel("a throw counts as one blow", () =>
  Effect.gen(function* () {
    const page = yield* open()
    yield* enter(page, "versus")
    yield* page.hold(0, Duelist.Right, true)
    yield* page.tick(60)
    yield* page.hold(0, Duelist.Right, false)
    yield* page.key("KeyU")
    yield* page.tick(90)
    expect((yield* page.game).tally[0]).toMatchObject({ hits: 1, throws: 1 })
  }))

/** Photo mode with real devices in front of the camera's controls. */
const studio = Effect.gen(function* () {
  const page = yield* open()
  yield* enter(page, "versus")
  yield* page.key("KeyP")
  const devices = TestDevices.seats({ actions: [Lens] })
  const camera = Effect.map(page.model(Theatre), model => model!)
  return {
    devices, camera,
    /** What the devices say in every tick reaches the scene in the same tick. */
    pass: Effect.fn(function* (ticks = 1) {
      for (const [frame] of devices.advance(ticks)) {
        for (const axis of [Lens.Turn, Lens.Tilt, Lens.Dolly, Lens.Open, Lens.X, Lens.Y])
          yield* page.hold(0, axis, Number(frame!.actions[axis.id] ?? 0))
        yield* page.hold(0, Lens.Drag, frame!.actions[Lens.Drag.id] !== undefined)
        yield* page.tick()
      }
    })
  }
})

duel("a stick at rest leaves the photo camera where it is, and a push moves it", () =>
  Effect.gen(function* () {
    const { camera, devices, pass } = yield* studio
    const before = yield* camera
    for (const axis of ["LeftX", "LeftY", "RightX", "RightY"] as const) devices.axis(0, axis, 0.08)
    yield* pass(30)
    expect(yield* camera).toEqual(before)
    devices.axis(0, "LeftX", 0.9)
    yield* pass(10)
    expect((yield* camera).yaw).toBeGreaterThan(before.yaw + 0.1)
  }))

duel("a finger turns the photo camera by dragging and not by landing", () =>
  Effect.gen(function* () {
    const { camera, devices, pass } = yield* studio
    const { pitch, yaw } = yield* camera
    const finger = (id: number, type: "down" | "move" | "up", x: number, y: number) => {
      devices.pointer({ id, type, device: "touch", x, y, on: { x, y }, buttons: type === "up" ? 0 : 1 })
      return pass(3)
    }
    for (const id of [1, 2]) {
      yield* finger(id, "down", 0.85, 0.7)
      expect(yield* camera).toMatchObject({ pitch, yaw })
      yield* finger(id, "up", 0.85, 0.7)
    }
    yield* finger(3, "down", 0.8, 0.5)
    yield* finger(3, "move", 0.7, 0.5)
    expect((yield* camera).yaw).toBeGreaterThan(yaw + 0.1)
  }))

const hands = {
  jab: ["Light"], low: ["Light", "Down"], palm: ["Heavy"], overhead: ["Heavy", "ahead"], launcher: ["Heavy", "Down"],
  rush: ["Special", "ahead"], rise: ["Special", "Down"], grab: ["Grab"], art: ["Art"]
} as const
/** Play a move against a rival at arm's length: by how many ticks its user can act first, or that the rival falls. */
const played = (look: Look, id: keyof typeof hands, guarded: boolean) =>
  Effect.map(step({ looks: [look, 0], training: true }), story => {
    const { fighter, hold, meet, move, state, tap, until } = hall(story)
    meet(0.8)
    until(() => fighter(0).gold === maxGold)
    if (guarded) move(1, 1)
    if (guarded && id === "low") hold(1, "Down")
    const [button, way] = hands[id]
    if (way === "ahead") move(0, 1)
    if (way === "Down") hold(0, "Down")
    tap(0, button)
    move(0, 0)
    hold(0, "Down", false)
    expect(fighter(0).action).toBe(id)
    const falls = () => ["launched", "held"].includes(fighter(1).action)
    until(() => falls() || fighter(1).stun > 0)
    const since = [0, 0]
    until(() => {
      for (const seat of [0, 1] as const) if (since[seat] === 0 && free(fighter(seat))) since[seat] = state().tick
      return falls() || !since.includes(0)
    })
    return falls() ? "falls" : since[1]! - since[0]!
  })
for (const look of [0, 1] as const) {
  it.effect(`the frame data of ${entries[look].name} is what happens in a fight`, () =>
    Effect.gen(function* () {
      for (const id of Object.keys(hands) as (keyof typeof hands)[]) {
        const { guard, hit } = frames(look, id)
        const says = [hit, guard].map(it => typeof it === "number" ? it : "falls")
        expect([id, yield* played(look, id, false), yield* played(look, id, true)]).toEqual([id, ...says])
      }
    }))
}

it.effect("an attack from the air says whether it floors a standing rival", () =>
  Effect.gen(function* () {
    for (const look of [0, 1] as const) {
      // Each is begun on the way down, from where it lands on the rival.
      for (const [id, button, distance, height] of [
        ["airLight", "Light", 0.75, 0.9], ["airHeavy", "Heavy", 0.75, 1.3],
        ["dive", "Special", look === 0 ? 1.5 : 0.75, 1.3]
      ] as const) {
        const { fighter, meet, tap, until } = hall(yield* step({ looks: [look, 0], training: true }))
        meet(distance)
        tap(0, "Up")
        until(() => fighter(0).vy < 0 && fighter(0).y < height)
        tap(0, button)
        expect(fighter(0).action).toBe(id)
        until(() => fighter(1).combo > 0)
        const lands = fighter(1).action === "launched" ? "floors" : "by height"
        expect([look, id, frames(look, id).hit]).toEqual([look, id, lands])
      }
    }
  }))

duel("the table of controls has every key and button of a duel, under a short name", () =>
  Effect.gen(function* () {
    const page = yield* open()
    yield* page.push("How to play")
    const html = yield* page.html
    // A drawn arrow says its direction, and every other cap is text.
    const caps = (row: string) =>
      [...row.matchAll(/<kbd(?: aria-label="(\w+)")?>(.*?)<\/kbd>/g)].map(([, arrow, text]) => arrow ?? text).join(" ")
    const rows = [...html.matchAll(/<tr><th scope="row">(\w+)(.*?)<\/tr>/g)]
    expect(Object.fromEntries(rows.map(([, name, row]) => [name, caps(row!)]))).toEqual({
      Walk: "A D left right Stick left right", Jump: "W up Stick ↑ up", Crouch: "S down Stick ↓ down",
      Light: "J Num 4 , X", Heavy: "K Num 5 . Y", Special: "L Num 6 / B", Mend: "I Num 8 ' A", Grab: "U Num 7 ; LB",
      Art: "O Num 9 [ RT", Dash: "Space Num 0 ] RB"
    })
  }))

duel("the move list has every move that can be asked for", () =>
  Effect.gen(function* () {
    const page = yield* open()
    yield* page.push("How to play")
    for (const { moves } of entries) {
      yield* page.key("KeyD")
      const html = yield* page.html
      for (const [id, name] of Object.entries(moves)) {
        // These two only come after a jab, and are listed with it.
        if (id !== "cross" && id !== "kick") expect(html).toContain(`>${name}<`)
      }
    }
  }))

duel("a grade and a step of a volume can be clicked", () =>
  Effect.gen(function* () {
    const page = yield* open()
    yield* page.push("Versus CPU")
    yield* page.push("Master")
    expect((yield* page.game).level).toBe(2)
    yield* page.push("Back")
    yield* page.push("Settings")
    // The ticks of the music come first.
    const tick = (n: number) => Locator.make(`tick ${n}`, root => Locator.all(root, Locator.tag("i")).slice(n - 1, n))
    yield* page.push(tick(4))
    yield* page.push(tick(loudest + 2))
    expect((yield* page.game).settings).toMatchObject({ music: 4, sounds: 2 })
  }))

duel("two of the same fighter are told apart by whose they are", () =>
  Effect.gen(function* () {
    const page = yield* open()
    yield* page.push("Two players")
    yield* page.key("ArrowRight", 1)
    yield* page.key("Enter")
    while ((yield* page.duel).phase !== "fight") yield* page.tick(10)
    const html = yield* page.html
    for (const who of ["Player one’s Sagi", "Player two’s Sagi"]) {
      expect(html).toContain(`aria-label="${who}, health"`)
      expect(html).toContain(`aria-label="${who}, gold"`)
    }
    const won = { ...yield* page.duel, phase: "broken", phaseTick: 10, winner: 1 } as const
    expect(spokenNews(won, "versus")).toBe("Broken. Player two’s Sagi takes the round.")
    expect(spokenNews(won, "cpu")).toBe("Broken. The machine’s Sagi takes the round.")
    const [one, two] = won.fighters
    const hurt = { ...won, phase: "fight", phaseTick: 90, fighters: [{ ...one, health: 90 }, two] } as const
    expect(spokenNews(hurt, "cpu")).toBe("Your Sagi is close to breaking.")
  }))

it("a draw on the clock is not told as if both had fallen", () => {
  const start = begin({ looks: [0, 1], cpu: [null, null], training: false, quick: true })
  const late = { ...start, phase: "broken", phaseTick: 10, clock: 0, winner: -1 } as const
  expect(spokenNews(late, "versus")).toBe("Time. Nobody gives way.")
  expect(spokenNews({ ...late, clock: 100 }, "versus")).toBe("Broken. Neither stands.")
  const after = { ...late, phase: "whole", phaseTick: 60, clock: roundTicks } as const
  expect(spokenNews(after, "versus")).toBe("")
  const [one, two] = after.fighters
  expect(spokenNews({ ...after, fighters: [one, { ...two, action: "whole" }] }, "versus")).toContain("Mended")
  const { line, title } = verdict({ looks: [0, 1], mode: "versus", winner: -1 }, 180 * 60)
  expect(title + line).not.toMatch(/fall|left|lies/)
})
