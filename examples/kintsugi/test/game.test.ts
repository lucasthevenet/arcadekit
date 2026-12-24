import { expect, it } from "@effect/vitest"
import { Input, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { Effect, Layer } from "effect"
import { Bit, Duelist } from "../src/fight/controls.ts"
import { sparring } from "../src/fight/cpu.ts"
import { Duel, DuelLogic } from "../src/fight/duel.ts"
import { begin, blank } from "../src/fight/rules.ts"
import { drilled, undrilled } from "../src/game/drill.ts"
import { defaults, Game, gameLogic, Menu, type Services, type Settings } from "../src/game/game.ts"
import { focused, longestDelay, loudest } from "../src/game/menu.ts"
import { rooms } from "../src/net/room.ts"
import { TheatreLogic } from "../src/game/theatre.ts"

// The local tree and the bindings are the real ones. Only the display, the sounds and the storage are replaced.
const lake = Browser.scene(DuelLogic).make({ view: h => h.div() })
const theatre = Browser.scene(TheatreLogic).make({ view: h => h.div() })

const open = Effect.fn(function* (settings: Settings = defaults, wins = 0) {
  const heard: string[] = []
  const watched = { count: 0, delay: -1 }
  const saved: { settings: Settings; wins: number }[] = []
  const note = (what: string) => Effect.sync(() => void heard.push(what))
  const services: Services = {
    settings, wins,
    save: (settings, wins) => Effect.sync(() => void saved.push({ settings, wins })),
    mix: ({ muted }) => note(muted ? "muted" : "mixed"),
    music: note, call: note, strike: ({ kind }) => note(kind),
    watch: () => Effect.sync(() => void watched.count++), thunder: () => note("thunder"), seed: 1, slow: ticks => Effect.sync(() => void (watched.delay = ticks))
  }
  const view = Browser.scene(gameLogic(services)).make({
    view: h => h.main(h.children.theatre(theatre), h.children.duel(lake))
  })
  const story = yield* Story.run(view, { actions: [Menu, Duelist], seats: 2 })
  const game = Effect.map(story.model(Game), model => model!)
  return {
    ...story, game, watched,
    // The effects of a tick run in fibers of their own, right after it.
    heard: Effect.as(Effect.yieldNow, heard),
    saved: Effect.as(Effect.yieldNow, saved),
    duel: Effect.map(story.model(Duel), model => model!),
    at: Effect.map(game, model => focused(model)?.id),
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
    expect((yield* page.saved).at(-1)).toEqual({ settings, wins: 4 })
    expect(yield* page.heard).toContain("muted")
    yield* page.key("KeyM")
    expect((yield* page.game).settings.muted).toBe(false)
    const again = yield* open((yield* page.saved).at(-1)!.settings, 4)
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
    const { tick } = yield* page.duel
    // A pause covers the screen, but no player can stop a match that somebody else is in.
    yield* page.key("Escape")
    for (let i = 0; i < 30; i++) {
      yield* page.tick()
      yield* Effect.sleep(8)
    }
    expect((yield* page.game).screen).toBe("pause")
    expect((yield* page.duel).tick).toBeGreaterThan(tick)
    expect(page.watched.count).toBeGreaterThan(20)
  }).pipe(Effect.provide(rooms({ delay: 30, jitter: 5, felt: 0 }, () => () => 0))), 15_000)

duel("a lost match shows what happened, ends the streak and offers a rematch", () =>
  Effect.gen(function* () {
    const page = yield* open(defaults, 2)
    yield* enter(page, "cpu")
    yield* finish(page)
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
      expect((yield* page.saved).at(-1)).toEqual({ settings: defaults, wins: 2 + streak })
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
  }))
